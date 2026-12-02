'use strict';

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const { Pool } = require('pg');
const { createDomain, migrate, seed } = require('./index');

// temporary schemas isolate integration coverage from any shared database tables
test('PostgreSQL migration, seed, durable proposals, decisions, and audit work together', { skip: !process.env.DATABASE_URL && 'DATABASE_URL is required' }, async function () {
  const connectionString = process.env.DATABASE_URL;
  const schema = `domain_test_${randomUUID().replaceAll('-', '')}`;
  const bootstrapPool = new Pool({ connectionString, max: 1 });
  let domainPool;
  try {
    await bootstrapPool.query(`CREATE SCHEMA "${schema}"`);
    domainPool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 2 });

    const versionResult = await domainPool.query("SELECT current_setting('server_version_num')::integer AS version");
    assert.equal(Math.floor(versionResult.rows[0].version / 10000), 16);

    assert.deepEqual(await migrate(domainPool), { applied: true, migration: '001_initial.sql' });
    assert.deepEqual(await migrate(domainPool), { applied: false, migration: '001_initial.sql' });
    const firstSeed = await seed(domainPool);
    const repeatedSeed = await seed(domainPool);
    assert.deepEqual(repeatedSeed, firstSeed);

    const domain = createDomain({ pool: domainPool, authorizeDecision: async ({ actorId }) => actorId === 'operator-test' });
    const incident = await domain.getIncident({ incidentId: firstSeed.incidentId });
    const evidence = await domain.getEvidence({ incidentId: incident.id });
    const runbook = await domain.getRunbook({ service: incident.service });
    assert.equal(incident.isSynthetic, true);
    assert.equal(evidence.length, firstSeed.evidenceCount);
    assert.deepEqual(evidence.map((item) => item.id), [...evidence.map((item) => item.id)].sort((left, right) => {
      const leftItem = evidence.find((entry) => entry.id === left);
      const rightItem = evidence.find((entry) => entry.id === right);
      return leftItem.occurredAt - rightItem.occurredAt || left.localeCompare(right);
    }));
    assert.equal(runbook.isSynthetic, true);

    const proposalInput = {
      incidentId: incident.id,
      actionType: 'prepare_rollback',
      arguments: { deployment: 'checkout-v2.14.0' },
      rationale: 'The deployment timing is correlated with the alert but does not prove causation.',
      evidenceIds: [evidence.find((item) => item.kind === 'deployment').id, evidence.find((item) => item.kind === 'alert').id],
      idempotencyKey: `proposal-${schema}`
    };
    const [proposal, proposalRetry] = await Promise.all([
      domain.proposeIncidentAction(proposalInput),
      domain.proposeIncidentAction(proposalInput)
    ]);
    assert.equal(proposalRetry.id, proposal.id);
    assert.equal(proposalRetry.replayed, true);
    const proposalsAfterRefresh = await domain.listProposals({ incidentId: incident.id });
    assert.equal(proposalsAfterRefresh[0].id, proposal.id);
    assert.equal(proposalsAfterRefresh[0].status, 'pending');
    assert.equal(proposalsAfterRefresh[0].evidenceIds.length, 2);

    const decisionInput = {
      proposalId: proposal.id,
      actorId: 'operator-test',
      decision: 'approve',
      idempotencyKey: `decision-${schema}`
    };
    const [decision, decisionRetry] = await Promise.all([
      domain.decideProposal(decisionInput),
      domain.decideProposal(decisionInput)
    ]);
    assert.notEqual(decisionRetry.replayed, decision.replayed);
    assert.equal(decisionRetry.action.id, decision.action.id);
    assert.equal(decision.proposal.status, 'approved');
    assert.equal(decision.action.simulated, true);
    assert.equal((await domain.listProposals({ incidentId: incident.id }))[0].status, 'approved');
    assert.deepEqual((await domain.getAuditEvents({ incidentId: incident.id })).map((event) => event.eventType), [
      'proposal_created', 'proposal_approved'
    ]);
  } finally {
    if (domainPool) await domainPool.end();
    await bootstrapPool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await bootstrapPool.end();
  }
});
