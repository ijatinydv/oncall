# Development and verification

## Local setup without Docker

Use Node.js 22.18+ and PostgreSQL 16. Install root dependencies with `npm ci`, install the Gateway dependencies with `npm ci --prefix services/incident-gateway`, and run `npm run install-gateway --prefix services/incident-gateway` on Linux x86-64. Configure `DATABASE_URL`, `OPERATOR_PASSWORD`, `SESSION_SECRET`, `GC_PROJECT_KEY`, `OPENAI_API_KEY`, and `OPENAI_MODEL` in the environment. Run `npm run db:init`, start the Gateway with `npm start --prefix services/incident-gateway`, set `GC_MCP_URL=http://127.0.0.1:8081/mcp`, and start the web app with `npm run dev`. Keep Gateway reachable only by trusted local processes. For an isolated keyless Gateway smoke test only, set `GG_ALLOW_STANDALONE=1`; the hackathon submission still requires a project key.

## Checks

- `npm run typecheck` and `npm run build` check the application.
- `DATABASE_URL=... npm test` runs domain, Gateway surface and agent tests, including PostgreSQL integration when a disposable database is provided.
- With the app running against a **disposable** database, set `DATABASE_URL` and `OPERATOR_PASSWORD`, install Playwright's Chromium (`npx playwright install chromium`), then run `npm run test:e2e`. Browser tests create synthetic proposals and review them. Set `E2E_BASE_URL` if the app is not on localhost:3000.
- A mocked model test does not prove live MCP or model connectivity. For a release rehearsal, use real keys and verify that an investigation calls Gateway tools, returns evidence-linked findings, creates a pending proposal, and that a human decision and audit survive refresh.

## Reset the synthetic demo

`docker compose exec web npm run db:reset -- --confirm-synthetic-only` resets **only** the synthetic incident and its associated proposals and audit history. This is destructive to that demo history; it is not necessary for normal startup.
