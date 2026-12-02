# Incident Gateway

This service exposes the incident domain's five permitted static methods through Graftcode Gateway 1.5.2. It uses the Gateway Node.js runtime and the CommonJS PostgreSQL domain package; it does not implement an MCP server or add approval, reset, SQL, or infrastructure tools.

## Local startup

Requirements: Node.js 20+ (Node 24 is supported), npm, `curl`, a PostgreSQL 16 database, and Linux x86-64 for the bundled Gateway installer. Docker is not needed for local development.

```sh
cd services/incident-gateway
npm ci
npm run install-gateway
export DATABASE_URL='postgresql://user:password@localhost:5432/oncall'
npm start
```

`npm ci` installs the locked `pg` driver. `npm run install-gateway` downloads the official Graftcode Gateway 1.5.2 Linux x86-64 release into the ignored `.local/` directory; it does not require root. The Gateway includes its own Node.js runtime, so it works with system Node 24. Set `DATABASE_URL` to an existing database and role. The role needs permission to create the domain migration and application tables.

The service listens for the MCP HTTP transport on `http://localhost:8081/mcp`; the Gateway WebSocket listener defaults to port 8080. Override these with `GG_HTTP_PORT` and `GG_PORT`. The first tool call applies the idempotent domain migration and synthetic seed. `DATABASE_URL` is required for tool calls. Local standalone mode does not require `GC_PROJECT_KEY`.

Gateway's project key is not request authentication. Standalone local mode works without one and is configured with `--noVersioning`; do not publish the MCP listener to an untrusted network. Keep it on a trusted internal network and let the authenticated application server be the only caller. Neither `DATABASE_URL` nor any project key belongs in the image or committed files.

## Exposed methods

| MCP method | Required arguments | Domain behavior |
| --- | --- | --- |
| `listIncidents` | none | Lists up to 50 persisted incidents |
| `getIncident` | `incidentId` | Reads one incident or returns null |
| `getEvidence` | `incidentId` | Reads up to 100 chronological evidence records for that incident |
| `getRunbook` | `service` | Reads the newest runbook for that service or returns null |
| `proposeIncidentAction` | `incidentId`, `actionType`, `argumentsJson`, `rationale`, `evidenceIdsJson`, `idempotencyKey` | Creates a validated pending proposal and audit event only |

Gateway's JavaScript reflection emits required scalar parameters as `string | integer | number`; it does not describe arrays or object parameters. The draft method therefore accepts `argumentsJson` as a JSON object string and `evidenceIdsJson` as a JSON array string. Allowed action types are `pause_rollout`, `prepare_rollback`, and `increase_monitoring`; domain validation requires 1–20 evidence IDs from the same incident, limits rationale to 2,000 characters, and action arguments to 4,000 bytes. Every method JSON-serializes its result because Gateway's MCP adapter returns JavaScript object results as `<unsupported value>`.

MCP clients should initialize a session, retain the returned `Mcp-Session-Id`, then call `tools/list` and `tools/call` using that session. Parse the Gateway response's JSON text (or its wrapped `value` when present) before rendering. Incident and evidence records use `id` as their output identifier; `proposeIncidentAction` returns the pending proposal fields plus a top-level `replayed` flag.

## Container

Build from the repository root with `docker build -f services/incident-gateway/Dockerfile -t oncall-incident-gateway .`. Provide `DATABASE_URL` at runtime and connect the app server to port 8081 on a private container network; do not publish this port publicly. The image downloads the pinned official Linux x86-64 Gateway release during build.

## Checks

```sh
npm test --prefix services/incident-gateway
```

The package test script runs Node's test runner against `test/*.test.js`, so tests added in this directory are discovered by that command. To run the domain package's separate unit tests, use `npm test --prefix packages/domain`; its database-backed integration test requires `DATABASE_URL` and otherwise reports as skipped. For live MCP discovery, initialize `/mcp`, retain the returned `Mcp-Session-Id`, then call `tools/list`. To exercise the domain, invoke each read and create a draft with valid evidence, then retry the same `idempotencyKey` and confirm the draft remains pending. Check listener ownership with `ss -ltnp` and stop `gg` after verification.
