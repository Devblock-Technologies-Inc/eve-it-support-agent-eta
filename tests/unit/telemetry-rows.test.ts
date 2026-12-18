import { describe, expect, it } from "vitest";
import type { InstrumentationEvent } from "eve/instrumentation";
import {
  capabilityRequestRow,
  capabilitySettledRow,
  modelCallSettledRow,
  readGatewayMetadata,
  sessionStartRow,
  turnStartRow,
} from "../../core/telemetry/rows";
import { gatewayReportingTags } from "../../core/telemetry/gateway-tags";

const AT = new Date("2026-12-17T12:00:00Z");
const context = { feature: "it-support" as const, defaultAgentName: "it-support", environment: "preview" };
const scope = { runId: "run_1", attempt: 0, rootSessionId: "root_1", sessionId: "sess_1", turnId: "turn_1" };

describe("telemetry row mapping", () => {
  it("records subagent sessions with their parent lineage", () => {
    const row = sessionStartRow(
      {
        type: "session.started",
        idempotencyKey: "k",
        rootSessionId: "root_1",
        sessionId: "child_1",
        parentLineage: { callId: "call_9", sessionId: "root_1", subagentName: "database-specialist", turnId: "turn_1" },
      } as InstrumentationEvent<"session.started">,
      context,
      AT,
    );
    expect(row).toMatchObject({
      sessionId: "child_1",
      agentName: "database-specialist",
      parentSessionId: "root_1",
      parentCallId: "call_9",
      feature: "it-support",
      environment: "preview",
    });
  });

  it("marks subagent turns", () => {
    const row = turnStartRow(
      {
        type: "turn.started",
        idempotencyKey: "k",
        rootSessionId: "root_1",
        sessionId: "sess_1",
        turnId: "turn_1",
        sequence: 0,
        agentName: "it-support",
      } as InstrumentationEvent<"turn.started">,
      context,
      AT,
    );
    expect(row.isSubagent).toBe(false);
  });

  it("prefers AI Gateway's reported cost (a decimal string) over the provider cost", () => {
    const row = modelCallSettledRow(
      {
        type: "model.call.settled",
        outcome: "completed",
        idempotencyKey: "mc_1",
        finishReason: "stop",
        responseModelId: "gpt-5.4-mini-2026",
        scope,
        usage: { inputTokens: 1200, outputTokens: 300, costUsd: 0.5, inputTokenDetails: { cacheReadTokens: 800 } },
        providerMetadata: {
          gateway: { cost: "0.0045405", marketCost: "0.005", generationId: "gen_01", routing: { finalProvider: "openai" } },
        },
      } as InstrumentationEvent<"model.call.settled">,
      AT,
    );
    expect(row).toMatchObject({
      outcome: "completed",
      inputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 800,
      costUsd: 0.0045405,
      marketCostUsd: 0.005,
      costSource: "ai-gateway",
      generationId: "gen_01",
      gatewayProvider: "openai",
    });
  });

  it("falls back to provider-reported cost, and records no cost when there is none", () => {
    const base = { type: "model.call.settled", outcome: "completed", idempotencyKey: "mc", finishReason: "stop", scope } as const;
    expect(
      modelCallSettledRow({ ...base, usage: { inputTokens: 1, costUsd: 0.01 } } as InstrumentationEvent<"model.call.settled">, AT),
    ).toMatchObject({ costUsd: 0.01, costSource: "provider" });
    expect(modelCallSettledRow({ ...base, usage: {} } as InstrumentationEvent<"model.call.settled">, AT)).toMatchObject({
      costUsd: null,
      costSource: null,
    });
  });

  it("maps failed model calls without usage", () => {
    const row = modelCallSettledRow(
      { type: "model.call.settled", outcome: "failed", idempotencyKey: "mc", errorType: "rate_limit", scope } as InstrumentationEvent<"model.call.settled">,
      AT,
    );
    expect(row).toMatchObject({ outcome: "failed", errorType: "rate_limit", inputTokens: null, costUsd: null });
  });

  it("ignores malformed gateway metadata", () => {
    expect(readGatewayMetadata({ gateway: { cost: "abc", routing: "oops" } })).toEqual({
      cost: null,
      marketCost: null,
      generationId: null,
      finalProvider: null,
    });
  });

  it("skips task-control calls and records tools, skills, and subagents", () => {
    const event = (kind: "tool" | "skill" | "agent" | "control", name: string) =>
      ({
        type: "call.requested",
        capability: { kind, name },
        frameworkTool: false,
        callId: "call_1",
        idempotencyKey: "cc_1",
        input: undefined,
        scope,
        toolName: name,
        startedAtMs: AT.getTime(),
      }) as InstrumentationEvent<"call.requested">;
    expect(capabilityRequestRow(event("control", "eve__task_wait"), AT)).toBeNull();
    expect(capabilityRequestRow(event("agent", "database-specialist"), AT)).toMatchObject({
      kind: "agent",
      name: "database-specialist",
      requestedAt: AT,
    });
  });

  it("measures call duration from the publisher when available", () => {
    const row = capabilitySettledRow(
      {
        type: "call.settled",
        outcome: "completed",
        idempotencyKey: "cc_1",
        scope,
        acceptedAtMs: 1_000,
        completedAtMs: 1_450,
      } as InstrumentationEvent<"call.settled">,
      AT,
    );
    expect(row).toMatchObject({ durationMs: 450, outcome: "completed", settledAt: new Date(1_450) });
  });
});

describe("AI Gateway reporting tags", () => {
  it("tags project, feature, and environment within the gateway's limits", () => {
    const tags = gatewayReportingTags("document-summary", "production");
    expect(tags).toEqual(["project:it-support-agent", "feature:document-summary", "env:production"]);
    expect(tags.length).toBeLessThanOrEqual(9); // leaves room for eve's agent:<name> tag (10 max)
    for (const tag of tags) expect(tag.length).toBeLessThanOrEqual(64);
  });
});
