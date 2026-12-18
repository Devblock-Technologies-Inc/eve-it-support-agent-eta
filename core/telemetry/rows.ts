import type { InstrumentationEvent } from "eve/instrumentation";

/**
 * Pure mappings from eve lifecycle instrumentation events to telemetry rows.
 * Content (prompts, tool arguments, outputs) never reaches these functions: the
 * instrumentation's trace policy records metadata only.
 */

export type AppFeature = "it-support" | "document-summary";

export interface TelemetryContext {
  readonly feature: AppFeature;
  readonly defaultAgentName: string;
  readonly environment: string;
}

export interface SessionStartRow {
  readonly sessionId: string;
  readonly rootSessionId: string;
  readonly agentName: string;
  readonly feature: AppFeature;
  readonly parentSessionId: string | null;
  readonly parentCallId: string | null;
  readonly channelKind: string | null;
  readonly title: string | null;
  readonly startedAt: Date;
  readonly environment: string;
}

export function sessionStartRow(
  event: InstrumentationEvent<"session.started">,
  context: TelemetryContext,
  at: Date,
): SessionStartRow {
  return {
    sessionId: event.sessionId,
    rootSessionId: event.rootSessionId,
    agentName: event.agentName ?? event.parentLineage?.subagentName ?? context.defaultAgentName,
    feature: context.feature,
    parentSessionId: event.parentLineage?.sessionId ?? null,
    parentCallId: event.parentLineage?.callId ?? null,
    channelKind: event.channelKind ?? null,
    title: event.title === undefined ? null : event.title.slice(0, 200),
    startedAt: at,
    environment: context.environment,
  };
}

export interface TurnStartRow {
  readonly sessionId: string;
  readonly turnId: string;
  readonly rootSessionId: string;
  readonly agentName: string;
  readonly feature: AppFeature;
  readonly isSubagent: boolean;
  readonly sequence: number;
  readonly startedAt: Date;
  readonly environment: string;
}

export function turnStartRow(
  event: InstrumentationEvent<"turn.started">,
  context: TelemetryContext,
  at: Date,
): TurnStartRow {
  return {
    sessionId: event.sessionId,
    turnId: event.turnId,
    rootSessionId: event.rootSessionId,
    agentName: event.agentName ?? event.parentLineage?.subagentName ?? context.defaultAgentName,
    feature: context.feature,
    isSubagent: event.parentLineage !== undefined,
    sequence: event.sequence,
    startedAt: at,
    environment: context.environment,
  };
}

export interface ModelCallSettledRow {
  readonly idempotencyKey: string;
  readonly sessionId: string;
  readonly rootSessionId: string;
  readonly turnId: string | null;
  readonly outcome: "completed" | "failed";
  readonly settledAt: Date;
  readonly finishReason: string | null;
  readonly responseModelId: string | null;
  readonly errorType: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
  readonly costUsd: number | null;
  readonly marketCostUsd: number | null;
  readonly costSource: "ai-gateway" | "provider" | null;
  readonly generationId: string | null;
  readonly gatewayProvider: string | null;
}

export function modelCallSettledRow(
  event: InstrumentationEvent<"model.call.settled">,
  at: Date,
): ModelCallSettledRow {
  const base = {
    idempotencyKey: event.idempotencyKey,
    sessionId: event.scope.sessionId,
    rootSessionId: event.scope.rootSessionId,
    turnId: event.scope.turnId ?? null,
    settledAt: at,
  };
  if (event.outcome === "failed") {
    return {
      ...base,
      outcome: "failed",
      finishReason: null,
      responseModelId: null,
      errorType: event.errorType ?? "error",
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      costUsd: null,
      marketCostUsd: null,
      costSource: null,
      generationId: null,
      gatewayProvider: null,
    };
  }
  const gateway = readGatewayMetadata(event.providerMetadata);
  const providerCost = event.usage.costUsd;
  return {
    ...base,
    outcome: "completed",
    finishReason: event.finishReason,
    responseModelId: event.responseModelId ?? null,
    errorType: null,
    inputTokens: event.usage.inputTokens ?? null,
    outputTokens: event.usage.outputTokens ?? null,
    cacheReadTokens: event.usage.inputTokenDetails?.cacheReadTokens ?? null,
    cacheWriteTokens: event.usage.inputTokenDetails?.cacheWriteTokens ?? null,
    costUsd: gateway.cost ?? providerCost ?? null,
    marketCostUsd: gateway.marketCost,
    costSource: gateway.cost !== null ? "ai-gateway" : providerCost !== undefined ? "provider" : null,
    generationId: gateway.generationId,
    gatewayProvider: gateway.finalProvider,
  };
}

export interface GatewayMetadata {
  readonly cost: number | null;
  readonly marketCost: number | null;
  readonly generationId: string | null;
  readonly finalProvider: string | null;
}

/**
 * Reads AI Gateway's provider metadata. `cost` and `marketCost` arrive as decimal strings;
 * the fields are untyped in the SDK, so every value is checked before use.
 */
export function readGatewayMetadata(providerMetadata: Readonly<Record<string, unknown>> | undefined): GatewayMetadata {
  const gateway = asRecord(providerMetadata?.gateway);
  const routing = asRecord(gateway?.routing);
  return {
    cost: toFiniteNumber(gateway?.cost),
    marketCost: toFiniteNumber(gateway?.marketCost),
    generationId: typeof gateway?.generationId === "string" ? gateway.generationId : null,
    finalProvider: typeof routing?.finalProvider === "string" ? routing.finalProvider : null,
  };
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function toFiniteNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

export interface CapabilityRequestRow {
  readonly idempotencyKey: string;
  readonly callId: string;
  readonly sessionId: string;
  readonly rootSessionId: string;
  readonly turnId: string | null;
  readonly kind: string;
  readonly name: string;
  readonly isRemote: boolean;
  readonly frameworkTool: boolean;
  readonly requestedAt: Date;
}

/** Returns `null` for task-control calls (waiting on or cancelling tasks), which are not work. */
export function capabilityRequestRow(
  event: InstrumentationEvent<"call.requested">,
  at: Date,
): CapabilityRequestRow | null {
  if (event.capability.kind === "control") return null;
  return {
    idempotencyKey: event.idempotencyKey,
    callId: event.callId,
    sessionId: event.scope.sessionId,
    rootSessionId: event.scope.rootSessionId,
    turnId: event.scope.turnId ?? null,
    kind: event.capability.kind,
    name: event.capability.name,
    isRemote: event.capability.remote === true,
    frameworkTool: event.frameworkTool,
    requestedAt: event.startedAtMs === undefined ? at : new Date(event.startedAtMs),
  };
}

export interface CapabilitySettledRow {
  readonly idempotencyKey: string;
  readonly settledAt: Date;
  readonly durationMs: number | null;
  readonly outcome: string;
  readonly errorCode: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
}

export function capabilitySettledRow(
  event: InstrumentationEvent<"call.settled">,
  at: Date,
): CapabilitySettledRow {
  const measured =
    event.durationMs ??
    (event.acceptedAtMs !== undefined && event.completedAtMs !== undefined
      ? event.completedAtMs - event.acceptedAtMs
      : undefined);
  return {
    idempotencyKey: event.idempotencyKey,
    settledAt: event.completedAtMs === undefined ? at : new Date(event.completedAtMs),
    durationMs: measured === undefined ? null : Math.max(0, Math.round(measured)),
    outcome: event.outcome,
    errorCode: event.errorCode ?? null,
    inputTokens: event.usage?.inputTokens ?? null,
    outputTokens: event.usage?.outputTokens ?? null,
  };
}
