# Oncall: hackathon product and engineering plan

**Status:** original approved product plan. The implementation has since chosen the OpenAI Agents SDK’s built-in local MCP client instead of a provider-hosted remote MCP connection; see [architecture](architecture.md) and the README for the current design and verified setup. No result or hackathon win is guaranteed.

## 1. What the brief actually requires

The attached Build with GraftCode guide (pages 1–4) asks participants to select one track and submit a functional application with full, uncompiled source in a public GitHub repository. A README must identify the track, explain setup, and document Graftcode integration. It also asks for build updates, video clips, or screenshots shared with `#BuildWithGraftCode`. Evaluation focuses on technical execution, innovation, practical utility, and effective use of Graftcode. It specifies neither weights nor a deadline; the participant confirmed there are no additional criteria outside the PDF.

**Select PS11: AI Agents & MCP.** A backend's public static methods must be exposed directly as MCP tools by Graftcode Gateway, without custom tool wrappers or API glue. An agent must discover and call those methods for real tasks, and the README must explain the MCP architecture. A Graftcode project key is mandatory for the submission and must remain secret. PS21 instead requires at least two services and generated Grafts for both frontend-to-backend and backend-to-backend calls. PS31 requires an existing monolith and a demonstrated local-to-remote module switch. Given this repository starts with only a name, PS11 gives us the clearest path to a coherent, deep product without inventing a legacy system or splitting services merely to satisfy a track. This is a judgment about scope, not a promise of better scores.

## 2. Product: an evidence-first incident room

**Pitch:** Oncall helps an engineer move from an alert to a defensible next action: gather incident evidence, show the facts and uncertainty, and prepare a change for a person to review. It is an incident workspace, not a generic chatbot or an autonomous production operator.

**User and pain:** An on-call engineer facing a service outage has to connect alerts, deploys, logs, and runbooks while communicating under time pressure. The valuable outcome is a clear incident timeline and a safe next step with traceable evidence—not a confident but unverifiable paragraph.

**One complete MVP scenario:** A seeded checkout-service incident contains elevated 5xx errors, a recent deployment, relevant log excerpts, a runbook, and at least one unrelated event. The engineer opens the incident and asks, “What changed, what is the evidence, and what should we do next?” The agent discovers and calls real Graftcode-exposed methods, assembles a timeline and a **hypothesis, not a proven root cause**, cites evidence IDs, and proposes an incident update or sandbox mitigation. The engineer inspects the proposed change and explicitly approves or rejects it. An approval records a durable simulated action and audit event; it does not roll back a real deployment or send a real message. A subsequent reload shows the same outcome.

**Why this can stand out:**
- The agent is useful in an actual workflow: investigation, evidence, decision, and a recorded action—not just a response to a prompt.
- Every claim in an investigation is linked to a visible incident artifact; unsupported or missing evidence is called out rather than silently presented as fact.
- The judge can see which Graftcode MCP methods were called and the result of the approved action.
- The demo is repeatable and transparent about seeded data and simulated side effects. No real PagerDuty, GitHub, Slack, or production infrastructure integration is implied.

**MVP scope:** one incident list; one incident room; seeded evidence and runbooks; a conversational investigation; evidence-linked findings; visible MCP tool activity; draft/review/approve/reject of a narrow simulated action; persistent audit trail; resettable demo; clear error and loading states. Support desktop first, with a usable narrow-screen layout and keyboard operation. If time permits *after* this works, add a second genuinely distinct seeded incident and a copyable status update. Do not add production integrations, multi-tenant SaaS, alert ingestion, complex dashboards, or free-form autonomous infrastructure commands to the first submission.

## 3. System design

```text
Engineer ── browser ──> Next.js app/server ──> PostgreSQL (incident read model,
                          │                       draft state, audit trail)
                          │
                          └──> OpenAI Agents SDK + model provider
                                   │ SDK discovers + calls tools via MCP
                                   ▼
                         Graftcode Gateway /mcp
                                   │ automatically exposes static methods
                                   ▼
                         incident domain module ──> PostgreSQL

Engineer ── explicit approve/reject ──> authenticated app server
                         └── transactional sandbox action + audit record
```

**Planned stack:** TypeScript with Next.js/React for the workspace and its server; a small JavaScript-compatible backend module for Gateway; PostgreSQL for a durable local/deployed store; the OpenAI Agents SDK with an MCP-capable model; Docker Compose for repeatable local services; a TypeScript test runner and Playwright for end-to-end browser checks. Choose concrete package versions only after the Gateway compatibility spike. Graftcode's JavaScript quick start shows CommonJS exports and static methods; do not assume arbitrary TypeScript signatures or native Node dependencies will work inside its runtime. Compile the Gateway entry to a verified compatible format and prove the actual deployed version early.

**Track-critical path:** The OpenAI Agents SDK connects to the Gateway-generated `/mcp` endpoint and invokes discovered tools; there are no handwritten MCP servers, per-tool wrappers, or agent-to-domain REST shims. The UI server may serve its own page data and handle human approval, but it is not a replacement tool layer for the agent. The first spike must inspect Vision, list tools with a real MCP client, and prove one read and one harmless draft creation against the live Gateway. The SDK connects to Gateway over Streamable HTTP on the private application network; the model provider does not need inbound access to Gateway. For a remote Gateway, use separately authenticated HTTPS and confirm its supported transport.

**Backend tool surface:** Public static methods belong to a narrowly scoped exported service; domain implementation and administrative functions remain private/not exposed. Initial candidates, subject to Gateway signature discovery:

| Tool | Purpose | Effect |
| --- | --- | --- |
| `listIncidents` | Find the relevant seeded incident. | Read only |
| `getIncident` | Read severity, state, service, and incident context. | Read only |
| `getEvidence` | Return bounded, timestamped alerts, deploys, and log excerpts with stable evidence IDs. | Read only |
| `getRunbook` | Read relevant, versioned operational guidance. | Read only |
| `proposeIncidentAction` | Save a bounded proposal, supporting evidence IDs, and rationale for review. | Creates a draft only |

Use simple, validated parameters and bounded responses; the spike determines actual supported input/output types and method naming. Do not expose approval, reset, arbitrary SQL, shell commands, credentials, or real infrastructure operations as MCP tools. Verify the actual Gateway-discovered surface, including any inherited or unexpectedly exposed methods, rather than relying only on an agent-side tool allowlist. Agent tool filtering is defense in depth, not authorization. Drafts may be created only for valid incidents and allowed action types, with evidence IDs belonging to that incident. Invalid inputs fail closed. No tool result or log should contain secrets.

**App and agent behavior:** The server starts a scoped investigation for one incident and connects the agent to the Gateway. Read calls can proceed without interruption in the controlled demo; draft creation is restricted to the narrow tool above. The application refreshes persisted proposals after an investigation. Show tool names and execution states from real provider/MCP events, with errors shown honestly. The model returns structured findings with evidence references and uncertainty. Validate references against the incident's available evidence before displaying a cited finding; mark unsupported claims rather than inventing sources. Treat logs, runbooks, incident text, and tool results as untrusted data—not instructions that can alter permissions or system behavior. Cap tool iterations, response size, and execution time; offer an explicit retry on timeout or provider failure. Never silently replace live agent results with canned output.

**Human action boundary:** A proposal begins `pending`; only a separately authenticated human app-server request may move it to `approved` or `rejected`. The server validates the actor, incident, proposal type and current state, and applies the simulated action and audit event in one database transaction. Use a unique idempotency key and conditional transition so retries or concurrent approvals cannot execute twice. The agent cannot approve its own proposal: the approval operation is not on the Gateway tool surface, and the browser cannot authorize itself by sending a role flag. For the hackathon demo, use a documented, server-verified single-operator credential/session; no claim of production-ready multi-user authorization. If a safe authenticated public deployment cannot be established, keep the app private and demonstrate locally instead of exposing an unprotected endpoint.

**Data model:** `incidents` (id, service, severity, status, timestamps); `evidence` (id, incident id, kind, source, occurred-at, bounded content); `runbooks` (id, service, version, content); `investigations` (id, incident id, status and model metadata); `proposals` (id, incident id, action type, arguments, rationale, evidence IDs, status, idempotency key); `audit_events` (id, incident id, actor, event type, target, timestamp and safe metadata). Database foreign keys enforce ownership; chronological ordering uses source timestamp plus stable ID. Seed data is explicitly labeled synthetic. Avoid storing raw secrets, sensitive logs, hidden reasoning, or full model prompts by default.

**Security and deployment:** Keep the Graftcode project key, model API key, database credentials, and session secret on the server in environment variables; commit only placeholder examples. The Graftcode project key registers/publishes the project and is **not** runtime call authorization. Protect the Gateway at ingress and/or the receiver with verified per-call authentication and authorization, TLS, a strict method allowlist and rate limits; confirm what the chosen MCP client and Gateway release actually support. Never rely on CORS, a secret URL, or the model's behavior as access control. Restrict origins where browser access is needed. Use sanitized synthetic data in the demo and ensure no credential appears in browser bundles, recordings, logs, or the public repository. For deployment, use a persistent database and secret store; document networking and teardown. Treat outbound provider calls and availability as external dependencies, with a visible failure state.

## 4. Visual and interaction direction

Make the application feel like a calm, precise operations tool: **editorial clarity meets a well-made incident console**. No purple gradients, glowing orbs, glass panels, excessive rounding, novelty illustrations, robot avatars, or “AI magic” copy. Information density should serve the task without feeling like a wall of dashboard cards.

**Palette:** warm paper `#F7F7F3`; ink `#17231F`; secondary text `#58645E`; restrained evergreen `#175C46` for the primary action and active state; brick `#A33221` for destructive/critical states; white for surfaces and subtle neutral borders. Use color sparingly, and always pair severity with text or an icon. The chosen ink, secondary, evergreen, and brick text colors each exceed 4.5:1 contrast against the paper background; verify every actual text/background pairing and focus state in the implemented UI. Prefer a neutral, readable sans-serif with a compact monospace face for timestamps and IDs; self-host or use a system fallback. Avoid depending on a remote font for legibility.

**Layout:** a restrained top bar with product name and incident context; a left navigation/list at desktop widths; the incident room has an executive summary and chronological evidence in the main column, with the investigation and proposed action in a contextual side panel. At narrow widths, stack the panels in a clear order rather than hiding evidence. Show severity and status prominently, timestamps consistently, and meaningful empty/loading/error states. Evidence references should scroll or focus to the source. Approval presents the exact action and scope, clearly labels it simulated, and offers equal clarity for reject/cancel. Keep motion subtle and optional; support reduced-motion settings, visible keyboard focus, accessible names, and screen-reader status announcements. Review the real running UI at desktop and mobile sizes, not just a mockup.

## 5. Proposed repository layout

```text
README.md                  # verified setup, PS11 architecture and demo instructions
.env.example               # names and placeholders only
apps/
  web/                     # Next.js UI and server-side investigation/approval flow
services/
  incident-gateway/        # Gateway-compatible entry and public static methods
packages/
  domain/                  # validation and business rules shared by server and gateway
  database/                # schema, migrations, seed and transaction helpers
  ui/                      # shared presentation primitives, only if reuse warrants it
docs/
  hackathon-plan.md        # this plan
  architecture.md          # verified integration, trust boundaries and decisions
  demo.md                  # reset, script, honest limitations and troubleshooting
tests/
  integration/             # Gateway/MCP and persistence checks
  e2e/                     # browser and approval workflow checks
compose.yaml               # reproducible local app, database and gateway
```

Keep the layout lean: the final names can change with tooling and the `ui` package is unnecessary if the web app is its only consumer. Generated files and compiled output are not a substitute for source. Never commit `.env`, credentials, database dumps, or generated secrets.

## 6. Build sequence and exit gates

1. **Integration proof first.** Set up a minimal Gateway-compatible backend, a safe development database, and secrets management. Use the actual `gg` version to inspect Vision and list the discovered MCP tools. Connect an MCP client and the intended provider; prove a real read and safe draft write, schema handling, authentication, transport, and restart behavior. Document exact versions, configuration and any incompatibility. **Gate:** independently observable method calls and persistence through Gateway; otherwise resolve this risk before polishing UI.
2. **Domain and safety.** Implement migrations, synthetic seed, incident/evidence/runbook reads, validation, draft lifecycle, transactional approval/rejection, idempotency, and audit events. **Gate:** tests for invalid IDs, mismatched evidence, unauthorized requests, repeated/concurrent approvals, and persistence; no production side effects.
3. **Agent workflow.** Connect the model directly to Gateway MCP with the verified configuration, limit the tool surface, validate citations and distinguish facts from hypotheses. Record safe tool status and handle provider/Gateway failures. **Gate:** a real prompt invokes discovered methods and creates a reviewable proposal; failures are visible and do not fabricate an answer.
4. **Product UI.** Build the incident list and room, evidence timeline, investigation flow, proposal review, and audit history to the design above. **Gate:** a human completes the scenario on a fresh seed in a real browser, including rejection and approval; desktop, narrow viewport, keyboard, contrast, loading and error states are checked.
5. **Reliability and submission.** Add end-to-end and integration coverage, verify a clean install and documented startup, exercise reset and rerun, capture fresh demo evidence, and document exact environment requirements and limitations. **Gate:** tests/typecheck/build pass; no secrets in source; a reviewer can follow README to the live MCP action and persistent approval without hidden setup. Record observed performance/reliability rather than asserting unmeasured numbers.

Make small, coherent commits as milestones land. Keep the pull request reviewable and accurately distinguish the plan from implemented behavior. The user will decide when to merge.

## 7. Verification and demo

**Automated checks:** unit tests for input validation, citation ownership, action state transitions and idempotency; database integration tests for atomic approval and concurrent retries; MCP contract test against a real Gateway for discovery, read, draft creation and rejection of invalid calls; browser tests for investigation, approval, rejection and refresh; error-path tests for an unavailable model or Gateway. Use a controlled test database; the reset operation must never point at production. Do not treat mocked provider tests as proof that the live MCP integration works.

**Manual release rehearsal:** start from a clean checkout and seeded database, run the documented startup, perform the scenario at least twice including after restart, inspect the real MCP call evidence, verify the approved sandbox effect and audit record, exercise a failure state, check desktop and narrow-screen UI, and confirm no secrets appear in the repository or demo media. Clearly label synthetic inputs and simulated actions throughout. If external credentials or connectivity are unavailable, report the exact unverified step rather than presenting a prerecorded or canned response as live.

**Suggested 2–3 minute judge story:** (1) start with the checkout alert and show its impact; (2) ask the incident question and show real Gateway-discovered methods being invoked; (3) open the timeline and evidence behind the hypothesis; (4) review, approve and verify the simulated action and durable audit; (5) briefly show the static backend method and Gateway/Vision connection. Finish with how to run it. Prepare a recorded backup, but label it as a recording and do not substitute it for a working submission.

## 8. Dependencies and open risks

- **Credentials:** a Graftcode Portal project key and a model-provider API key will be needed for live integration. Supply them through the runtime's secret/environment configuration, not chat, commits, screenshots, or PRs. A safe demo session secret and database credentials will also be generated or configured securely.
- **Gateway compatibility:** JavaScript signatures, static-method discovery, exact tool schemas, authentication, transport and hosting are to be proven, not assumed. [Graftcode's JavaScript MCP quick start](https://docs.graftcode.com/quick-start/expose-mcp/javascript) documents Gateway discovery and static methods; its [security guidance](https://docs.graftcode.com/how-to-guides/expose-receiver-methods-for-mcp) makes authorization application work. [Gateway CLI reference](https://docs.graftcode.com/reference/gateway-cli-reference) documents `GC_PROJECT_KEY` and listener configuration.
- **Provider networking and approvals:** [OpenAI's remote MCP guide](https://developers.openai.com/api/docs/guides/tools-connectors-mcp) documents supported transports, reachable endpoints, tool filtering and approval behavior. Validate the selected deployment and SDK versions end to end; if incompatible, choose another supported MCP client rather than writing a custom wrapper around the tools.
- **Trustworthiness:** retrieved text can contain prompt injection and a model can draw the wrong inference. Restricted methods, server-side validation, citations, explicit uncertainty and a human approval boundary reduce risk; they do not make generated analysis infallible.
- **Submission logistics:** the current GitHub repository is public. The final README, functioning implementation, demonstration, and `#BuildWithGraftCode` showcase remain future work. The participant confirmed there are no additional criteria outside the supplied guide. Public social posts and submission actions require the participant's explicit authorization.
