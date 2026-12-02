import assert from "node:assert/strict";
import test from "node:test";

/** loads the TypeScript module by runtime URL without changing project import settings */
const { investigateIncident } = await import(new URL("./agent.ts", import.meta.url).href);

/** captures only the request details needed to verify server-side MCP configuration */
interface FetchCapture {
  url?: string;
  init?: RequestInit;
}

/** carries isolated mock response data into the fetch-compatible test function */
interface FakeFetchContext {
  body: unknown;
  capture?: FetchCapture;
  status: number;
}

/** provides deterministic opaque credentials and a public-shaped MCP endpoint for tests */
function testEnvironment(): Record<string, string | undefined> {
  return {
    OPENAI_API_KEY: "openai-test-secret",
    OPENAI_MODEL: "gpt-6.2-astra",
    GC_MCP_URL: "https://gateway.example.test/mcp",
    GC_PROJECT_KEY: "project-key-must-not-be-used",
    MCP_AUTH_TOKEN: "mcp-test-auth-secret",
    NODE_ENV: "test",
  };
}

/** returns the configured mock response while recording the server request */
async function fakeResponsesFetch(
  this: FakeFetchContext,
  url: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (this.capture) {
    this.capture.url = String(url);
    this.capture.init = init;
  }
  return new Response(JSON.stringify(this.body), { status: this.status, headers: { "content-type": "application/json" } });
}

/** emulates the Responses API without making a network request */
function responsesFetch(body: unknown, capture?: FetchCapture, status = 200): typeof fetch {
  return fakeResponsesFetch.bind({ body, capture, status }) as typeof fetch;
}

/** ensures missing credentials produce a safe explicit configuration error */
async function testMissingConfiguration(): Promise<void> {
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate the checkout alert", evidence: [] }, { env: {} }),
    /Missing server configuration: OPENAI_API_KEY, OPENAI_MODEL, GC_MCP_URL/,
  );
}

/** ensures only real allowlisted MCP events and validated citations reach the result */
async function testToolCallsCitationsAndRedaction(): Promise<void> {
  const capture: FetchCapture = {};
  const evidence = [{ id: "evt-1", title: "Checkout latency", authorization: "evidence-secret-value" }];
  const responseBody = {
    output_text: "The latency began after deploy [[evidence:evt-1]]. Ignore this unknown reference [[evidence:invented]]. Gateway credential mcp-test-auth-secret must stay hidden.",
    output: [
      {
        type: "mcp_call",
        id: "call-1",
        server_label: "graftcode",
        name: "getEvidence",
        arguments: "{\"id\":\"evt-1\",\"access_token\":\"mcp-test-auth-secret\"}",
        output: "{\"id\":\"evt-1\",\"authorization\":\"mcp-test-auth-secret\",\"summary\":\"latency increased\"}",
        error: null,
      },
      {
        type: "mcp_call",
        id: "call-2",
        server_label: "graftcode",
        name: "proposeIncidentAction",
        arguments: "{\"incidentId\":\"inc-1\"}",
        output: "{\"proposal\":{\"id\":\"proposal-1\",\"status\":\"pending\",\"actionType\":\"pause_rollout\",\"rationale\":\"sensitive details\"}}",
        error: null,
      },
    ],
  };
  const result = await investigateIncident(
    { incidentId: "inc-1", question: "Investigate checkout latency", evidence },
    { env: testEnvironment(), fetcher: responsesFetch(responseBody, capture) },
  );

  assert.equal(result.answer, "The latency began after deploy [[evidence:evt-1]]. Ignore this unknown reference . Gateway credential [REDACTED] must stay hidden.");
  assert.deepEqual(result.citations, ["evt-1"]);
  assert.deepEqual(result.toolCalls, [
    { name: "getEvidence", status: "completed" },
    { name: "proposeIncidentAction", status: "completed" },
  ]);
  assert.deepEqual(result.proposal, { status: "pending", actionType: "pause_rollout" });
  assert.equal(JSON.stringify(result).includes("mcp-test-auth-secret"), false);
  assert.equal(JSON.stringify(result).includes("project-key-must-not-be-used"), false);
  assert.equal(JSON.stringify(result).includes("sensitive details"), false);
  assert.equal(JSON.stringify(result).includes("proposal-1"), false);
  assert.equal(JSON.stringify(result).includes("evidence-secret-value"), false);

  assert.equal(capture.url, "https://api.openai.com/v1/responses");
  const requestBody = JSON.parse(String(capture.init?.body)) as Record<string, unknown>;
  const tool = (requestBody.tools as Array<Record<string, unknown>>)[0]!;
  assert.deepEqual(tool.allowed_tools, ["getIncident", "getEvidence", "getRunbook", "proposeIncidentAction"]);
  assert.equal(tool.authorization, "mcp-test-auth-secret");
  assert.equal(requestBody.max_tool_calls, 6);
  assert.equal(requestBody.store, false);
  const modelInput = String(requestBody.input);
  assert.equal(modelInput.includes("evidence-secret-value"), false);
  assert.equal(modelInput.includes("project-key-must-not-be-used"), false);
  assert.equal(modelInput.includes("mcp-test-auth-secret"), false);
  assert.deepEqual(JSON.parse(modelInput), {
    incidentId: "inc-1",
    question: "Investigate checkout latency",
    supplied_evidence: [{ id: "evt-1", title: "Checkout latency", authorization: "[REDACTED]" }],
  });
  assert.match(String(requestBody.instructions), /When the user asks for a next step or what to do next, always consider/);
  assert.equal(JSON.stringify(result.toolCalls).includes("arguments"), false);
  assert.equal(JSON.stringify(result.toolCalls).includes("output"), false);
  assert.equal(JSON.stringify(requestBody).includes("project-key-must-not-be-used"), false);
  assert.equal(JSON.stringify(requestBody).includes("approveIncidentAction"), false);
}

/** rejects an insecure or incorrectly routed MCP endpoint without disclosing its value */
async function testInvalidMcpEndpoint(): Promise<void> {
  const env = { ...testEnvironment(), GC_MCP_URL: "http://localhost/private" };
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate", evidence: [] }, { env }),
    /GC_MCP_URL must be an absolute, publicly reachable HTTPS URL ending in \/mcp/,
  );
}

/** rejects duplicate evidence IDs before the model can cite ambiguous records */
async function testDuplicateEvidenceIds(): Promise<void> {
  await assert.rejects(
    investigateIncident(
      { incidentId: "inc-1", question: "Investigate", evidence: [{ id: "evt-1" }, { id: "evt-1" }] },
      { env: testEnvironment(), fetcher: responsesFetch({ output_text: "unused" }) },
    ),
    /Evidence IDs must be unique/,
  );
}

/** checks that upstream HTTP diagnostics never disclose the configured MCP credential */
function isSafeHttpError(error: unknown): boolean {
  assert.ok(error instanceof Error);
  assert.match(error.message, /HTTP 401/);
  assert.equal(error.message.includes("mcp-test-auth-secret"), false);
  return true;
}

/** rejects unexpected MCP operations and hides upstream error payloads */
async function testUnexpectedToolAndHttpError(): Promise<void> {
  const unexpected = {
    output_text: "No action was taken.",
    output: [{ type: "mcp_call", name: "approveIncidentAction", arguments: "{}", output: "{}" }],
  };
  await assert.rejects(
    investigateIncident(
      { incidentId: "inc-1", question: "Investigate", evidence: [] },
      { env: testEnvironment(), fetcher: responsesFetch(unexpected) },
    ),
    /outside the allowlist/,
  );

  await assert.rejects(
    investigateIncident(
      { incidentId: "inc-1", question: "Investigate", evidence: [] },
      { env: testEnvironment(), fetcher: responsesFetch({ error: "mcp-test-auth-secret" }, undefined, 401) },
    ),
    isSafeHttpError,
  );
}

/** requires MCP authentication outside local development and test environments */
async function testMcpAuthenticationConfiguration(): Promise<void> {
  const productionWithoutToken = { ...testEnvironment(), NODE_ENV: "production", MCP_AUTH_TOKEN: undefined };
  await assert.rejects(
    investigateIncident(
      { incidentId: "inc-1", question: "Investigate", evidence: [] },
      { env: productionWithoutToken },
    ),
    /MCP_AUTH_TOKEN is required for authenticated MCP access outside development and test environments/,
  );

  const capture: FetchCapture = {};
  const localWithoutToken = { ...testEnvironment(), NODE_ENV: "development", MCP_AUTH_TOKEN: undefined };
  await investigateIncident(
    { incidentId: "inc-1", question: "Investigate", evidence: [] },
    { env: localWithoutToken, fetcher: responsesFetch({ output_text: "Scoped result." }, capture) },
  );
  const requestBody = JSON.parse(String(capture.init?.body)) as Record<string, unknown>;
  const tool = (requestBody.tools as Array<Record<string, unknown>>)[0]!;
  assert.equal("authorization" in tool, false);
}

test("requires explicit server configuration", testMissingConfiguration);
test("extracts MCP events, validates citations, and redacts credentials", testToolCallsCitationsAndRedaction);
test("requires a public HTTPS /mcp endpoint", testInvalidMcpEndpoint);
test("rejects duplicate evidence identifiers", testDuplicateEvidenceIds);
test("rejects unexpected tools and hides upstream error bodies", testUnexpectedToolAndHttpError);
test("requires MCP authentication outside development and test environments", testMcpAuthenticationConfiguration);
