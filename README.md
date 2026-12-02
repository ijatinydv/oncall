# Oncall

An evidence-first incident workspace for **Build with GraftCode · PS11 (AI Agents & MCP)**. Oncall helps an operator investigate a synthetic checkout incident, inspect the evidence behind a hypothesis, and review a proposed **simulated** action. No production service is modified and no message is sent.

The agent uses the OpenAI Agents SDK's MCP client to discover and invoke public static methods exposed directly by Graftcode Gateway. There are no hand-written MCP tool wrappers. Human approval is a separate, authenticated application operation; it is not an agent tool.

## Quick start

Requirements: Docker with Compose, a Graftcode project key, and an OpenAI API key with access to the configured model. The pinned Gateway image build targets Linux x86-64. Secrets belong in environment variables or an ignored local `.env`, never in source, screenshots, logs, or chat.

1. Copy `.env.example` to `.env`. Set `DATABASE_PASSWORD` to a URL-safe random value, `OPERATOR_PASSWORD` to at least 16 characters, and `SESSION_SECRET` to at least 32 characters. Use independent random secrets (for example, generate each with `openssl rand -hex 32`). Set `GC_PROJECT_KEY` and `OPENAI_API_KEY` through your secret manager or local `.env`. Compose defaults `OPENAI_MODEL` to `gpt-4.1`; the selected model must be available to your OpenAI account.
2. Start the stack: `docker compose up --build`.
3. Open `http://localhost:3000` and sign in with the operator password you configured. The initial incident and evidence are synthetic. Ask what changed and what to do next; inspect citations and tool activity, then approve or reject a proposal. Approvals create only a simulated action and an audit entry.
4. Stop the processes with `docker compose stop`. The database volume remains for the next run. To reset **only the synthetic demo incident and its associated proposals and audit history**, run `docker compose exec web npm run db:reset -- --confirm-synthetic-only`; this is destructive to that demo history.

The Gateway and PostgreSQL are not published to host ports in Compose; the web server binds to loopback. The Gateway project key registers the project and is **not** runtime call authorization. Keep the Gateway on a private network, and do not expose its unauthenticated MCP port to the public internet. If using a separately hosted MCP endpoint, configure TLS and independent invocation authentication; review that deployment's trust boundary before sending any data. This is a single-operator hackathon demo, not production-ready authentication or incident automation.

## How it works

```text
Browser ── operator session ──> Next.js server ──> PostgreSQL
                                  │                   ▲
                                  ├── OpenAI Agents SDK ── MCP ──> Graftcode Gateway
                                  │                               └── static incident methods ──┘
                                  └── human-only approve/reject ──> simulated action + audit
```

Gateway exposes a deliberately small surface: incident listing, incident lookup, evidence lookup, runbook lookup, and draft creation. It never exposes approval, database administration, reset, arbitrary commands, or real infrastructure operations. A proposal must cite evidence from its incident, and the server records human decisions transactionally with idempotent retries. Treat incident text and model outputs as untrusted. Citations are checked against supplied evidence IDs, but a citation does not prove a model's interpretation is correct.

See [architecture and boundaries](docs/architecture.md), the [original product plan](docs/hackathon-plan.md), and the [Gateway notes](services/incident-gateway/README.md) for implementation details, limitations, and a local non-Docker route.

## Development and verification

Node.js 22.18+ and PostgreSQL 16 are required for non-container development. Install root dependencies with `npm ci`, install the Gateway dependencies with `npm ci --prefix services/incident-gateway`, and run `npm run install-gateway --prefix services/incident-gateway` on Linux x86-64. Configure `DATABASE_URL`, `OPERATOR_PASSWORD`, `SESSION_SECRET`, `GC_PROJECT_KEY`, `OPENAI_API_KEY`, and `OPENAI_MODEL` in your environment. Run `npm run db:init`, start the Gateway with `npm start --prefix services/incident-gateway`, set `GC_MCP_URL=http://127.0.0.1:8081/mcp`, and start the web app with `npm run dev`. Gateway must be reachable only by trusted local processes. For an isolated keyless Gateway smoke test only, set `GG_ALLOW_STANDALONE=1`; the hackathon submission still requires a project key.

- `npm run typecheck` and `npm run build` check the application.
- `DATABASE_URL=... npm test` runs domain, Gateway surface and agent tests, including PostgreSQL integration when a disposable database is provided.
- With the app running against a **disposable** database, set `DATABASE_URL` and `OPERATOR_PASSWORD`, install Playwright's Chromium (`npx playwright install chromium`), then run `npm run test:e2e`. Browser tests create synthetic proposals and review them. Set `E2E_BASE_URL` if the app is not on localhost:3000.
- A mocked model test does not prove live MCP or model connectivity. For the release rehearsal, use real keys and verify that a new investigation calls Gateway tools, returns evidence-linked findings, creates a pending proposal, and that a human decision and audit survive refresh.

## Hackathon submission

Selected track: **PS11**. The [participant guide](docs/hackathon-plan.md) requires a working implementation, public source, a README explaining setup and Graftcode integration, and showcase updates using **#BuildWithGraftCode**. Demonstrate synthetic data and simulated actions honestly. Review the current application and complete a live end-to-end rehearsal before submitting; no competition outcome is guaranteed.
