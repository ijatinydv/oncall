# Architecture and trust boundaries

Oncall is a single-operator incident demo for PS11. The primary differentiator is an auditable path from a question to evidence and a human-reviewed simulated action, not an autonomous production operator.

## Request and data flow

1. A browser authenticates with the configured operator password. The server issues an HTTP-only signed session cookie; protected API routes require that session, and mutations require a same-origin request.
2. The Next.js server reads the incident, evidence, runbook, proposals, and audit history from PostgreSQL. Synthetic seed records use stable evidence IDs and timestamps.
3. For investigation, the server uses the OpenAI Agents SDK's MCP client to discover and call Graftcode Gateway's public static methods. The SDK connects to the private Gateway directly; the model provider does not need an inbound route to the database or Gateway. There is no custom MCP server or per-method agent wrapper. The server passes the incident scope and a bounded set of citation-eligible evidence; untrusted text is never granted authority.
4. The Gateway forwards only its allowlisted incident reads and `proposeIncidentAction` to the domain module. Creation validates the incident, action type, argument sizes, evidence ownership, and idempotency key before writing a pending draft and audit event. The Gateway never exposes approval or reset.
5. A separately authenticated human can approve or reject a pending draft. The domain locks the proposal and atomically persists the decision, audit record, and—only on approval—a simulated action. Idempotency and a unique simulated-action constraint prevent a retry from applying the action twice. A browser refresh reads the durable state.

## Security limits

The project key identifies the Graftcode project; it does not authorize runtime MCP calls. Compose keeps the Gateway and database on a private network and publishes the web app only on loopback. If the Gateway is deployed across a public or shared network, provide independently authenticated TLS and network restrictions; do not assume CORS or the key is access control. No production integration is present. The human session is a single-operator demo credential, not a multi-user identity system. Application-side checks limit input and exposure but are not a substitute for production rate limiting, authorization, prompt-injection defenses, monitoring, or security review.

Evidence and runbooks can contain prompt injection. The agent is instructed to treat them as data and is restricted to an allowlist; the domain independently validates all draft inputs. The server validates returned citation IDs and explicitly indicates missing or unsupported evidence, but cannot guarantee a generated claim is factually entailed by a citation. External provider failures surface as errors; there is no canned fallback presented as live AI.

## Operational considerations

PostgreSQL and the Gateway must be available before a useful investigation. The demo seed is idempotent and does not erase decisions; reset is a separate explicitly confirmed operation against the known synthetic incident. Model API keys, project keys, database passwords and session secrets are never browser configuration. Do not enable verbose Gateway logs with sensitive data. Before public demonstration, rotate any key that was shared in chat and check recordings and logs for secrets.
