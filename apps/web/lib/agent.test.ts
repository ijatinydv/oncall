import assert from "node:assert/strict";
import test from "node:test";
import { Agent as OpenAIAgent, MCPServerStreamableHttp } from "@openai/agents";
import type { AgentRunResult, AgentsSdkPort, McpServerPort } from "./agent";

/** selects the node-compatible source path used by the strip-types test runner */
const agentModulePath = "./agent.ts";
/** loads the implementation without requiring typescript extension imports in project builds */
const { investigateIncident } = await import(agentModulePath);

/** tracks sdk constructor options and lifecycle events for isolated agent tests */
interface FakeSdkControl {
  mcpOptions?: Record<string, unknown>;
  agentOptions?: Record<string, unknown>;
  input?: string;
  runOptions?: { maxTurns: number; signal: AbortSignal };
  result?: AgentRunResult;
  connectCount: number;
  closeCount: number;
  failConnect?: boolean;
  failRun?: boolean;
}

/** creates deterministic sdk doubles while leaving production on the official package */
function makeSdk(control: FakeSdkControl): AgentsSdkPort {
  /** captures sdk mcp options and connection lifecycle for assertions */
  class FakeMcpServer implements McpServerPort {
    /** stores the server configuration that production passes to the sdk */
    constructor(options: Record<string, unknown>) {
      control.mcpOptions = options;
    }

    /** records connection attempts and can simulate a sanitized startup failure */
    async connect(): Promise<void> {
      control.connectCount += 1;
      if (control.failConnect) throw new Error("connection error containing secret");
    }

    /** records cleanup calls made by the investigation lifecycle */
    async close(): Promise<void> {
      control.closeCount += 1;
    }
  }

  /** captures agent options that bind model instructions and mcp tools */
  class FakeAgent {
    /** stores the sdk agent configuration for behavior assertions */
    constructor(options: Record<string, unknown>) {
      control.agentOptions = options;
    }
  }

  return {
    Agent: FakeAgent,
    MCPServerStreamableHttp: FakeMcpServer,
    run: async (_agent, input, runOptions) => {
      control.input = input;
      control.runOptions = runOptions;
      if (control.failRun) throw new Error("provider error containing secret");
      if (!control.result) throw new Error("missing test result");
      return control.result;
    },
  };
}

/** supplies local-only credentials and a known evidence record for sdk boundary tests */
function makeControl(result?: AgentRunResult): FakeSdkControl {
  return {
    result,
    connectCount: 0,
    closeCount: 0,
  };
}

/** provides openai sdk configuration without requiring an external api call */
function makeEnvironment(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    OPENAI_API_KEY: "openai-test-secret",
    OPENAI_MODEL: "gpt-6.2-astra",
    GC_PROJECT_KEY: "project-key-test-placeholder",
    NODE_ENV: "test",
    ...overrides,
  };
}

/** returns the real tool trace shape emitted by agents sdk run results */
function makeRunResult(answer = "Latency started after deploy [[evidence:ev-1]]."): AgentRunResult {
  return {
    finalOutput: answer,
    newItems: [
      {
        type: "tool_call_item",
        toolName: "getEvidence",
        callId: "call-evidence",
        rawItem: { type: "function_call", callId: "call-evidence", name: "getEvidence", arguments: "{\"incidentId\":\"inc-1\"}" },
      },
      {
        type: "tool_call_output_item",
        callId: "call-evidence",
        rawItem: { type: "function_call_output", callId: "call-evidence" },
        output: "{\"authorization\":\"mcp-test-secret\",\"summary\":\"latency increased\"}",
      },
      {
        type: "tool_call_item",
        toolName: "proposeIncidentAction",
        callId: "call-proposal",
        rawItem: { type: "function_call", callId: "call-proposal", name: "proposeIncidentAction", arguments: "[redacted]" },
      },
      {
        type: "tool_call_output_item",
        callId: "call-proposal",
        rawItem: { type: "function_call_output", callId: "call-proposal" },
        output: JSON.stringify({
          id: "proposal-secret-id",
          incidentId: "inc-1",
          status: "pending",
          actionType: "pause_rollout",
          arguments: { internal: "sensitive proposal body" },
          rationale: "private proposal rationale",
          evidenceIds: ["ev-1"],
        }),
      },
    ],
  };
}

/** returns the pre-dispatch guardrail installed on the sdk mcp server */
function getScopeGuardrail(control: FakeSdkControl): { run: (data: { toolCall: { name: string; arguments: string } }) => Promise<{ behavior: { type: string; message?: string } }> } {
  const guardrails = control.mcpOptions?.toolInputGuardrails;
  assert.ok(Array.isArray(guardrails));
  return guardrails[0] as ReturnType<typeof getScopeGuardrail>;
}

/** accepts one incident, verified evidence citations, and a real draft-only proposal trace */
async function testSdkLifecycleAndSafeResults(): Promise<void> {
  const control = makeControl(makeRunResult("Latency started after deploy [[evidence:ev-1]]; ignore me [[evidence:unknown]]. mcp-test-secret"));
  const result = await investigateIncident(
    { incidentId: "inc-1", question: "What should we do next?", evidence: [{ id: "ev-1", summary: "latency rose" }] },
    { env: makeEnvironment({ MCP_AUTH_TOKEN: "mcp-test-secret" }), sdk: makeSdk(control) },
  );

  assert.equal(control.connectCount, 1);
  assert.equal(control.closeCount, 1);
  assert.equal(control.mcpOptions?.url, "http://127.0.0.1:8081/mcp");
  assert.deepEqual(control.mcpOptions?.toolFilter, {
    allowedToolNames: ["getIncident", "getEvidence", "getRunbook", "proposeIncidentAction"],
  });
  assert.deepEqual(control.mcpOptions?.requestInit, { headers: { authorization: "Bearer mcp-test-secret" } });
  assert.deepEqual(control.agentOptions?.mcpServers, [control.mcpOptions ? assertMcpServer(control) : undefined]);
  assert.equal(control.runOptions?.maxTurns, 6);
  assert.ok(control.runOptions?.signal instanceof AbortSignal);
  assert.ok(!String(control.input).includes("mcp-test-secret"));
  assert.ok(!String(control.input).includes("project-key-test-placeholder"));
  assert.ok(!JSON.stringify(control.mcpOptions).includes("project-key-test-placeholder"));
  assert.match(String(control.agentOptions?.instructions), /Whenever the user asks for a next step/);
  assert.equal(result.answer, "Latency started after deploy [[evidence:ev-1]]; ignore me . [REDACTED]");
  assert.deepEqual(result.citations, ["ev-1"]);
  assert.deepEqual(result.toolCalls, [
    { name: "getEvidence", status: "completed" },
    { name: "proposeIncidentAction", status: "completed" },
  ]);
  assert.deepEqual(result.proposal, { status: "pending", actionType: "pause_rollout" });
  assert.equal(JSON.stringify(result).includes("mcp-test-secret"), false);
  assert.equal(JSON.stringify(result).includes("proposal-secret-id"), false);
  assert.equal(JSON.stringify(result).includes("sensitive proposal body"), false);
  assert.equal(JSON.stringify(result).includes("private proposal rationale"), false);
  assert.equal(JSON.stringify(result.toolCalls).includes("arguments"), false);
  assert.equal(JSON.stringify(result.toolCalls).includes("output"), false);

  const evidenceDecision = await getScopeGuardrail(control).run({
    toolCall: { name: "getEvidence", arguments: JSON.stringify({ incidentId: "inc-1" }) },
  });
  assert.equal(evidenceDecision.behavior.type, "allow");
  const proposalDecision = await getScopeGuardrail(control).run({
    toolCall: {
      name: "proposeIncidentAction",
      arguments: JSON.stringify({
        incidentId: "inc-1",
        actionType: "pause_rollout",
        argumentsJson: "{\"rollout\":\"checkout\"}",
        rationale: "Evidence shows a regression.",
        evidenceIdsJson: "[\"ev-1\"]",
        idempotencyKey: "proposal-inc-1-1",
      }),
    },
  });
  assert.equal(proposalDecision.behavior.type, "allow");
}

/** retains the mcp server instance passed to the sdk agent for identity assertions */
function assertMcpServer(control: FakeSdkControl): unknown {
  const servers = control.agentOptions?.mcpServers;
  assert.ok(Array.isArray(servers));
  return servers[0];
}

/** defaults to loopback MCP and refuses unprotected non-local endpoints */
async function testMcpEndpointRules(): Promise<void> {
  const noToken = makeEnvironment({ GC_MCP_URL: "https://gateway.example.test/mcp" });
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate", evidence: [] }, { env: noToken, sdk: makeSdk(makeControl(makeRunResult())) }),
    /MCP_AUTH_TOKEN is required for non-local HTTPS MCP access/,
  );
  const unsafeHttp = makeEnvironment({
    GC_MCP_URL: "http://gateway.example.test/mcp",
    MCP_AUTH_TOKEN: "mcp-test-secret",
    MCP_ALLOW_PRIVATE_HTTP: "true",
  });
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate", evidence: [] }, { env: unsafeHttp, sdk: makeSdk(makeControl(makeRunResult())) }),
    /GC_MCP_URL must be loopback HTTP, explicitly enabled private HTTP, or HTTPS/,
  );
  const untrustedComposeHttp = makeEnvironment({
    GC_MCP_URL: "http://gateway:8081/mcp",
  });
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate", evidence: [] }, { env: untrustedComposeHttp, sdk: makeSdk(makeControl(makeRunResult())) }),
    /GC_MCP_URL must be loopback HTTP, explicitly enabled private HTTP, or HTTPS/,
  );

  const control = makeControl(makeRunResult());
  await investigateIncident(
    { incidentId: "inc-1", question: "Investigate", evidence: [] },
    {
      env: makeEnvironment({ GC_MCP_URL: "https://gateway.example.test/mcp", MCP_AUTH_TOKEN: "mcp-test-secret" }),
      sdk: makeSdk(control),
    },
  );
  assert.deepEqual(control.mcpOptions?.requestInit, { headers: { authorization: "Bearer mcp-test-secret" } });
  assert.equal(JSON.stringify(control.agentOptions).includes("mcp-test-secret"), false);

  const composeControl = makeControl(makeRunResult());
  const allowedComposeHttp = makeEnvironment({ GC_MCP_URL: "http://gateway:8081/mcp", MCP_ALLOW_PRIVATE_HTTP: "true" });
  const originalWarn = console.warn;
  const warnings: string[] = [];
  console.warn = (message?: unknown) => warnings.push(String(message));
  try {
    await investigateIncident(
      { incidentId: "inc-1", question: "Investigate", evidence: [] },
      { env: allowedComposeHttp, sdk: makeSdk(composeControl) },
    );
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(composeControl.mcpOptions?.url, "http://gateway:8081/mcp");
  assert.equal(composeControl.mcpOptions?.requestInit, undefined);
  assert.match(warnings.join(" "), /configuration is not a network security boundary/);
}

/** blocks cross-incident calls and citations outside supplied evidence before dispatch */
async function testScopeGuardrailRejectsUntrustedCalls(): Promise<void> {
  const control = makeControl(makeRunResult());
  await investigateIncident(
    { incidentId: "inc-1", question: "Investigate", evidence: [{ id: "ev-1" }] },
    { env: makeEnvironment(), sdk: makeSdk(control) },
  );
  const guardrail = getScopeGuardrail(control);
  const crossIncident = await guardrail.run({
    toolCall: { name: "getEvidence", arguments: JSON.stringify({ incidentId: "inc-2" }) },
  });
  assert.equal(crossIncident.behavior.type, "rejectContent");
  const unsupportedEvidence = await guardrail.run({
    toolCall: {
      name: "proposeIncidentAction",
      arguments: JSON.stringify({
        incidentId: "inc-1",
        actionType: "pause_rollout",
        argumentsJson: "{}",
        rationale: "Unsupported evidence",
        evidenceIdsJson: "[\"foreign-evidence\"]",
        idempotencyKey: "proposal-inc-1-2",
      }),
    },
  });
  assert.equal(unsupportedEvidence.behavior.type, "rejectContent");
  const unlistedTool = await guardrail.run({ toolCall: { name: "listIncidents", arguments: "{}" } });
  assert.equal(unlistedTool.behavior.type, "rejectContent");
  for (let count = 0; count < 3; count += 1) {
    const boundedCall = await guardrail.run({ toolCall: { name: "getEvidence", arguments: JSON.stringify({ incidentId: "inc-1" }) } });
    assert.equal(boundedCall.behavior.type, "allow");
  }
  const overLimit = await guardrail.run({ toolCall: { name: "getEvidence", arguments: JSON.stringify({ incidentId: "inc-1" }) } });
  assert.equal(overLimit.behavior.type, "rejectContent");
}

/** counts actual sdk tool call and output items without exposing their arguments */
async function testToolTraceStatusAndAnswerRequirement(): Promise<void> {
  const missingOutput = makeControl({
    finalOutput: "The incident remains under investigation.",
    newItems: [
      { type: "tool_call_item", toolName: "getIncident", callId: "unfinished", rawItem: { name: "getIncident", callId: "unfinished" } },
    ],
  });
  const result = await investigateIncident(
    { incidentId: "inc-1", question: "Investigate", evidence: [] },
    { env: makeEnvironment(), sdk: makeSdk(missingOutput) },
  );
  assert.deepEqual(result.toolCalls, [{ name: "getIncident", status: "failed" }]);
  assert.equal(result.proposal, undefined);

  await assert.rejects(
    investigateIncident(
      { incidentId: "inc-1", question: "Investigate", evidence: [] },
      { env: makeEnvironment(), sdk: makeSdk(makeControl({ finalOutput: "", newItems: [] })) },
    ),
    /Agents SDK returned no assistant text/,
  );
}

/** closes mcp after connection or model failures and sanitizes provider details */
async function testCleanupAndSanitizedErrors(): Promise<void> {
  const connectFailure = makeControl(makeRunResult());
  connectFailure.failConnect = true;
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate", evidence: [] }, { env: makeEnvironment(), sdk: makeSdk(connectFailure) }),
    /could not connect to the model or MCP gateway/,
  );
  assert.equal(connectFailure.closeCount, 1);

  const runFailure = makeControl(makeRunResult());
  runFailure.failRun = true;
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate", evidence: [] }, { env: makeEnvironment(), sdk: makeSdk(runFailure) }),
    /could not connect to the model or MCP gateway/,
  );
  assert.equal(runFailure.closeCount, 1);
}

/** rejects absent OpenAI configuration before constructing an MCP client */
async function testRequiredConfiguration(): Promise<void> {
  await assert.rejects(
    investigateIncident({ incidentId: "inc-1", question: "Investigate", evidence: [] }, { env: {}, sdk: makeSdk(makeControl()) }),
    /Missing server configuration: OPENAI_API_KEY, OPENAI_MODEL/,
  );
}

/** confirms the installed official package accepts the production sdk construction shape */
async function testInstalledSdkSurface(): Promise<void> {
  const server = new MCPServerStreamableHttp({
    url: "http://127.0.0.1:8081/mcp",
    name: "incident-gateway",
    toolFilter: { allowedToolNames: ["getIncident", "getEvidence", "getRunbook", "proposeIncidentAction"] },
    toolInputGuardrails: [],
  });
  const agent = new OpenAIAgent({
    name: "Incident Investigator",
    instructions: "Use only supplied evidence.",
    model: "gpt-6.2-astra",
    mcpServers: [server],
  });
  assert.ok(agent);
  assert.equal(server.name, "incident-gateway");
}

test("uses SDK MCP lifecycle, strict tool filtering, validated citations, and safe proposal metadata", testSdkLifecycleAndSafeResults);
test("defaults to localhost and requires authenticated HTTPS for remote MCP", testMcpEndpointRules);
test("rejects cross-incident, unsupported evidence, and unlisted MCP calls before dispatch", testScopeGuardrailRejectsUntrustedCalls);
test("reports actual SDK tool-call statuses and requires model-generated answer text", testToolTraceStatusAndAnswerRequirement);
test("closes SDK MCP sessions and sanitizes connection failures", testCleanupAndSanitizedErrors);
test("requires OpenAI API key and model configuration", testRequiredConfiguration);
test("constructs the installed official Agents SDK MCP server and agent", testInstalledSdkSurface);
