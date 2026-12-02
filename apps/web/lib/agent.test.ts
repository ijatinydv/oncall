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
function testEnvironment(): Record<string, string> {
  return {
    OPENAI_API_KEY: "openai-test-secret",
    OPENAI_MODEL: "gpt-6.2-astra",
    GC_MCP_URL: "https://gateway.example.test/mcp",
    GC_PROJECT_KEY: "graftcode-test-secret",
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
    investigateIncident({ question: "Investigate the checkout alert", evidence: [] }, { env: {} }),
    /Missing server configuration: OPENAI_API_KEY, OPENAI_MODEL, GC_MCP_URL, GC_PROJECT_KEY/,
  );
}

/** ensures only real allowlisted MCP events and validated citations reach the result */
async function testToolCallsCitationsAndRedaction(): Promise<void> {
  const capture: FetchCapture = {};
  const evidence = [{ id: "evt-1", title: "Checkout latency", authorization: "evidence-secret-value" }];
  const responseBody = {
    output_text: "The latency began after deploy [[evidence:evt-1]]. Ignore this unknown reference [[evidence:invented]].",
    output: [
      {
        type: "mcp_call",
        id: "call-1",
        server_label: "graftcode",
        name: "getEvidence",
        arguments: "{\"id\":\"evt-1\",\"access_token\":\"graftcode-test-secret\"}",
        output: "{\"id\":\"evt-1\",\"authorization\":\"graftcode-test-secret\",\"summary\":\"latency increased\"}",
        error: null,
      },
      {
        type: "mcp_call",
        id: "call-2",
        server_label: "graftcode",
        name: "proposeIncidentAction",
        arguments: "{\"incidentId\":\"inc-1\"}",
        output: "{\"proposal\":{\"id\":\"proposal-1\",\"status\":\"draft\"}}",
        error: null,
      },
    ],
  };
  const result = await investigateIncident(
    { question: "Investigate checkout latency", evidence },
    { env: testEnvironment(), fetcher: responsesFetch(responseBody, capture) },
  );

  assert.equal(result.answer, "The latency began after deploy [[evidence:evt-1]]. Ignore this unknown reference .");
  assert.deepEqual(result.citations, ["evt-1"]);
  assert.equal(result.toolCalls?.length, 2);
  assert.equal(result.toolCalls?.[0]?.name, "getEvidence");
  assert.deepEqual(result.proposal, { proposal: { id: "proposal-1", status: "draft" } });
  assert.equal(JSON.stringify(result).includes("graftcode-test-secret"), false);
  assert.equal(JSON.stringify(result).includes("evidence-secret-value"), false);

  assert.equal(capture.url, "https://api.openai.com/v1/responses");
  const requestBody = JSON.parse(String(capture.init?.body)) as Record<string, unknown>;
  const tool = (requestBody.tools as Array<Record<string, unknown>>)[0]!;
  assert.deepEqual(tool.allowed_tools, ["listIncidents", "getIncident", "getEvidence", "getRunbook", "proposeIncidentAction"]);
  assert.equal(tool.authorization, "graftcode-test-secret");
  assert.equal(requestBody.max_tool_calls, 6);
  assert.equal(requestBody.store, false);
  assert.equal(String(requestBody.input).includes("evidence-secret-value"), false);
  assert.equal(JSON.stringify(requestBody).includes("approveIncidentAction"), false);
}

/** rejects an insecure or incorrectly routed MCP endpoint without disclosing its value */
async function testInvalidMcpEndpoint(): Promise<void> {
  const env = { ...testEnvironment(), GC_MCP_URL: "http://localhost/private" };
  await assert.rejects(
    investigateIncident({ question: "Investigate", evidence: [] }, { env }),
    /GC_MCP_URL must be an absolute, publicly reachable HTTPS URL ending in \/mcp/,
  );
}

/** rejects duplicate evidence IDs before the model can cite ambiguous records */
async function testDuplicateEvidenceIds(): Promise<void> {
  await assert.rejects(
    investigateIncident(
      { question: "Investigate", evidence: [{ id: "evt-1" }, { id: "evt-1" }] },
      { env: testEnvironment(), fetcher: responsesFetch({ output_text: "unused" }) },
    ),
    /Evidence IDs must be unique/,
  );
}

/** checks that upstream HTTP diagnostics never disclose the supplied project credential */
function isSafeHttpError(error: unknown): boolean {
  assert.ok(error instanceof Error);
  assert.match(error.message, /HTTP 401/);
  assert.equal(error.message.includes("graftcode-test-secret"), false);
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
      { question: "Investigate", evidence: [] },
      { env: testEnvironment(), fetcher: responsesFetch(unexpected) },
    ),
    /outside the allowlist/,
  );

  await assert.rejects(
    investigateIncident(
      { question: "Investigate", evidence: [] },
      { env: testEnvironment(), fetcher: responsesFetch({ error: "graftcode-test-secret" }, undefined, 401) },
    ),
    isSafeHttpError,
  );
}

test("requires explicit server configuration", testMissingConfiguration);
test("extracts MCP events, validates citations, and redacts credentials", testToolCallsCitationsAndRedaction);
test("requires a public HTTPS /mcp endpoint", testInvalidMcpEndpoint);
test("rejects duplicate evidence identifiers", testDuplicateEvidenceIds);
test("rejects unexpected tools and hides upstream error bodies", testUnexpectedToolAndHttpError);
