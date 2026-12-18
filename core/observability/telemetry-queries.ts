import type { Queryable } from "../db/client";
import { fillSeries, type TimeRange } from "./time-range";
import type { AgentOperations, ModelUsage, RecentRun, RunDetail, ToolExecution } from "./types";

/**
 * Aggregations over the telemetry tables the eve instrumentation writes. All figures are
 * application-level: captured by this deployment's agents, not read from Vercel.
 */

const FAILED_CALL_OUTCOMES = ["failed", "rejected", "interrupted", "abandoned"];

const num = (value: unknown): number => (value === null || value === undefined ? 0 : Number(value));
const nullableNum = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);

export async function queryAgentOperations(db: Queryable, range: TimeRange): Promise<AgentOperations> {
  const window = [range.start, range.end];
  // A run is a root-agent turn. eve reports a turn as `cancelled` when its session fails
  // (for example MODEL_CALL_FAILED), and a session can fail before any turn starts; both
  // count as failed runs so the dashboard never understates failures.
  const [totals] = await db.query<Record<string, string | null>>(
    `with root_turns as (
       select t.session_id, t.outcome, t.duration_ms, s.outcome as session_outcome
         from agent_turns t left join agent_sessions s on s.session_id = t.session_id
        where not t.is_subagent and t.started_at between $1 and $2
     ),
     turnless_failures as (
       select s.session_id from agent_sessions s
        where s.parent_session_id is null and s.outcome = 'failed' and s.started_at between $1 and $2
          and not exists (select 1 from agent_turns t where t.session_id = s.session_id)
     )
     select
       (select count(*) from root_turns) + (select count(*) from turnless_failures) as turns,
       (select count(*) from (select session_id from root_turns union select session_id from turnless_failures) ids) as sessions,
       (select count(*) from root_turns where outcome = 'completed') as completed,
       (select count(*) from root_turns where outcome = 'failed' or (outcome = 'cancelled' and session_outcome = 'failed'))
         + (select count(*) from turnless_failures) as failed,
       (select count(*) from root_turns where outcome = 'cancelled' and session_outcome is distinct from 'failed') as cancelled,
       (select avg(duration_ms) from root_turns) as avg_ms,
       (select percentile_cont(0.95) within group (order by duration_ms) from root_turns where duration_ms is not null) as p95_ms`,
    window,
  );
  const [active] = await db.query<{ active: string }>(
    `select count(distinct t.session_id) as active
       from agent_turns t join agent_sessions s on s.session_id = t.session_id
      where not t.is_subagent and s.ended_at is null
        and coalesce(t.settled_at, t.started_at) >= now() - interval '15 minutes'`,
  );
  const [tokens] = await db.query<{ input: string | null; output: string | null }>(
    `select sum(input_tokens) as input, sum(output_tokens) as output
       from model_calls where coalesce(settled_at, started_at) between $1 and $2`,
    window,
  );
  const [calls] = await db.query<{ tools: string; skills: string; agents: string }>(
    `select count(*) filter (where kind = 'tool') as tools,
            count(*) filter (where kind = 'skill') as skills,
            count(*) filter (where kind = 'agent') as agents
       from capability_calls where requested_at between $1 and $2`,
    window,
  );
  const series = await db.query<{ bucket: Date; completed: string; failed: string }>(
    `select date_bin(make_interval(secs => $3), started_at, $1::timestamptz) as bucket,
            count(*) filter (where outcome = 'completed') as completed,
            count(*) filter (where outcome = 'failed') as failed
       from (
         select t.started_at,
                case when t.outcome = 'cancelled' and s.outcome = 'failed' then 'failed' else t.outcome end as outcome
           from agent_turns t left join agent_sessions s on s.session_id = t.session_id
          where not t.is_subagent and t.started_at between $1 and $2
         union all
         select s.started_at, 'failed' from agent_sessions s
          where s.parent_session_id is null and s.outcome = 'failed' and s.started_at between $1 and $2
            and not exists (select 1 from agent_turns t where t.session_id = s.session_id)
       ) runs
      group by 1`,
    [range.start, range.end, range.bucketMs / 1000],
  );
  const byAgent = await db.query<{ agent: string; turns: string; failed: string; avg_ms: string | null }>(
    `select agent_name as agent, count(*) as turns,
            count(*) filter (where outcome = 'failed') as failed,
            avg(duration_ms) as avg_ms
       from agent_turns where started_at between $1 and $2
      group by agent_name order by count(*) desc`,
    window,
  );

  return {
    totals: {
      turns: num(totals?.turns),
      sessions: num(totals?.sessions),
      activeSessions: num(active?.active),
      completed: num(totals?.completed),
      failed: num(totals?.failed),
      cancelled: num(totals?.cancelled),
      averageDurationMs: nullableNum(totals?.avg_ms),
      p95DurationMs: nullableNum(totals?.p95_ms),
      inputTokens: num(tokens?.input),
      outputTokens: num(tokens?.output),
      toolInvocations: num(calls?.tools),
      skillLoads: num(calls?.skills),
      subagentDelegations: num(calls?.agents),
    },
    runsSeries: fillSeries(
      range,
      ["completed", "failed"] as const,
      series.map((row) => ({ bucket: row.bucket, values: { completed: num(row.completed), failed: num(row.failed) } })),
    ),
    byAgent: byAgent.map((row) => ({
      agent: row.agent,
      turns: num(row.turns),
      failed: num(row.failed),
      averageDurationMs: nullableNum(row.avg_ms),
    })),
    recentRuns: await queryRecentRuns(db, range),
  };
}

async function queryRecentRuns(db: Queryable, range: TimeRange): Promise<RecentRun[]> {
  const sessions = await db.query<{
    session_id: string;
    agent_name: string;
    feature: string;
    started_at: Date;
    last_activity: Date;
    turns: string;
    failed_turns: string;
    running: boolean;
    duration_ms: string | null;
    session_outcome: string | null;
  }>(
    `select s.session_id, s.agent_name, s.feature, s.started_at,
            greatest(s.started_at, coalesce(s.ended_at, s.started_at), max(coalesce(t.settled_at, t.started_at))) as last_activity,
            count(t.turn_id) as turns,
            count(*) filter (where t.outcome = 'failed') as failed_turns,
            coalesce(bool_or(t.settled_at is null), false) and s.ended_at is null as running,
            sum(t.duration_ms) as duration_ms,
            s.outcome as session_outcome
       from agent_sessions s
       left join agent_turns t on t.session_id = s.session_id
      where s.parent_session_id is null
        and (t.started_at between $1 and $2 or (t.turn_id is null and s.started_at between $1 and $2))
      group by s.session_id, s.agent_name, s.feature, s.started_at, s.ended_at, s.outcome
      order by last_activity desc
      limit 15`,
    [range.start, range.end],
  );
  if (sessions.length === 0) return [];
  const ids = sessions.map((session) => session.session_id);
  const usage = await db.query<{ root: string; input: string | null; output: string | null; cost: string | null; costed: string }>(
    `select root_session_id as root, sum(input_tokens) as input, sum(output_tokens) as output,
            sum(cost_usd) as cost, count(cost_usd) as costed
       from model_calls where root_session_id = any($1) group by root_session_id`,
    [ids],
  );
  const calls = await db.query<{ root: string; tools: string; agents: string }>(
    `select root_session_id as root,
            count(*) filter (where kind = 'tool') as tools,
            count(*) filter (where kind = 'agent') as agents
       from capability_calls where root_session_id = any($1) group by root_session_id`,
    [ids],
  );
  const usageByRoot = new Map(usage.map((row) => [row.root, row]));
  const callsByRoot = new Map(calls.map((row) => [row.root, row]));

  return sessions.map((session) => {
    const sessionUsage = usageByRoot.get(session.session_id);
    const sessionCalls = callsByRoot.get(session.session_id);
    const failedTurns = num(session.failed_turns);
    return {
      sessionId: session.session_id,
      agentName: session.agent_name,
      feature: session.feature,
      startedAt: session.started_at.toISOString(),
      lastActivityAt: session.last_activity.toISOString(),
      turns: num(session.turns),
      failedTurns,
      durationMs: nullableNum(session.duration_ms),
      inputTokens: num(sessionUsage?.input),
      outputTokens: num(sessionUsage?.output),
      costUsd: num(sessionUsage?.costed) > 0 ? num(sessionUsage?.cost) : null,
      toolCalls: num(sessionCalls?.tools),
      subagentCalls: num(sessionCalls?.agents),
      status: session.running
        ? "running"
        : failedTurns > 0 || session.session_outcome === "failed"
          ? "failed"
          : "completed",
    };
  });
}

export async function queryModelUsage(db: Queryable, range: TimeRange): Promise<ModelUsage> {
  const window = [range.start, range.end];
  const providerExpression = `coalesce(gateway_provider, nullif(split_part(coalesce(model_id, ''), '/', 1), coalesce(model_id, '')), provider, 'unknown')`;
  const byModel = await db.query<Record<string, string | null>>(
    `select coalesce(model_id, response_model_id, 'unknown') as model,
            ${providerExpression} as provider,
            count(*) as requests,
            count(*) filter (where outcome = 'failed') as failed,
            sum(input_tokens) as input, sum(output_tokens) as output,
            sum(cache_read_tokens) as cache_read,
            sum(cost_usd) as cost, count(cost_usd) as costed,
            avg(duration_ms) as avg_ms
       from model_calls where coalesce(settled_at, started_at) between $1 and $2
      group by 1, 2 order by count(*) desc`,
    window,
  );
  const byFeature = await db.query<Record<string, string | null>>(
    `select feature, count(*) as requests, sum(input_tokens) as input, sum(output_tokens) as output,
            sum(cost_usd) as cost, count(cost_usd) as costed
       from model_calls where coalesce(settled_at, started_at) between $1 and $2
      group by feature order by count(*) desc`,
    window,
  );
  const series = await db.query<{ bucket: Date; input: string | null; output: string | null }>(
    `select date_bin(make_interval(secs => $3), coalesce(settled_at, started_at), $1::timestamptz) as bucket,
            sum(input_tokens) as input, sum(output_tokens) as output
       from model_calls where coalesce(settled_at, started_at) between $1 and $2
      group by 1`,
    [range.start, range.end, range.bucketMs / 1000],
  );

  const models = byModel.map((row) => ({
    model: row.model ?? "unknown",
    provider: row.provider ?? "unknown",
    requests: num(row.requests),
    failed: num(row.failed),
    inputTokens: num(row.input),
    outputTokens: num(row.output),
    cacheReadTokens: num(row.cache_read),
    costUsd: num(row.costed) > 0 ? num(row.cost) : null,
    costed: num(row.costed),
    averageDurationMs: nullableNum(row.avg_ms),
  }));

  const providers = new Map<string, { requests: number; cost: number; costed: number }>();
  for (const model of models) {
    const entry = providers.get(model.provider) ?? { requests: 0, cost: 0, costed: 0 };
    entry.requests += model.requests;
    entry.cost += model.costUsd ?? 0;
    entry.costed += model.costed;
    providers.set(model.provider, entry);
  }

  const totalRequests = models.reduce((sum, model) => sum + model.requests, 0);
  const totalCosted = models.reduce((sum, model) => sum + model.costed, 0);
  const weightedDuration = models.reduce(
    (acc, model) =>
      model.averageDurationMs === null
        ? acc
        : { sum: acc.sum + model.averageDurationMs * model.requests, count: acc.count + model.requests },
    { sum: 0, count: 0 },
  );

  return {
    totals: {
      requests: totalRequests,
      failedRequests: models.reduce((sum, model) => sum + model.failed, 0),
      inputTokens: models.reduce((sum, model) => sum + model.inputTokens, 0),
      outputTokens: models.reduce((sum, model) => sum + model.outputTokens, 0),
      cacheReadTokens: models.reduce((sum, model) => sum + model.cacheReadTokens, 0),
      costUsd: totalCosted > 0 ? models.reduce((sum, model) => sum + (model.costUsd ?? 0), 0) : null,
      costedRequests: totalCosted,
      averageDurationMs: weightedDuration.count > 0 ? weightedDuration.sum / weightedDuration.count : null,
    },
    byModel: models.map(({ model, provider, requests, inputTokens, outputTokens, costUsd, averageDurationMs }) => ({
      model,
      provider,
      requests,
      inputTokens,
      outputTokens,
      costUsd,
      averageDurationMs,
    })),
    byProvider: [...providers.entries()]
      .map(([provider, entry]) => ({
        provider,
        requests: entry.requests,
        costUsd: entry.costed > 0 ? entry.cost : null,
      }))
      .sort((a, b) => b.requests - a.requests),
    byFeature: byFeature.map((row) => ({
      feature: row.feature ?? "unknown",
      requests: num(row.requests),
      inputTokens: num(row.input),
      outputTokens: num(row.output),
      costUsd: num(row.costed) > 0 ? num(row.cost) : null,
    })),
    tokenSeries: fillSeries(
      range,
      ["input", "output"] as const,
      series.map((row) => ({ bucket: row.bucket, values: { input: num(row.input), output: num(row.output) } })),
    ),
  };
}

export async function queryToolExecution(db: Queryable, range: TimeRange): Promise<ToolExecution> {
  const window = [range.start, range.end];
  const byCapability = await db.query<Record<string, string | null>>(
    `select name, kind, count(*) as calls,
            count(*) filter (where outcome = 'completed') as succeeded,
            count(*) filter (where outcome = any($3)) as failed,
            avg(duration_ms) as avg_ms,
            percentile_cont(0.95) within group (order by duration_ms)
              filter (where duration_ms is not null) as p95_ms
       from capability_calls
      where requested_at between $1 and $2 and kind <> 'unknown'
      group by name, kind order by count(*) desc limit 25`,
    [...window, FAILED_CALL_OUTCOMES],
  );
  const recent = await db.query<{
    name: string;
    kind: string;
    outcome: string | null;
    duration_ms: number | null;
    requested_at: Date;
    session_id: string;
    agent_name: string | null;
  }>(
    `select c.name, c.kind, c.outcome, c.duration_ms, c.requested_at, c.session_id, s.agent_name
       from capability_calls c left join agent_sessions s on s.session_id = c.session_id
      where c.requested_at between $1 and $2 and c.kind <> 'unknown'
      order by c.requested_at desc limit 20`,
    window,
  );

  const rows = byCapability.map((row) => ({
    name: row.name ?? "unknown",
    kind: row.kind ?? "tool",
    calls: num(row.calls),
    succeeded: num(row.succeeded),
    failed: num(row.failed),
    averageDurationMs: nullableNum(row.avg_ms),
    p95DurationMs: nullableNum(row.p95_ms),
  }));
  const kinds = new Map<string, number>();
  for (const row of rows) kinds.set(row.kind, (kinds.get(row.kind) ?? 0) + row.calls);
  const timed = rows.filter((row) => row.averageDurationMs !== null);
  const timedCalls = timed.reduce((sum, row) => sum + row.calls, 0);

  return {
    totals: {
      calls: rows.reduce((sum, row) => sum + row.calls, 0),
      succeeded: rows.reduce((sum, row) => sum + row.succeeded, 0),
      failed: rows.reduce((sum, row) => sum + row.failed, 0),
      averageDurationMs:
        timedCalls > 0
          ? timed.reduce((sum, row) => sum + (row.averageDurationMs ?? 0) * row.calls, 0) / timedCalls
          : null,
    },
    byCapability: rows,
    byKind: [...kinds.entries()].map(([kind, calls]) => ({ kind, calls })).sort((a, b) => b.calls - a.calls),
    recent: recent.map((row) => ({
      name: row.name,
      kind: row.kind,
      outcome: row.outcome ?? "running",
      durationMs: row.duration_ms,
      requestedAt: row.requested_at.toISOString(),
      sessionId: row.session_id,
      agentName: row.agent_name ?? "unknown",
    })),
  };
}

/** Everything recorded for one root session and its delegated child sessions. */
export async function queryRunDetail(db: Queryable, sessionId: string): Promise<RunDetail | null> {
  const [root] = await db.query<{
    session_id: string;
    root_session_id: string;
    agent_name: string;
    feature: string;
    started_at: Date;
    ended_at: Date | null;
    outcome: string | null;
  }>(
    `select session_id, root_session_id, agent_name, feature, started_at, ended_at, outcome
       from agent_sessions where session_id = $1`,
    [sessionId],
  );
  if (root === undefined) return null;
  const rootId = root.root_session_id;
  const [sessions, turns, modelCalls, capabilityCalls] = await Promise.all([
    db.query<{ session_id: string; agent_name: string; parent_session_id: string | null }>(
      `select session_id, agent_name, parent_session_id from agent_sessions
        where root_session_id = $1 order by started_at limit 50`,
      [rootId],
    ),
    db.query<{
      session_id: string;
      turn_id: string;
      agent_name: string;
      started_at: Date;
      duration_ms: number | null;
      outcome: string | null;
      error_code: string | null;
    }>(
      `select session_id, turn_id, agent_name, started_at, duration_ms, outcome, error_code
         from agent_turns where root_session_id = $1 order by started_at limit 200`,
      [rootId],
    ),
    db.query<{
      session_id: string;
      model_id: string | null;
      started_at: Date | null;
      duration_ms: number | null;
      input_tokens: number | null;
      output_tokens: number | null;
      cost_usd: string | null;
      outcome: string | null;
    }>(
      `select session_id, model_id, started_at, duration_ms, input_tokens, output_tokens, cost_usd, outcome
         from model_calls where root_session_id = $1 order by started_at nulls last limit 200`,
      [rootId],
    ),
    db.query<{
      session_id: string;
      kind: string;
      name: string;
      requested_at: Date | null;
      duration_ms: number | null;
      outcome: string | null;
      error_code: string | null;
    }>(
      `select session_id, kind, name, requested_at, duration_ms, outcome, error_code
         from capability_calls where root_session_id = $1 and kind <> 'unknown'
        order by requested_at nulls last limit 200`,
      [rootId],
    ),
  ]);

  return {
    sessionId: root.session_id,
    agentName: root.agent_name,
    feature: root.feature,
    startedAt: root.started_at.toISOString(),
    endedAt: root.ended_at?.toISOString() ?? null,
    outcome: root.outcome,
    sessions: sessions.map((row) => ({
      sessionId: row.session_id,
      agentName: row.agent_name,
      parentSessionId: row.parent_session_id,
    })),
    turns: turns.map((row) => ({
      sessionId: row.session_id,
      turnId: row.turn_id,
      agentName: row.agent_name,
      startedAt: row.started_at.toISOString(),
      durationMs: row.duration_ms,
      outcome: row.outcome,
      errorCode: row.error_code,
    })),
    modelCalls: modelCalls.map((row) => ({
      sessionId: row.session_id,
      modelId: row.model_id,
      startedAt: row.started_at?.toISOString() ?? null,
      durationMs: row.duration_ms,
      inputTokens: row.input_tokens,
      outputTokens: row.output_tokens,
      costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
      outcome: row.outcome,
    })),
    capabilityCalls: capabilityCalls.map((row) => ({
      sessionId: row.session_id,
      kind: row.kind,
      name: row.name,
      requestedAt: row.requested_at?.toISOString() ?? null,
      durationMs: row.duration_ms,
      outcome: row.outcome,
      errorCode: row.error_code,
    })),
  };
}
