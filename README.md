# Oncall

**An evidence-first incident workspace, built for Build with GraftCode · PS11: AI Agents & MCP.**

When a service breaks, the hard part is connecting the alert to what changed—and deciding what to do without making the incident worse. Oncall brings the timeline, runbook and an AI investigation into one place, then puts the next action in a human's hands.

![Oncall incident room showing an evidence-linked investigation and a pending simulated action](docs/assets/incident-workspace.png)

*Live investigation of a synthetic checkout incident. The proposed action is simulated and awaits human review.*

## The demo

1. Open the checkout incident and ask: **“What changed before the errors, and what should we do next?”**
2. Follow the evidence links and expand **View tool activity** to see the GraftCode calls behind the investigation.
3. Review, approve or reject the proposed action. The decision and audit trail persist after a refresh.

The incident, alerts and logs are **synthetic**. Approved actions are **simulated**: Oncall does not change production systems or send messages.

## Architecture

![Architecture showing an operator using the Oncall app, OpenAI Agents SDK, GraftCode Gateway MCP tools and PostgreSQL, with a separate human approval path](docs/assets/architecture.svg)

**What GraftCode does:** Gateway turns the backend's public static incident methods into MCP tools. The OpenAI Agents SDK discovers and calls those tools to retrieve incident data and runbooks and create a pending proposal—without custom MCP tool wrappers or API glue. Approval is a separate authenticated application operation, never an agent tool.

**Stack:** Next.js, TypeScript, PostgreSQL, OpenAI Agents SDK, GraftCode Gateway and Docker Compose.

## Run locally

**Requires:** Docker Compose on Linux x86-64, a GraftCode project key and an OpenAI API key with access to `gpt-4.1` (or another configured model).

```bash
cp .env.example .env
# Edit .env with your keys and independent random passwords/secrets.
docker compose up --build
```

Set `DATABASE_PASSWORD` to a URL-safe random value, `OPERATOR_PASSWORD` to at least 16 characters, and `SESSION_SECRET` to at least 32 characters. Add `GC_PROJECT_KEY` and `OPENAI_API_KEY` to the ignored `.env` or your environment; never commit them. Open **http://localhost:3000** and sign in with your operator password. To stop, run `docker compose stop`; the database volume remains intact.

The Gateway and database stay on the private Compose network. A GraftCode project key registers the project; it is **not** runtime call authentication. This is a single-operator demo, not a production-ready security or incident automation system. See [architecture and security](docs/architecture.md) for the trust boundaries.

## Verification

The real Gateway and model were exercised end to end: an investigation called MCP tools, returned evidence-linked findings, created a pending proposal, and a human approval persisted with an audit record. PostgreSQL integration, agent and Gateway tests, browser tests, typecheck and production build also passed.

For test commands, non-Docker setup and the explicitly destructive synthetic demo reset, see [development and verification](docs/development.md).
