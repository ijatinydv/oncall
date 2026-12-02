'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createDomain, DomainError } = require('./index');

// memory pool exercises caller contracts without requiring a local postgres service
class MemoryPool {
  // initial state mirrors the narrow rows needed by domain lifecycle tests
  constructor() {
    this.incidents = new Map([['inc-checkout-001', {
      id: 'inc-checkout-001', service: 'checkout-service', severity: 'high', status: 'investigating',
      summary: 'synthetic incident', is_synthetic: true, created_at: new Date(), updated_at: new Date()
    }]]);
    this.evidence = new Map([['ev-checkout-alert-001', {
      id: 'ev-checkout-alert-001', incident_id: 'inc-checkout-001', kind: 'alert', source: 'synthetic alert',
      occurred_at: new Date('2026-12-02T09:00:00Z'), content: 'synthetic alert content', is_synthetic: true
    }]]);
    this.runbooks = new Map([['checkout-service', {
      id: 'rb-checkout-001', service: 'checkout-service', version: 1, content: 'synthetic runbook',
      is_synthetic: true, created_at: new Date()
    }]]);
    this.proposals = new Map();
    this.proposalEvidence = new Map();
    this.audits = new Map();
    this.actions = new Map();
    this.transactionCount = 0;
  }

  // pool query support mirrors direct read methods used by the public service
  async query(sql, params) {
    return this.execute(sql, params);
  }

  // a dedicated client records transaction boundaries for atomic lifecycle tests
  async connect() {
    return {
      query: async (sql, params) => this.execute(sql, params),
      release: this.release.bind(this)
    };
  }

  // release exists to match the pg pool client lifecycle
  release() {}

  // query dispatch returns pg shaped results for the operations under test
  async execute(sql, params = []) {
    const statement = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    if (statement.startsWith('select * from incidents order by created_at')) {
      const rows = [...this.incidents.values()].slice(0, params[0]);
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('select * from incidents where id = $1')) {
      const row = this.incidents.get(params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith('select e.* from evidence e join incidents')) {
      const rows = [...this.evidence.values()]
        .filter((item) => item.incident_id === params[0])
        .sort((left, right) => left.occurred_at - right.occurred_at || left.id.localeCompare(right.id))
        .slice(0, params[1]);
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('select id, service, version, content, is_synthetic, created_at from runbooks')) {
      const row = this.runbooks.get(params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith('select p.*, coalesce(')) {
      const rows = [...this.proposals.values()]
        .filter((proposal) => proposal.incident_id === params[0])
        .sort((left, right) => right.created_at - left.created_at || left.id.localeCompare(right.id))
        .slice(0, params[1])
        .map((proposal) => ({ ...proposal, evidence_ids: this.proposalEvidence.get(proposal.id) || [] }));
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('select id, incident_id, actor, event_type, target_id, metadata, created_at from audit_events')) {
      return { rows: [], rowCount: 0 };
    }
    if (statement === 'begin') {
      this.transactionCount += 1;
      return { rows: [], rowCount: 0 };
    }
    if (statement === 'commit' || statement === 'rollback') return { rows: [], rowCount: 0 };
    if (statement.startsWith('select id, status from incidents where id = $1 for share')) {
      const record = this.incidents.get(params[0]);
      const row = record ? { id: record.id, status: record.status } : null;
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith('select id from evidence where incident_id = $1')) {
      const rows = [...this.evidence.values()].filter((item) => item.incident_id === params[0] && params[1].includes(item.id)).map(({ id }) => ({ id }));
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('insert into proposals')) {
      const [, incidentId, actionType, args, rationale, idempotencyKey] = params;
      if ([...this.proposals.values()].some((item) => item.idempotency_key === idempotencyKey)) return { rows: [], rowCount: 0 };
      const row = {
        id: params[0], incident_id: incidentId, action_type: actionType, arguments: JSON.parse(args),
        rationale, status: 'pending', idempotency_key: idempotencyKey, created_at: new Date(), resolved_at: null, resolved_by: null
      };
      this.proposals.set(row.id, row);
      return { rows: [row], rowCount: 1 };
    }
    if (statement.startsWith('select * from proposals where idempotency_key')) {
      const row = [...this.proposals.values()].find((item) => item.idempotency_key === params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith('select evidence_id from proposal_evidence')) {
      const rows = (this.proposalEvidence.get(params[0]) || []).map((evidence_id) => ({ evidence_id }));
      return { rows, rowCount: rows.length };
    }
    if (statement.startsWith('insert into proposal_evidence')) {
      this.proposalEvidence.set(params[0], params[2]);
      return { rows: [], rowCount: params[2].length };
    }
    if (statement.startsWith('select * from proposals where id = $1 for update')) {
      const row = this.proposals.get(params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith('select * from audit_events where idempotency_key')) {
      const row = this.audits.get(params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith('update proposals set status')) {
      const row = this.proposals.get(params[0]);
      if (!row || row.status !== 'pending') return { rows: [], rowCount: 0 };
      Object.assign(row, { status: params[1], resolved_at: new Date(), resolved_by: params[2] });
      return { rows: [row], rowCount: 1 };
    }
    if (statement.startsWith('insert into simulated_actions')) {
      const [, proposalId, incidentId, actionType, args, executedBy] = params;
      const row = {
        id: params[0], proposal_id: proposalId, incident_id: incidentId, action_type: actionType,
        arguments: JSON.parse(args), executed_by: executedBy, created_at: new Date()
      };
      this.actions.set(proposalId, row);
      return { rows: [row], rowCount: 1 };
    }
    if (statement.startsWith('select * from simulated_actions')) {
      const row = this.actions.get(params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith('insert into audit_events')) {
      const proposalCreated = statement.includes("'agent', 'proposal_created'");
      const [, incidentId, actor, eventType, targetId, key, metadata] = proposalCreated
        ? [params[0], params[1], 'agent', 'proposal_created', params[2], params[3], params[4]]
        : params;
      const row = {
        id: params[0], incident_id: incidentId, actor, event_type: eventType, target_id: targetId,
        idempotency_key: key, metadata: JSON.parse(metadata), created_at: new Date()
      };
      this.audits.set(key, row);
      return { rows: statement.endsWith('returning *') ? [row] : [], rowCount: 1 };
    }
    throw new Error(`unexpected test query: ${statement}`);
  }
}

// valid input fixture keeps lifecycle tests focused on persistence behavior
function proposalInput(overrides = {}) {
  return {
    incidentId: 'inc-checkout-001',
    actionType: 'prepare_rollback',
    arguments: { deploymentId: 'checkout-v2.14.0' },
    rationale: 'The deployment preceded the elevated errors; this remains a hypothesis.',
    evidenceIds: ['ev-checkout-alert-001'],
    idempotencyKey: 'proposal-001',
    ...overrides
  };
}

// read tests verify normalized bounded responses for app and gateway consumers
test('read methods return normalized bounded incident evidence and runbook data', async function () {
  const domain = createDomain({ pool: new MemoryPool() });
  const incidents = await domain.listIncidents({ limit: 1 });
  const incident = await domain.getIncident({ incidentId: 'inc-checkout-001' });
  const evidence = await domain.getEvidence({ incidentId: incident.id, limit: 1 });
  const runbook = await domain.getRunbook({ service: incident.service });
  assert.equal(incidents.length, 1);
  assert.equal(incident.isSynthetic, true);
  assert.equal(evidence[0].incidentId, incident.id);
  assert.equal(evidence[0].occurredAt.toISOString(), '2026-12-02T09:00:00.000Z');
  assert.equal(runbook.isSynthetic, true);
  assert.equal(await domain.getIncident({ incidentId: 'missing-incident' }), null);
});

// invalid input tests prove untrusted proposals fail before database access
test('proposal inputs are bounded and validated before opening a transaction', async function () {
  const pool = new MemoryPool();
  const domain = createDomain({ pool });
  await assert.rejects(domain.proposeIncidentAction(proposalInput({ actionType: 'run_shell' })), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');
  await assert.rejects(domain.proposeIncidentAction(proposalInput({ evidenceIds: [] })), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');
  await assert.rejects(domain.proposeIncidentAction(proposalInput({ arguments: { payload: 'x'.repeat(5000) } })), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');
  await assert.rejects(domain.proposeIncidentAction(proposalInput({ arguments: { apiKey: 'synthetic-placeholder-value' } })), (error) => error instanceof DomainError && error.code === 'SENSITIVE_INPUT');
  await assert.rejects(domain.proposeIncidentAction(proposalInput({ rationale: 'Authorization: examplecredentialvalue123' })), (error) => error instanceof DomainError && error.code === 'SENSITIVE_INPUT');
  await assert.rejects(domain.getEvidence(null), (error) => error instanceof DomainError && error.code === 'INVALID_INPUT');
  assert.equal(pool.transactionCount, 0);
});

// evidence ownership tests ensure a draft cannot cite another incident or missing evidence
test('proposal creation rejects evidence outside the target incident', async function () {
  const pool = new MemoryPool();
  const domain = createDomain({ pool });
  await assert.rejects(
    domain.proposeIncidentAction(proposalInput({ evidenceIds: ['ev-from-another-incident'] })),
    (error) => error instanceof DomainError && error.code === 'INVALID_EVIDENCE'
  );
  assert.equal(pool.proposals.size, 0);
});

// draft and human decision test verifies citations, simulation, and retry behavior
test('proposal and authenticated decision persist once across idempotent retries', async function () {
  const pool = new MemoryPool();
  const domain = createDomain({
    pool,
    authorizeDecision: async ({ actorId }) => actorId === 'operator-1'
  });
  const proposal = await domain.proposeIncidentAction(proposalInput());
  const retry = await domain.proposeIncidentAction(proposalInput());
  assert.equal(proposal.status, 'pending');
  assert.deepEqual(proposal.evidenceIds, ['ev-checkout-alert-001']);
  assert.equal(retry.id, proposal.id);
  assert.equal(retry.replayed, true);
  assert.equal(pool.audits.size, 1);
  const listed = await domain.listProposals({ incidentId: 'inc-checkout-001' });
  assert.equal(listed[0].id, proposal.id);
  assert.deepEqual(listed[0].evidenceIds, ['ev-checkout-alert-001']);

  const decision = { proposalId: proposal.id, actorId: 'operator-1', decision: 'approve', idempotencyKey: 'decision-001' };
  const approved = await domain.decideProposal(decision);
  const repeated = await domain.decideProposal(decision);
  assert.equal(approved.proposal.status, 'approved');
  assert.deepEqual(approved.proposal.evidenceIds, ['ev-checkout-alert-001']);
  assert.equal(approved.action.simulated, true);
  assert.equal(repeated.replayed, true);
  assert.equal(repeated.action.id, approved.action.id);
  assert.equal(pool.actions.size, 1);
  assert.equal([...pool.audits.values()].filter((event) => event.event_type === 'proposal_approved').length, 1);
  const refreshed = await domain.listProposals({ incidentId: 'inc-checkout-001' });
  assert.equal(refreshed[0].status, 'approved');
  assert.deepEqual(refreshed[0].evidenceIds, ['ev-checkout-alert-001']);
});

// rejection tests prove a human can decline safely without recording an action
test('rejection is audited once and never creates a simulated action', async function () {
  const pool = new MemoryPool();
  const domain = createDomain({ pool, authorizeDecision: async () => true });
  const proposal = await domain.proposeIncidentAction(proposalInput({ idempotencyKey: 'proposal-rejected' }));
  const decision = { proposalId: proposal.id, actorId: 'operator-1', decision: 'reject', idempotencyKey: 'decision-rejected' };
  const rejected = await domain.decideProposal(decision);
  const replay = await domain.decideProposal(decision);
  assert.equal(rejected.proposal.status, 'rejected');
  assert.equal(rejected.action, null);
  assert.equal(replay.replayed, true);
  assert.equal(pool.actions.size, 0);
  assert.equal([...pool.audits.values()].filter((event) => event.event_type === 'proposal_rejected').length, 1);
});

// missing authorization policy prevents app-only decisions before opening a transaction
test('decision fails closed when the app server has not configured authorization', async function () {
  const pool = new MemoryPool();
  const domain = createDomain({ pool });
  await assert.rejects(
    domain.decideProposal({ proposalId: 'proposal-1', actorId: 'operator-1', decision: 'approve', idempotencyKey: 'decision-1' }),
    (error) => error instanceof DomainError && error.code === 'UNAUTHORIZED'
  );
  assert.equal(pool.transactionCount, 0);
});

// agent and unapproved human actors cannot transition a proposal
test('agent identity and denied app authorization cannot decide proposals', async function () {
  const pool = new MemoryPool();
  const proposal = await createDomain({ pool }).proposeIncidentAction(proposalInput({ idempotencyKey: 'proposal-denied' }));
  const domain = createDomain({ pool, authorizeDecision: async () => false });
  const transactionsBeforeAgent = pool.transactionCount;
  await assert.rejects(
    domain.decideProposal({ proposalId: proposal.id, actorId: 'agent', decision: 'approve', idempotencyKey: 'decision-agent' }),
    (error) => error instanceof DomainError && error.code === 'UNAUTHORIZED'
  );
  assert.equal(pool.transactionCount, transactionsBeforeAgent);
  await assert.rejects(
    domain.decideProposal({ proposalId: proposal.id, actorId: 'operator-1', decision: 'approve', idempotencyKey: 'decision-denied' }),
    (error) => error instanceof DomainError && error.code === 'UNAUTHORIZED'
  );
  assert.equal(pool.proposals.get(proposal.id).status, 'pending');
  assert.equal(pool.actions.size, 0);
});
