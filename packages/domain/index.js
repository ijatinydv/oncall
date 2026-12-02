'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const seedData = require('./seed-data.json');

// supported simulated actions keep proposals inside the demo boundary
const ACTION_TYPES = Object.freeze(['pause_rollout', 'prepare_rollback', 'increase_monitoring']);

// stable migration locking prevents concurrent servers from applying schema twice
const MIGRATION_LOCK_ID = 73190214;

// shared caps bound database writes and tool responses across callers
const LIMITS = Object.freeze({
  actionArgumentsBytes: 4000,
  actorLength: 200,
  evidenceCount: 20,
  evidenceTextLength: 4000,
  idLength: 128,
  idempotencyLength: 160,
  rationaleLength: 2000,
  readLimit: 100,
  runbookLength: 20000,
  serviceLength: 160
});

// sensitive field names are rejected before proposal data reaches persistence
const SENSITIVE_KEY_PATTERN = /(?:password|secret|token|credential|authorization|api[_-]?key|private[_-]?key)/i;

// common credential formats are rejected from rationale and simulated arguments
const SENSITIVE_VALUE_PATTERNS = Object.freeze([
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:api[_-]?key|access[_-]?key|secret|password|token|credential|authorization)\s*[:=]\s*[^,\s]{8,}/i,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/
]);

// typed failures let app and gateway callers handle expected domain conflicts
class DomainError extends Error {
  // codes make validation and state failures predictable without database details
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

// record checks exclude arrays and unusual object prototypes from input payloads
function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// credential-like payloads are rejected to keep drafts and logs secret-free
function containsSensitiveValue(value) {
  return SENSITIVE_VALUE_PATTERNS.some((pattern) => pattern.test(value));
}

// parameter records reject malformed tool inputs before destructuring public arguments
function validateParameterRecord(value) {
  if (value === undefined) return {};
  if (!isPlainRecord(value)) throw new DomainError('INVALID_INPUT', 'parameters must be a JSON object');
  return value;
}

// required text validation keeps every public identifier bounded and printable
function requireText(value, field, maximum, pattern = null) {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum || value.trim() !== value) {
    throw new DomainError('INVALID_INPUT', `${field} must be a non-empty string of at most ${maximum} characters`);
  }
  if (pattern && !pattern.test(value)) {
    throw new DomainError('INVALID_INPUT', `${field} contains unsupported characters`);
  }
  return value;
}

// identifiers reject whitespace and control characters before reaching sql
function validateId(value, field = 'id') {
  return requireText(value, field, LIMITS.idLength, /^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
}

// idempotency keys use a restricted alphabet to keep audit keys portable
function validateIdempotencyKey(value) {
  return requireText(value, 'idempotencyKey', LIMITS.idempotencyLength, /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/);
}

// read limits keep list and evidence responses bounded for gateway callers
function validateLimit(value, fallback) {
  const limit = value === undefined ? fallback : value;
  if (!Number.isInteger(limit) || limit < 1 || limit > LIMITS.readLimit) {
    throw new DomainError('INVALID_INPUT', `limit must be an integer from 1 to ${LIMITS.readLimit}`);
  }
  return limit;
}

// recursive key checks reject prototype-sensitive keys in stored action data
function validateJsonValue(value, depth = 0) {
  if (depth > 8) throw new DomainError('INVALID_INPUT', 'arguments are nested too deeply');
  if (typeof value === 'string') {
    if (containsSensitiveValue(value)) throw new DomainError('SENSITIVE_INPUT', 'credential-like values cannot be proposed');
    return;
  }
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'number' && Number.isFinite(value)) return;
  if (Array.isArray(value)) {
    for (const item of value) validateJsonValue(item, depth + 1);
    return;
  }
  if (!isPlainRecord(value)) throw new DomainError('INVALID_INPUT', 'arguments must contain only JSON values');
  for (const [key, item] of Object.entries(value)) {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) {
      throw new DomainError('INVALID_INPUT', 'arguments contain a reserved property');
    }
    if (SENSITIVE_KEY_PATTERN.test(key)) throw new DomainError('SENSITIVE_INPUT', 'credential-like fields cannot be proposed');
    validateJsonValue(item, depth + 1);
  }
}

// bounded action arguments prevent arbitrary payloads from becoming proposals
function validateArguments(value) {
  if (!isPlainRecord(value)) throw new DomainError('INVALID_INPUT', 'arguments must be a JSON object');
  validateJsonValue(value);
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new DomainError('INVALID_INPUT', 'arguments must be serializable JSON');
  }
  if (Buffer.byteLength(serialized, 'utf8') > LIMITS.actionArgumentsBytes) {
    throw new DomainError('INVALID_INPUT', `arguments must not exceed ${LIMITS.actionArgumentsBytes} bytes`);
  }
  return JSON.parse(serialized);
}

// stable object serialization compares idempotent retries without key-order noise
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isPlainRecord(value)) {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// evidence references stay unique and bounded before ownership checks in postgres
function validateEvidenceIds(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > LIMITS.evidenceCount) {
    throw new DomainError('INVALID_INPUT', `evidenceIds must contain 1 to ${LIMITS.evidenceCount} identifiers`);
  }
  const evidenceIds = value.map((id, index) => validateId(id, `evidenceIds[${index}]`));
  if (new Set(evidenceIds).size !== evidenceIds.length) {
    throw new DomainError('INVALID_INPUT', 'evidenceIds must not contain duplicates');
  }
  return evidenceIds.sort();
}

// rationale validation prevents empty or unbounded proposal explanations
function validateRationale(value) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.length > LIMITS.rationaleLength) {
    throw new DomainError('INVALID_INPUT', `rationale must contain 1 to ${LIMITS.rationaleLength} characters`);
  }
  const rationale = value.trim();
  if (containsSensitiveValue(rationale)) throw new DomainError('SENSITIVE_INPUT', 'credential-like values cannot be proposed');
  return rationale;
}

// service names are bounded to prevent accidental query expansion and oversized output
function validateService(value) {
  return requireText(value, 'service', LIMITS.serviceLength, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
}

// database errors never escape as messages containing query or connection details
function normalizeDatabaseError(error) {
  if (error instanceof DomainError) return error;
  if (error && error.code === '23505') return new DomainError('CONFLICT', 'an idempotency key or unique record already exists', 409);
  if (error && error.code === '23503') return new DomainError('CONFLICT', 'a referenced record no longer exists', 409);
  return new DomainError('DATABASE_ERROR', 'the domain database operation failed', 500);
}

// transaction helper guarantees rollback and releases pooled connections
async function inTransaction(pool, operation) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new DomainError('INVALID_CONFIGURATION', 'a PostgreSQL-compatible pool is required', 500);
  }
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {}
    }
    throw normalizeDatabaseError(error);
  } finally {
    if (client) client.release();
  }
}

// read failures avoid returning postgres connection details to tool callers
async function safeQuery(pool, sql, parameters) {
  try {
    return await pool.query(sql, parameters);
  } catch (error) {
    throw normalizeDatabaseError(error);
  }
}

// camel case incident results give app and gateway callers one stable contract
function mapIncident(row) {
  return {
    id: row.id,
    service: row.service,
    severity: row.severity,
    status: row.status,
    summary: row.summary,
    isSynthetic: row.is_synthetic,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// camel case evidence results preserve stable ids and source timestamps
function mapEvidence(row) {
  return {
    id: row.id,
    incidentId: row.incident_id,
    kind: row.kind,
    source: row.source,
    occurredAt: row.occurred_at,
    content: row.content,
    isSynthetic: row.is_synthetic
  };
}

// proposal results expose state and citations without database column names
function mapProposal(row, evidenceIds = []) {
  return {
    id: row.id,
    incidentId: row.incident_id,
    actionType: row.action_type,
    arguments: row.arguments,
    rationale: row.rationale,
    evidenceIds,
    status: row.status,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    resolvedBy: row.resolved_by
  };
}

// simulated action results state clearly that approval never touches infrastructure
function mapSimulatedAction(row) {
  return {
    id: row.id,
    proposalId: row.proposal_id,
    incidentId: row.incident_id,
    actionType: row.action_type,
    arguments: row.arguments,
    executedBy: row.executed_by,
    createdAt: row.created_at,
    simulated: true
  };
}

// audit results share one safe shape between decisions and history reads
function mapAuditEvent(row) {
  return {
    id: row.id,
    incidentId: row.incident_id,
    actor: row.actor,
    eventType: row.event_type,
    targetId: row.target_id,
    metadata: row.metadata,
    createdAt: row.created_at
  };
}

// proposal comparison prevents one idempotency key from silently changing meaning
function sameProposal(existing, request) {
  return existing.incident_id === request.incidentId &&
    existing.action_type === request.actionType &&
    existing.rationale === request.rationale &&
    canonicalJson(existing.arguments) === canonicalJson(request.arguments) &&
    canonicalJson(existing.evidenceIds) === canonicalJson(request.evidenceIds);
}

// migrations apply once under an advisory lock so parallel app starts stay safe
async function migrate(pool) {
  return inTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query('CREATE TABLE IF NOT EXISTS domain_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const name = '001_initial.sql';
    const applied = await client.query('SELECT name FROM domain_migrations WHERE name = $1', [name]);
    if (applied.rowCount > 0) return { applied: false, migration: name };
    const sql = await fs.readFile(path.join(__dirname, 'migrations', name), 'utf8');
    await client.query(sql);
    await client.query('INSERT INTO domain_migrations (name) VALUES ($1)', [name]);
    return { applied: true, migration: name };
  });
}

// seed inserts repeatable synthetic records without overwriting live demo state
async function seed(pool) {
  return inTransaction(pool, async (client) => {
    const incident = seedData.incident;
    await client.query(
      `INSERT INTO incidents (id, service, severity, status, summary, is_synthetic, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7) ON CONFLICT (id) DO NOTHING`,
      [incident.id, incident.service, incident.severity, incident.status, incident.summary, incident.isSynthetic, incident.createdAt]
    );
    for (const item of seedData.evidence) {
      await client.query(
        `INSERT INTO evidence (id, incident_id, kind, source, occurred_at, content, is_synthetic)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
        [item.id, item.incidentId, item.kind, item.source, item.occurredAt, item.content, item.isSynthetic]
      );
    }
    const runbook = seedData.runbook;
    await client.query(
      `INSERT INTO runbooks (id, service, version, content, is_synthetic)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (service, version) DO NOTHING`,
      [runbook.id, runbook.service, runbook.version, runbook.content, runbook.isSynthetic]
    );
    return { incidentId: incident.id, evidenceCount: seedData.evidence.length, runbookId: runbook.id, isSynthetic: true };
  });
}

// domain factory separates gateway-safe methods from app-only human decisions
function createDomain({ pool, authorizeDecision } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new DomainError('INVALID_CONFIGURATION', 'a PostgreSQL-compatible pool is required', 500);
  }

  // incident listing serves a bounded synthetic and live incident index
  async function listIncidents(input = {}) {
    const { limit } = validateParameterRecord(input);
    const boundedLimit = validateLimit(limit, 50);
    const result = await safeQuery(pool,
      'SELECT * FROM incidents ORDER BY created_at DESC, id ASC LIMIT $1',
      [boundedLimit]
    );
    return result.rows.map(mapIncident);
  }

  // incident lookup gives callers a single normalized record or a missing result
  async function getIncident(input = {}) {
    const { incidentId } = validateParameterRecord(input);
    const id = validateId(incidentId, 'incidentId');
    const result = await safeQuery(pool, 'SELECT * FROM incidents WHERE id = $1', [id]);
    return result.rows[0] ? mapIncident(result.rows[0]) : null;
  }

  // evidence lookup returns a chronological bounded timeline for one incident
  async function getEvidence(input = {}) {
    const { incidentId, limit } = validateParameterRecord(input);
    const id = validateId(incidentId, 'incidentId');
    const boundedLimit = validateLimit(limit, 100);
    const result = await safeQuery(pool,
      'SELECT e.* FROM evidence e JOIN incidents i ON i.id = e.incident_id WHERE e.incident_id = $1 ORDER BY e.occurred_at ASC, e.id ASC LIMIT $2',
      [id, boundedLimit]
    );
    return result.rows.map(mapEvidence);
  }

  // runbook lookup returns the newest bounded version for a service
  async function getRunbook(input = {}) {
    const { service } = validateParameterRecord(input);
    const name = validateService(service);
    const result = await safeQuery(pool,
      'SELECT id, service, version, content, is_synthetic, created_at FROM runbooks WHERE service = $1 ORDER BY version DESC LIMIT 1',
      [name]
    );
    const row = result.rows[0];
    return row ? {
      id: row.id,
      service: row.service,
      version: row.version,
      content: row.content,
      isSynthetic: row.is_synthetic,
      createdAt: row.created_at
    } : null;
  }

  // proposal creation validates incident citations and records its audit event atomically
  async function proposeIncidentAction(input = {}) {
    const { incidentId, actionType, arguments: actionArguments, rationale, evidenceIds, idempotencyKey } = validateParameterRecord(input);
    const id = validateId(incidentId, 'incidentId');
    if (!ACTION_TYPES.includes(actionType)) throw new DomainError('INVALID_INPUT', 'actionType is not an allowed simulated action');
    const args = validateArguments(actionArguments);
    const explanation = validateRationale(rationale);
    const citations = validateEvidenceIds(evidenceIds);
    const key = validateIdempotencyKey(idempotencyKey);
    const request = { incidentId: id, actionType, arguments: args, rationale: explanation, evidenceIds: citations };

    return inTransaction(pool, async (client) => {
      const incident = await client.query("SELECT id, status FROM incidents WHERE id = $1 FOR SHARE", [id]);
      if (incident.rowCount === 0) throw new DomainError('NOT_FOUND', 'incident was not found', 404);
      if (incident.rows[0].status === 'resolved') throw new DomainError('INVALID_STATE', 'resolved incidents cannot receive new proposals', 409);
      const evidence = await client.query(
        'SELECT id FROM evidence WHERE incident_id = $1 AND id = ANY($2::text[]) ORDER BY id ASC',
        [id, citations]
      );
      if (evidence.rowCount !== citations.length) {
        throw new DomainError('INVALID_EVIDENCE', 'every evidence identifier must belong to the target incident');
      }

      const inserted = await client.query(
        `INSERT INTO proposals (id, incident_id, action_type, arguments, rationale, idempotency_key)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6) ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
        [crypto.randomUUID(), id, actionType, JSON.stringify(args), explanation, key]
      );
      if (inserted.rowCount === 0) {
        const existingResult = await client.query('SELECT * FROM proposals WHERE idempotency_key = $1 FOR SHARE', [key]);
        const existing = existingResult.rows[0];
        const citationResult = await client.query(
          'SELECT evidence_id FROM proposal_evidence WHERE proposal_id = $1 ORDER BY evidence_id ASC',
          [existing.id]
        );
        const existingProposal = { ...existing, evidenceIds: citationResult.rows.map((row) => row.evidence_id) };
        if (!sameProposal(existingProposal, request)) {
          throw new DomainError('IDEMPOTENCY_CONFLICT', 'idempotencyKey was already used for a different proposal', 409);
        }
        return { ...mapProposal(existing, existingProposal.evidenceIds), replayed: true };
      }

      const proposal = inserted.rows[0];
      await client.query(
        'INSERT INTO proposal_evidence (proposal_id, incident_id, evidence_id) SELECT $1, $2, unnest($3::text[])',
        [proposal.id, id, citations]
      );
      await client.query(
        `INSERT INTO audit_events (id, incident_id, actor, event_type, target_id, idempotency_key, metadata)
         VALUES ($1, $2, 'agent', 'proposal_created', $3, $4, $5::jsonb)`,
        [crypto.randomUUID(), id, proposal.id, `proposal:${key}`, JSON.stringify({ actionType, evidenceIds: citations })]
      );
      return { ...mapProposal(proposal, citations), replayed: false };
    });
  }

  // proposal listing restores durable decisions and citations after app refreshes
  async function listProposals(input = {}) {
    const { incidentId, limit } = validateParameterRecord(input);
    const id = validateId(incidentId, 'incidentId');
    const boundedLimit = validateLimit(limit, 100);
    const result = await safeQuery(pool,
      `SELECT p.*, COALESCE(
         array_agg(pe.evidence_id ORDER BY pe.evidence_id) FILTER (WHERE pe.evidence_id IS NOT NULL),
         ARRAY[]::text[]
       ) AS evidence_ids
       FROM proposals p
       LEFT JOIN proposal_evidence pe ON pe.proposal_id = p.id
       WHERE p.incident_id = $1
       GROUP BY p.id
       ORDER BY p.created_at DESC, p.id ASC
       LIMIT $2`,
      [id, boundedLimit]
    );
    return result.rows.map((row) => mapProposal(row, row.evidence_ids));
  }

  // human decisions require a server configured authorization policy and an authenticated actor
  async function decideProposal(input = {}) {
    const { proposalId, actorId, decision, idempotencyKey } = validateParameterRecord(input);
    const id = validateId(proposalId, 'proposalId');
    const actor = requireText(actorId, 'actorId', LIMITS.actorLength, /^[A-Za-z0-9][A-Za-z0-9._:@/-]*$/);
    if (!['approve', 'reject'].includes(decision)) throw new DomainError('INVALID_INPUT', 'decision must be approve or reject');
    if (actor === 'agent') throw new DomainError('UNAUTHORIZED', 'agent actors cannot decide proposals', 403);
    const key = validateIdempotencyKey(idempotencyKey);
    if (typeof authorizeDecision !== 'function') {
      throw new DomainError('UNAUTHORIZED', 'human decision authorization is not configured', 403);
    }

    return inTransaction(pool, async (client) => {
      const selected = await client.query('SELECT * FROM proposals WHERE id = $1 FOR UPDATE', [id]);
      const proposal = selected.rows[0];
      if (!proposal) throw new DomainError('NOT_FOUND', 'proposal was not found', 404);
      const citationResult = await client.query(
        'SELECT evidence_id FROM proposal_evidence WHERE proposal_id = $1 ORDER BY evidence_id ASC',
        [id]
      );
      const proposalEvidenceIds = citationResult.rows.map((row) => row.evidence_id);
      const mappedProposal = mapProposal(proposal, proposalEvidenceIds);
      const authorized = await authorizeDecision({ actorId: actor, decision, proposal: mappedProposal });
      if (authorized !== true) throw new DomainError('UNAUTHORIZED', 'actor is not authorized to decide this proposal', 403);

      const auditKey = `decision:${key}`;
      const previous = await client.query('SELECT * FROM audit_events WHERE idempotency_key = $1', [auditKey]);
      if (previous.rowCount > 0) {
        const event = previous.rows[0];
        const sameDecision = event.target_id === id && event.actor === actor && event.metadata.decision === decision;
        if (!sameDecision) throw new DomainError('IDEMPOTENCY_CONFLICT', 'idempotencyKey was already used for a different decision', 409);
        const action = decision === 'approve'
          ? await client.query('SELECT * FROM simulated_actions WHERE proposal_id = $1', [id])
          : { rows: [] };
        return {
          proposal: mappedProposal,
          action: action.rows[0] ? mapSimulatedAction(action.rows[0]) : null,
          auditEvent: mapAuditEvent(event),
          replayed: true
        };
      }

      const status = decision === 'approve' ? 'approved' : 'rejected';
      const updated = await client.query(
        `UPDATE proposals SET status = $2, resolved_at = now(), resolved_by = $3
         WHERE id = $1 AND status = 'pending' RETURNING *`,
        [id, status, actor]
      );
      if (updated.rowCount === 0) throw new DomainError('INVALID_STATE', 'proposal is no longer pending', 409);

      let action = null;
      if (decision === 'approve') {
        const created = await client.query(
          `INSERT INTO simulated_actions (id, proposal_id, incident_id, action_type, arguments, executed_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6) RETURNING *`,
          [crypto.randomUUID(), id, proposal.incident_id, proposal.action_type, JSON.stringify(proposal.arguments), actor]
        );
        action = created.rows[0];
      }
      const eventResult = await client.query(
        `INSERT INTO audit_events (id, incident_id, actor, event_type, target_id, idempotency_key, metadata)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb) RETURNING *`,
        [crypto.randomUUID(), proposal.incident_id, actor, decision === 'approve' ? 'proposal_approved' : 'proposal_rejected', id, auditKey, JSON.stringify({ decision, actionType: proposal.action_type })]
      );
      return {
        proposal: mapProposal(updated.rows[0], proposalEvidenceIds),
        action: action ? mapSimulatedAction(action) : null,
        auditEvent: mapAuditEvent(eventResult.rows[0]),
        replayed: false
      };
    });
  }

  // audit reads let the authenticated app display durable incident decisions
  async function getAuditEvents(input = {}) {
    const { incidentId, limit } = validateParameterRecord(input);
    const id = validateId(incidentId, 'incidentId');
    const boundedLimit = validateLimit(limit, 100);
    const result = await safeQuery(pool,
      'SELECT id, incident_id, actor, event_type, target_id, metadata, created_at FROM audit_events WHERE incident_id = $1 ORDER BY created_at ASC, id ASC LIMIT $2',
      [id, boundedLimit]
    );
    return result.rows.map(mapAuditEvent);
  }

  return Object.freeze({
    listIncidents,
    getIncident,
    getEvidence,
    getRunbook,
    proposeIncidentAction,
    listProposals,
    decideProposal,
    getAuditEvents
  });
}

// exported functions define the deliberate package boundary for app integrations
module.exports = Object.freeze({ ACTION_TYPES, DomainError, createDomain, migrate, seed });
