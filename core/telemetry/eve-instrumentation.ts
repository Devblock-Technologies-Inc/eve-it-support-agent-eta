import { defineInstrumentation } from "eve/instrumentation";
import { getDatabase, isDatabaseConfigured } from "../db/client";
import { describeError } from "../shared/errors";
import {
  capabilityRequestRow,
  capabilitySettledRow,
  modelCallSettledRow,
  sessionStartRow,
  turnStartRow,
  type AppFeature,
  type TelemetryContext,
} from "./rows";
import { TelemetryStore } from "./store";

/**
 * eve lifecycle instrumentation that persists application-level agent telemetry
 * (sessions, turns, model calls with tokens and AI Gateway cost, tool/skill/subagent
 * calls) to Postgres for the Observability dashboard.
 *
 * - Metadata only: the trace policy records no inputs or outputs, so prompts, tool
 *   arguments, and document text never reach this file or the database.
 * - Non-blocking: handlers enqueue writes and return; `flush` (called by eve before a
 *   session goes idle) drains them, so serverless instances don't drop writes.
 * - Fail-open: without DATABASE_URL it is a no-op; database errors are logged, never
 *   surfaced to the agent.
 *
 * Agent Runs (Vercel's eve trace viewer) keeps working independently of this file.
 */
export function createTelemetryInstrumentation(options: {
  readonly feature: AppFeature;
  readonly agentName: string;
}) {
  const context: TelemetryContext = {
    feature: options.feature,
    defaultAgentName: options.agentName,
    environment: process.env.VERCEL_ENV ?? "development",
  };
  const writer = new TelemetryWriter();
  const enqueue = (key: string, write: (store: TelemetryStore) => Promise<void>) => writer.enqueue(key, write);

  return defineInstrumentation({
    tracePolicy: () => ({ emit: true, recordInputs: false, recordOutputs: false }),
    events: {
      "session.started": (event) => {
        const row = sessionStartRow(event, context, new Date());
        enqueue(`session:${event.sessionId}`, (store) => store.sessionStarted(row));
      },
      "session.ended": (event) => {
        const at = new Date();
        enqueue(`session:${event.sessionId}`, (store) =>
          store.sessionEnded(event.sessionId, event.outcome, event.errorCode ?? null, at),
        );
      },
      "turn.started": (event) => {
        const row = turnStartRow(event, context, new Date());
        enqueue(`turn:${event.sessionId}:${event.turnId}`, (store) => store.turnStarted(row));
      },
      "turn.settled": (event) => {
        const at = new Date();
        enqueue(`turn:${event.sessionId}:${event.turnId}`, (store) =>
          store.turnSettled(event.sessionId, event.turnId, event.outcome, event.errorCode ?? null, at),
        );
      },
      "model.call.started": (event) => {
        const input = {
          idempotencyKey: event.idempotencyKey,
          sessionId: event.scope.sessionId,
          rootSessionId: event.scope.rootSessionId,
          turnId: event.scope.turnId ?? null,
          feature: context.feature,
          modelId: event.model.modelId,
          provider: event.model.provider,
          startedAt: new Date(),
          environment: context.environment,
        };
        enqueue(event.idempotencyKey, (store) => store.modelCallStarted(input));
      },
      "model.call.settled": (event) => {
        const row = modelCallSettledRow(event, new Date());
        enqueue(event.idempotencyKey, (store) => store.modelCallSettled(row, context.feature, context.environment));
      },
      "call.requested": (event, ctx) => {
        const row = capabilityRequestRow(event, new Date());
        ctx.state.set({ track: row !== null, callId: event.callId });
        if (row === null) return;
        enqueue(event.idempotencyKey, (store) =>
          store.capabilityRequested(row, context.feature, context.environment),
        );
      },
      "call.settled": (event, ctx) => {
        const state = readCallState(ctx.state.get());
        if (state?.track === false) return;
        const row = capabilitySettledRow(event, new Date());
        const scope = {
          callId: state?.callId ?? event.idempotencyKey,
          sessionId: event.scope.sessionId,
          rootSessionId: event.scope.rootSessionId,
          turnId: event.scope.turnId ?? null,
        };
        enqueue(event.idempotencyKey, (store) =>
          store.capabilitySettled(row, scope, context.feature, context.environment),
        );
      },
    },
    flush: () => writer.flush(),
  });
}

function readCallState(value: unknown): { track: boolean; callId: string | undefined } | undefined {
  if (typeof value !== "object" || value === null || !("track" in value)) return undefined;
  const record = value as { track?: unknown; callId?: unknown };
  return {
    track: record.track !== false,
    callId: typeof record.callId === "string" ? record.callId : undefined,
  };
}

/**
 * Serializes writes per key (a call's start and settle stay in order within a process)
 * while different keys write concurrently.
 */
class TelemetryWriter {
  private readonly chains = new Map<string, Promise<void>>();
  private readonly enabled = isDatabaseConfigured();
  private lastErrorLoggedAt = 0;

  enqueue(key: string, write: (store: TelemetryStore) => Promise<void>): void {
    if (!this.enabled) return;
    const previous = this.chains.get(key) ?? Promise.resolve();
    const next = previous
      .then(async () => write(new TelemetryStore(await getDatabase())))
      .catch((error: unknown) => this.report(error))
      .finally(() => {
        if (this.chains.get(key) === next) this.chains.delete(key);
      });
    this.chains.set(key, next);
  }

  async flush(): Promise<void> {
    if (this.chains.size === 0) return;
    const pending = Promise.allSettled([...this.chains.values()]);
    await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 5_000))]);
  }

  private report(error: unknown): void {
    const now = Date.now();
    if (now - this.lastErrorLoggedAt < 60_000) return;
    this.lastErrorLoggedAt = now;
    console.warn(`[telemetry] write failed (further errors suppressed for 60s): ${describeError(error)}`);
  }
}
