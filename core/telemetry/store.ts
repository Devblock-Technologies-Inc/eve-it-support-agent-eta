import type { Queryable } from "../db/client";
import type {
  CapabilityRequestRow,
  CapabilitySettledRow,
  ModelCallSettledRow,
  SessionStartRow,
  TurnStartRow,
} from "./rows";

/**
 * Idempotent upserts for telemetry rows. eve may replay lifecycle events after a crash,
 * and a start and its final event can arrive in either order across instances, so every
 * write is keyed by eve's idempotency key (or the session/turn id) and merges with
 * `coalesce` instead of overwriting.
 */
export class TelemetryStore {
  constructor(private readonly db: Queryable) {}

  async sessionStarted(row: SessionStartRow): Promise<void> {
    await this.db.query(
      `insert into agent_sessions (
         session_id, root_session_id, agent_name, feature, parent_session_id, parent_call_id,
         channel_kind, title, started_at, environment)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       on conflict (session_id) do update set
         agent_name = excluded.agent_name,
         title = coalesce(excluded.title, agent_sessions.title),
         started_at = least(agent_sessions.started_at, excluded.started_at)`,
      [
        row.sessionId,
        row.rootSessionId,
        row.agentName,
        row.feature,
        row.parentSessionId,
        row.parentCallId,
        row.channelKind,
        row.title,
        row.startedAt,
        row.environment,
      ],
    );
  }

  async sessionEnded(sessionId: string, outcome: string, errorCode: string | null, at: Date): Promise<void> {
    await this.db.query(
      `update agent_sessions set ended_at = $2, outcome = $3, error_code = $4 where session_id = $1`,
      [sessionId, at, outcome, errorCode],
    );
  }

  async turnStarted(row: TurnStartRow): Promise<void> {
    await this.db.query(
      `insert into agent_turns (
         session_id, turn_id, root_session_id, agent_name, feature, is_subagent, sequence,
         started_at, environment)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (session_id, turn_id) do update set
         started_at = least(agent_turns.started_at, excluded.started_at)`,
      [
        row.sessionId,
        row.turnId,
        row.rootSessionId,
        row.agentName,
        row.feature,
        row.isSubagent,
        row.sequence,
        row.startedAt,
        row.environment,
      ],
    );
  }

  async turnSettled(sessionId: string, turnId: string, outcome: string, errorCode: string | null, at: Date) {
    await this.db.query(
      `update agent_turns
          set settled_at = $3,
              outcome = $4,
              error_code = $5,
              duration_ms = greatest(0, round(extract(epoch from ($3::timestamptz - started_at)) * 1000))::int
        where session_id = $1 and turn_id = $2`,
      [sessionId, turnId, at, outcome, errorCode],
    );
  }

  async modelCallStarted(input: {
    readonly idempotencyKey: string;
    readonly sessionId: string;
    readonly rootSessionId: string;
    readonly turnId: string | null;
    readonly feature: string;
    readonly modelId: string;
    readonly provider: string;
    readonly startedAt: Date;
    readonly environment: string;
  }): Promise<void> {
    await this.db.query(
      `insert into model_calls (
         idempotency_key, session_id, root_session_id, turn_id, feature, model_id, provider,
         started_at, environment)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       on conflict (idempotency_key) do update set
         model_id = excluded.model_id,
         provider = excluded.provider,
         started_at = coalesce(model_calls.started_at, excluded.started_at),
         duration_ms = case when model_calls.settled_at is not null
           then greatest(0, round(extract(epoch from (model_calls.settled_at - excluded.started_at)) * 1000))::int
           else model_calls.duration_ms end`,
      [
        input.idempotencyKey,
        input.sessionId,
        input.rootSessionId,
        input.turnId,
        input.feature,
        input.modelId,
        input.provider,
        input.startedAt,
        input.environment,
      ],
    );
  }

  async modelCallSettled(row: ModelCallSettledRow, feature: string, environment: string): Promise<void> {
    await this.db.query(
      `insert into model_calls (
         idempotency_key, session_id, root_session_id, turn_id, feature, settled_at, outcome,
         finish_reason, response_model_id, error_type, input_tokens, output_tokens,
         cache_read_tokens, cache_write_tokens, cost_usd, market_cost_usd, cost_source,
         generation_id, gateway_provider, environment)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)
       on conflict (idempotency_key) do update set
         settled_at = excluded.settled_at,
         outcome = excluded.outcome,
         finish_reason = excluded.finish_reason,
         response_model_id = excluded.response_model_id,
         error_type = excluded.error_type,
         input_tokens = excluded.input_tokens,
         output_tokens = excluded.output_tokens,
         cache_read_tokens = excluded.cache_read_tokens,
         cache_write_tokens = excluded.cache_write_tokens,
         cost_usd = excluded.cost_usd,
         market_cost_usd = excluded.market_cost_usd,
         cost_source = excluded.cost_source,
         generation_id = excluded.generation_id,
         gateway_provider = excluded.gateway_provider,
         duration_ms = case when model_calls.started_at is not null
           then greatest(0, round(extract(epoch from (excluded.settled_at - model_calls.started_at)) * 1000))::int
           else model_calls.duration_ms end`,
      [
        row.idempotencyKey,
        row.sessionId,
        row.rootSessionId,
        row.turnId,
        feature,
        row.settledAt,
        row.outcome,
        row.finishReason,
        row.responseModelId,
        row.errorType,
        row.inputTokens,
        row.outputTokens,
        row.cacheReadTokens,
        row.cacheWriteTokens,
        row.costUsd,
        row.marketCostUsd,
        row.costSource,
        row.generationId,
        row.gatewayProvider,
        environment,
      ],
    );
  }

  async capabilityRequested(row: CapabilityRequestRow, feature: string, environment: string): Promise<void> {
    await this.db.query(
      `insert into capability_calls (
         idempotency_key, call_id, session_id, root_session_id, turn_id, feature, kind, name,
         is_remote, framework_tool, requested_at, environment)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       on conflict (idempotency_key) do update set
         kind = excluded.kind,
         name = excluded.name,
         is_remote = excluded.is_remote,
         framework_tool = excluded.framework_tool,
         requested_at = coalesce(capability_calls.requested_at, excluded.requested_at)`,
      [
        row.idempotencyKey,
        row.callId,
        row.sessionId,
        row.rootSessionId,
        row.turnId,
        feature,
        row.kind,
        row.name,
        row.isRemote,
        row.frameworkTool,
        row.requestedAt,
        environment,
      ],
    );
  }

  async capabilitySettled(
    row: CapabilitySettledRow,
    scope: { readonly callId: string; readonly sessionId: string; readonly rootSessionId: string; readonly turnId: string | null },
    feature: string,
    environment: string,
  ): Promise<void> {
    // `kind`/`name` are unknown when the settle arrives first; the request upsert fixes them.
    await this.db.query(
      `insert into capability_calls (
         idempotency_key, call_id, session_id, root_session_id, turn_id, feature, kind, name,
         settled_at, duration_ms, outcome, error_code, input_tokens, output_tokens, environment)
       values ($1, $2, $3, $4, $5, $6, 'unknown', 'unknown', $7, $8, $9, $10, $11, $12, $13)
       on conflict (idempotency_key) do update set
         settled_at = excluded.settled_at,
         outcome = excluded.outcome,
         error_code = excluded.error_code,
         input_tokens = excluded.input_tokens,
         output_tokens = excluded.output_tokens,
         duration_ms = coalesce(
           excluded.duration_ms,
           case when capability_calls.requested_at is not null
             then greatest(0, round(extract(epoch from (excluded.settled_at - capability_calls.requested_at)) * 1000))::int
           end)`,
      [
        row.idempotencyKey,
        scope.callId,
        scope.sessionId,
        scope.rootSessionId,
        scope.turnId,
        feature,
        row.settledAt,
        row.durationMs,
        row.outcome,
        row.errorCode,
        row.inputTokens,
        row.outputTokens,
        environment,
      ],
    );
  }
}
