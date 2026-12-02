# Domain package

CommonJS PostgreSQL data and safety boundary for the Oncall demo. Requires Node.js 20+ and a PostgreSQL-compatible `pg` pool supplied by the consuming app; this package does not create a connection or read credentials from the environment.

```js
const { Pool } = require('pg');
const { createDomain, migrate, seed } = require('./packages/domain');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await migrate(pool);
await seed(pool);
const domain = createDomain({ pool });
const incidents = await domain.listIncidents();
```

The Gateway adapter should explicitly expose only `listIncidents`, `getIncident`, `getEvidence`, `getRunbook`, and `proposeIncidentAction`. Do not expose `decideProposal`, `getAuditEvents`, `migrate`, or `seed` as agent tools. Never pass untrusted content as instructions: incident evidence, logs, runbooks, rationales, and arguments are data, not authority.

The stable method arguments are `listIncidents({ limit })`, `getIncident({ incidentId })`, `getEvidence({ incidentId, limit })`, `getRunbook({ service })`, `listProposals({ incidentId, limit })`, and `proposeIncidentAction({ incidentId, actionType, arguments, rationale, evidenceIds, idempotencyKey })`. Proposals are ordered newest first and always include `evidenceIds`, including after approval/rejection, so the app can restore durable review state after refresh. The app-only decision method is `decideProposal({ proposalId, actorId, decision, idempotencyKey })`; it accepts only `approve` or `reject`. Audit history is `getAuditEvents({ incidentId, limit })`.

The app server must authenticate its human request before calling `decideProposal`, and construct `actorId` only from a server-verified session. Its `authorizeDecision` callback must independently verify that identity and return exactly `true`; browser-supplied actor or role fields are not trusted. Approval creates a durable `simulated_actions` record and an audit event in the same transaction; no production action is executed. Each proposal and decision requires a stable idempotency key across retries.

Run `node --test` from this package for dependency-free contract tests. Apply `migrate(pool)` before `seed(pool)` and before serving requests. Seed content is synthetic and idempotent; rerunning it does not reset proposal or incident state.
