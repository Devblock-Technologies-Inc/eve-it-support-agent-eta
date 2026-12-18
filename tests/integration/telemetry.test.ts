import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  queryAgentOperations,
  queryModelUsage,
  queryRunDetail,
  queryToolExecution,
} from "../../core/observability/telemetry-queries";
import { resolveTimeRange } from "../../core/observability/time-range";
import { TelemetryStore } from "../../core/telemetry/store";
import { connectTestDatabase } from "./helpers";

const database = connectTestDatabase();
const store = new TelemetryStore(database.db);

beforeEach(() => database.reset());
afterAll(() => database.close());

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

async function seedConversation() {
  // Root IT support session with one turn that delegates to the database specialist.
  await store.sessionStarted({
    sessionId: "root_1",
    rootSessionId: "root_1",
    agentName: "it-support",
    feature: "it-support",
    parentSessionId: null,
    parentCallId: null,
    channelKind: "eve",
    title: "SQL Server incident",
    startedAt: minutesAgo(10),
    environment: "development",
  });
  await store.turnStarted({
    sessionId: "root_1",
    turnId: "t1",
    rootSessionId: "root_1",
    agentName: "it-support",
    feature: "it-support",
    isSubagent: false,
    sequence: 0,
    startedAt: minutesAgo(10),
    environment: "development",
  });
  await store.sessionStarted({
    sessionId: "child_1",
    rootSessionId: "root_1",
    agentName: "database-specialist",
    feature: "it-support",
    parentSessionId: "root_1",
    parentCallId: "call_agent",
    channelKind: null,
    title: null,
    startedAt: minutesAgo(9),
    environment: "development",
  });
  await store.turnStarted({
    sessionId: "child_1",
    turnId: "c1",
    rootSessionId: "root_1",
    agentName: "database-specialist",
    feature: "it-support",
    isSubagent: true,
    sequence: 0,
    startedAt: minutesAgo(9),
    environment: "development",
  });

  // A model call whose settle arrives before its start (cross-instance ordering).
  await store.modelCallSettled(
    {
      idempotencyKey: "mc_1",
      sessionId: "root_1",
      rootSessionId: "root_1",
      turnId: "t1",
      outcome: "completed",
      settledAt: minutesAgo(8),
      finishReason: "stop",
      responseModelId: "gpt-6-luna-fast",
      errorType: null,
      inputTokens: 5000,
      outputTokens: 400,
      cacheReadTokens: 1000,
      cacheWriteTokens: 0,
      costUsd: 0.01,
      marketCostUsd: 0.011,
      costSource: "ai-gateway",
      generationId: "gen_1",
      gatewayProvider: "openai",
    },
    "it-support",
    "development",
  );
  await store.modelCallStarted({
    idempotencyKey: "mc_1",
    sessionId: "root_1",
    rootSessionId: "root_1",
    turnId: "t1",
    feature: "it-support",
    modelId: "openai/gpt-6-luna-fast",
    provider: "gateway",
    startedAt: minutesAgo(8.05),
    environment: "development",
  });
  await store.modelCallStarted({
    idempotencyKey: "mc_2",
    sessionId: "child_1",
    rootSessionId: "root_1",
    turnId: "c1",
    feature: "it-support",
    modelId: "openai/gpt-5.4-mini",
    provider: "gateway",
    startedAt: minutesAgo(7),
    environment: "development",
  });
  await store.modelCallSettled(
    {
      idempotencyKey: "mc_2",
      sessionId: "child_1",
      rootSessionId: "root_1",
      turnId: "c1",
      outcome: "completed",
      settledAt: minutesAgo(6.9),
      finishReason: "stop",
      responseModelId: null,
      errorType: null,
      inputTokens: 1500,
      outputTokens: 300,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: null,
      marketCostUsd: null,
      costSource: null,
      generationId: null,
      gatewayProvider: null,
    },
    "it-support",
    "development",
  );

  // Tool, skill, and subagent calls; one tool call settles before it is requested.
  const scope = { sessionId: "root_1", rootSessionId: "root_1", turnId: "t1" };
  await store.capabilitySettled(
    { idempotencyKey: "cc_tool", settledAt: minutesAgo(9.5), durationMs: 40, outcome: "completed", errorCode: null, inputTokens: null, outputTokens: null },
    { ...scope, callId: "call_tool" },
    "it-support",
    "development",
  );
  await store.capabilityRequested(
    { idempotencyKey: "cc_tool", callId: "call_tool", ...scope, kind: "tool", name: "get_system_status", isRemote: false, frameworkTool: false, requestedAt: minutesAgo(9.51) },
    "it-support",
    "development",
  );
  await store.capabilityRequested(
    { idempotencyKey: "cc_skill", callId: "call_skill", ...scope, kind: "skill", name: "incident-triage", isRemote: false, frameworkTool: true, requestedAt: minutesAgo(9.4) },
    "it-support",
    "development",
  );
  await store.capabilitySettled(
    { idempotencyKey: "cc_skill", settledAt: minutesAgo(9.39), durationMs: null, outcome: "completed", errorCode: null, inputTokens: null, outputTokens: null },
    { ...scope, callId: "call_skill" },
    "it-support",
    "development",
  );
  await store.capabilityRequested(
    { idempotencyKey: "cc_agent", callId: "call_agent", ...scope, kind: "agent", name: "database-specialist", isRemote: false, frameworkTool: false, requestedAt: minutesAgo(9.2) },
    "it-support",
    "development",
  );
  await store.capabilitySettled(
    { idempotencyKey: "cc_agent", settledAt: minutesAgo(6.8), durationMs: null, outcome: "failed", errorCode: "SUBAGENT_FAILED", inputTokens: 1500, outputTokens: 300 },
    { ...scope, callId: "call_agent" },
    "it-support",
    "development",
  );

  await store.turnSettled("child_1", "c1", "completed", null, minutesAgo(6.8));
  await store.turnSettled("root_1", "t1", "completed", null, minutesAgo(6));
}

describe("telemetry persistence and aggregation", () => {
  it("merges start and settle events in either order", async () => {
    await seedConversation();
    const [model] = (await database.pool.query("select * from model_calls where idempotency_key = 'mc_1'")).rows;
    expect(model).toMatchObject({ model_id: "openai/gpt-6-luna-fast", outcome: "completed", input_tokens: 5000 });
    expect(model.duration_ms).toBeGreaterThanOrEqual(2_000);
    const [tool] = (await database.pool.query("select * from capability_calls where idempotency_key = 'cc_tool'")).rows;
    expect(tool).toMatchObject({ kind: "tool", name: "get_system_status", outcome: "completed", duration_ms: 40 });
  });

  it("aggregates agent operations, model usage, and tool execution for a time range", async () => {
    await seedConversation();
    const range = resolveTimeRange("1h");

    const agents = await queryAgentOperations(database.db, range);
    expect(agents.totals).toMatchObject({
      turns: 1,
      sessions: 1,
      completed: 1,
      failed: 0,
      inputTokens: 6500,
      outputTokens: 700,
      toolInvocations: 1,
      skillLoads: 1,
      subagentDelegations: 1,
    });
    expect(agents.totals.averageDurationMs).toBeGreaterThan(200_000);
    expect(agents.byAgent.map((row) => row.agent).sort()).toEqual(["database-specialist", "it-support"]);
    expect(agents.recentRuns[0]).toMatchObject({
      sessionId: "root_1",
      turns: 1,
      toolCalls: 1,
      subagentCalls: 1,
      inputTokens: 6500,
      status: "completed",
      costUsd: 0.01,
    });
    expect(agents.runsSeries.reduce((sum, point) => sum + point.values.completed, 0)).toBe(1);

    const models = await queryModelUsage(database.db, range);
    expect(models.totals).toMatchObject({ requests: 2, inputTokens: 6500, outputTokens: 700, costUsd: 0.01, costedRequests: 1 });
    expect(models.byProvider).toEqual([{ provider: "openai", requests: 2, costUsd: 0.01 }]);
    expect(models.byModel.map((row) => row.model).sort()).toEqual(["openai/gpt-5.4-mini", "openai/gpt-6-luna-fast"]);

    const tools = await queryToolExecution(database.db, range);
    expect(tools.totals).toMatchObject({ calls: 3, succeeded: 2, failed: 1 });
    expect(tools.byKind.map((row) => row.kind).sort()).toEqual(["agent", "skill", "tool"]);
    expect(tools.recent[0]?.agentName).toBe("it-support");
  });

  it("returns the full execution record of a run, including delegated sessions", async () => {
    await seedConversation();
    const detail = await queryRunDetail(database.db, "root_1");
    expect(detail?.sessions.map((session) => session.agentName)).toEqual(["it-support", "database-specialist"]);
    expect(detail?.turns).toHaveLength(2);
    expect(detail?.modelCalls).toHaveLength(2);
    expect(detail?.capabilityCalls.map((call) => call.name)).toEqual(["get_system_status", "incident-triage", "database-specialist"]);
    expect(await queryRunDetail(database.db, "missing")).toBeNull();
  });

  it("counts eve's session-level failures as failed runs", async () => {
    const base = {
      rootSessionId: "",
      agentName: "document-summarizer",
      feature: "document-summary" as const,
      parentSessionId: null,
      parentCallId: null,
      channelKind: "eve",
      title: null,
      environment: "development",
    };
    // 1) MODEL_CALL_FAILED: eve fails the session and reports the open turn as cancelled.
    await store.sessionStarted({ ...base, sessionId: "s_model", rootSessionId: "s_model", startedAt: minutesAgo(5) });
    await store.turnStarted({
      sessionId: "s_model",
      turnId: "t1",
      rootSessionId: "s_model",
      agentName: "document-summarizer",
      feature: "document-summary",
      isSubagent: false,
      sequence: 0,
      startedAt: minutesAgo(5),
      environment: "development",
    });
    await store.turnSettled("s_model", "t1", "cancelled", null, minutesAgo(4.9));
    await store.sessionEnded("s_model", "failed", "MODEL_CALL_FAILED", minutesAgo(4.9));
    // 2) The session fails before any turn starts (for example sandbox preparation).
    await store.sessionStarted({ ...base, sessionId: "s_early", rootSessionId: "s_early", agentName: "it-support", startedAt: minutesAgo(3) });
    await store.sessionEnded("s_early", "failed", "WORKFLOW_EXECUTION_FAILED", minutesAgo(2.9));

    const agents = await queryAgentOperations(database.db, resolveTimeRange("1h"));
    expect(agents.totals).toMatchObject({ turns: 2, sessions: 2, failed: 2, cancelled: 0, completed: 0 });
    expect(agents.runsSeries.reduce((sum, point) => sum + point.values.failed, 0)).toBe(2);
    expect(agents.recentRuns.map((run) => [run.sessionId, run.status])).toEqual([
      ["s_early", "failed"],
      ["s_model", "failed"],
    ]);
  });

  it("reports an empty range without errors", async () => {
    const agents = await queryAgentOperations(database.db, resolveTimeRange("24h"));
    expect(agents.totals.turns).toBe(0);
    expect(agents.recentRuns).toEqual([]);
    const models = await queryModelUsage(database.db, resolveTimeRange("24h"));
    expect(models.totals.costUsd).toBeNull();
  });
});
