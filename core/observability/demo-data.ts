import type { QueueSettingsDto } from "../documents/dto";
import { bucketStarts, type TimeRange } from "./time-range";
import type {
  AgentOperations,
  DeploymentActivity,
  GatewaySpendReport,
  ModelUsage,
  PipelineOverview,
  RecentRun,
  Section,
  ToolExecution,
} from "./types";

/**
 * SYNTHETIC DEMO DATA.
 *
 * Deterministic: a fixed seed per time range means every refresh shows the same numbers,
 * and nothing is written to the database, so there is nothing to reset. Every section is
 * labeled `source: "demo"` and the UI shows a Demo Data banner. These values are
 * representative of an enterprise IT workload, not measurements of any real system.
 */

export const DEMO_SEED = 20_261_217;

const PROVENANCE = "Synthetic demo dataset (seeded, deterministic) — not real usage";

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFor(label: string): number {
  let hash = DEMO_SEED;
  for (const char of label) hash = Math.imul(hash ^ char.charCodeAt(0), 2654435761) >>> 0;
  return hash;
}

/** Business-hours load curve (UTC 13:00–22:00 peak, roughly US working hours). */
function loadFactor(at: Date): number {
  const hour = at.getUTCHours() + at.getUTCMinutes() / 60;
  const daily = 0.35 + 0.65 * Math.max(0, Math.sin(((hour - 11) / 14) * Math.PI));
  const weekday = at.getUTCDay();
  return weekday === 0 || weekday === 6 ? daily * 0.35 : daily;
}

function section<T>(data: T): Section<T> {
  return { status: "ready", source: "demo", provenance: PROVENANCE, data };
}

const MODELS = [
  { model: "openai/gpt-6-luna-fast", provider: "openai", feature: "it-support", share: 0.58, inPrice: 1.25, outPrice: 10, ms: 4100 },
  { model: "openai/gpt-5.4-mini", provider: "openai", feature: "it-support", share: 0.17, inPrice: 0.25, outPrice: 2, ms: 2300 },
  { model: "openai/gpt-5.4-mini", provider: "openai", feature: "document-summary", share: 0.25, inPrice: 0.25, outPrice: 2, ms: 3200 },
] as const;

export interface DemoDataset {
  readonly agents: Section<AgentOperations>;
  readonly models: Section<ModelUsage>;
  readonly tools: Section<ToolExecution>;
  readonly gateway: Section<GatewaySpendReport>;
  readonly pipeline: Section<PipelineOverview>;
  readonly deployments: Section<DeploymentActivity>;
}

export function generateDemoDataset(range: TimeRange, queue: QueueSettingsDto, now: Date = new Date()): DemoDataset {
  const random = mulberry32(seedFor(range.key));
  const starts = bucketStarts(range);
  const bucketHours = range.bucketMs / 3_600_000;

  // ~22 root turns per business hour at peak.
  const turnsPerBucket = starts.map((start) => Math.round(22 * bucketHours * loadFactor(start) * (0.8 + random() * 0.4)));
  const failedPerBucket = turnsPerBucket.map((turns) => Math.round(turns * (0.015 + random() * 0.03)));
  const totalTurns = turnsPerBucket.reduce((sum, value) => sum + value, 0);
  const totalFailed = failedPerBucket.reduce((sum, value) => sum + value, 0);
  const cancelled = Math.round(totalTurns * 0.01);
  const sessions = Math.max(1, Math.round(totalTurns / 2.6));

  const inputPerTurn = 7_400;
  const outputPerTurn = 640;
  const tokenSeries = starts.map((start, index) => {
    const turns = turnsPerBucket[index] ?? 0;
    return {
      t: start.toISOString(),
      values: {
        input: Math.round(turns * inputPerTurn * (0.85 + random() * 0.3)),
        output: Math.round(turns * outputPerTurn * (0.85 + random() * 0.3)),
      },
    };
  });
  const inputTokens = tokenSeries.reduce((sum, point) => sum + point.values.input, 0);
  const outputTokens = tokenSeries.reduce((sum, point) => sum + point.values.output, 0);
  const requests = Math.round(totalTurns * 2.7);

  const byModel = MODELS.map((entry) => {
    const modelRequests = Math.round(requests * entry.share);
    const modelInput = Math.round(inputTokens * entry.share);
    const modelOutput = Math.round(outputTokens * entry.share);
    return {
      ...entry,
      requests: modelRequests,
      inputTokens: modelInput,
      outputTokens: modelOutput,
      costUsd: (modelInput / 1e6) * entry.inPrice + (modelOutput / 1e6) * entry.outPrice,
    };
  });
  const mergedByModel = new Map<string, { requests: number; inputTokens: number; outputTokens: number; costUsd: number; ms: number; provider: string }>();
  for (const entry of byModel) {
    const current = mergedByModel.get(entry.model) ?? { requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, ms: entry.ms, provider: entry.provider };
    current.requests += entry.requests;
    current.inputTokens += entry.inputTokens;
    current.outputTokens += entry.outputTokens;
    current.costUsd += entry.costUsd;
    mergedByModel.set(entry.model, current);
  }
  const totalCost = byModel.reduce((sum, entry) => sum + entry.costUsd, 0);
  const byFeature = ["it-support", "document-summary"].map((feature) => {
    const entries = byModel.filter((entry) => entry.feature === feature);
    return {
      feature,
      requests: entries.reduce((sum, entry) => sum + entry.requests, 0),
      inputTokens: entries.reduce((sum, entry) => sum + entry.inputTokens, 0),
      outputTokens: entries.reduce((sum, entry) => sum + entry.outputTokens, 0),
      costUsd: entries.reduce((sum, entry) => sum + entry.costUsd, 0),
    };
  });

  const statusCalls = Math.round(totalTurns * 1.1);
  const triageLoads = Math.round(totalTurns * 0.34);
  const delegations = Math.round(totalTurns * 0.18);
  const capabilities = [
    { name: "get_system_status", kind: "tool", calls: statusCalls, failRate: 0.004, avg: 38, p95: 95 },
    { name: "incident-triage", kind: "skill", calls: triageLoads, failRate: 0, avg: 12, p95: 30 },
    { name: "database-specialist", kind: "agent", calls: delegations, failRate: 0.02, avg: 9_800, p95: 21_500 },
  ].map((entry) => {
    const failed = Math.round(entry.calls * entry.failRate);
    return {
      name: entry.name,
      kind: entry.kind,
      calls: entry.calls,
      succeeded: entry.calls - failed,
      failed,
      averageDurationMs: entry.avg,
      p95DurationMs: entry.p95,
    };
  });

  const recentRuns: RecentRun[] = Array.from({ length: 8 }, (_, index) => {
    const startedAt = new Date(now.getTime() - (index * 7 + 2 + Math.floor(random() * 5)) * 60_000);
    const turns = 1 + Math.floor(random() * 4);
    const failed = index === 3 ? 1 : 0;
    const delegated = random() > 0.55 ? 1 : 0;
    return {
      sessionId: `demo_session_${(index + 1).toString().padStart(2, "0")}`,
      agentName: index % 4 === 1 ? "document-summarizer" : "it-support",
      feature: index % 4 === 1 ? "document-summary" : "it-support",
      startedAt: startedAt.toISOString(),
      lastActivityAt: new Date(startedAt.getTime() + turns * 9_000).toISOString(),
      turns,
      failedTurns: failed,
      durationMs: Math.round(turns * (5_000 + random() * 9_000)),
      inputTokens: Math.round(turns * inputPerTurn * (0.7 + random() * 0.6)),
      outputTokens: Math.round(turns * outputPerTurn * (0.7 + random() * 0.6)),
      costUsd: Number((turns * (0.012 + random() * 0.02)).toFixed(4)),
      toolCalls: index % 4 === 1 ? 0 : turns + Math.floor(random() * 2),
      subagentCalls: index % 4 === 1 ? 0 : delegated,
      status: index === 0 ? "running" : failed > 0 ? "failed" : "completed",
    };
  });

  const submitted = Math.max(6, Math.round(totalTurns * 0.21));
  const failedDocuments = Math.max(1, Math.round(submitted * 0.025));
  const processing = 2;
  const pending = 3;
  const retrying = 1;
  const completedDocuments = submitted - failedDocuments - processing - pending - retrying;
  const throughputStarts = Array.from({ length: 13 }, (_, index) => new Date(now.getTime() - (12 - index) * 5 * 60_000));

  return {
    agents: section({
      totals: {
        turns: totalTurns,
        sessions,
        activeSessions: Math.max(1, Math.round(6 * loadFactor(now))),
        completed: totalTurns - totalFailed - cancelled,
        failed: totalFailed,
        cancelled,
        averageDurationMs: 8_400,
        p95DurationMs: 21_300,
        inputTokens,
        outputTokens,
        toolInvocations: statusCalls,
        skillLoads: triageLoads,
        subagentDelegations: delegations,
      },
      runsSeries: starts.map((start, index) => ({
        t: start.toISOString(),
        values: {
          completed: (turnsPerBucket[index] ?? 0) - (failedPerBucket[index] ?? 0),
          failed: failedPerBucket[index] ?? 0,
        },
      })),
      byAgent: [
        { agent: "it-support", turns: totalTurns, failed: totalFailed, averageDurationMs: 8_400 },
        { agent: "database-specialist", turns: delegations, failed: Math.round(delegations * 0.02), averageDurationMs: 9_800 },
        { agent: "document-summarizer", turns: submitted, failed: failedDocuments, averageDurationMs: 6_100 },
      ],
      recentRuns,
    }),
    models: section({
      totals: {
        requests,
        failedRequests: Math.round(requests * 0.006),
        inputTokens,
        outputTokens,
        cacheReadTokens: Math.round(inputTokens * 0.41),
        costUsd: totalCost,
        costedRequests: requests,
        averageDurationMs: 3_650,
      },
      byModel: [...mergedByModel.entries()].map(([model, entry]) => ({
        model,
        provider: entry.provider,
        requests: entry.requests,
        inputTokens: entry.inputTokens,
        outputTokens: entry.outputTokens,
        costUsd: entry.costUsd,
        averageDurationMs: entry.ms,
      })),
      byProvider: [{ provider: "openai", requests, costUsd: totalCost }],
      byFeature,
      tokenSeries,
    }),
    tools: section({
      totals: {
        calls: capabilities.reduce((sum, entry) => sum + entry.calls, 0),
        succeeded: capabilities.reduce((sum, entry) => sum + entry.succeeded, 0),
        failed: capabilities.reduce((sum, entry) => sum + entry.failed, 0),
        averageDurationMs: 1_240,
      },
      byCapability: capabilities,
      byKind: capabilities.map((entry) => ({ kind: entry.kind, calls: entry.calls })),
      recent: Array.from({ length: 10 }, (_, index) => {
        const capability = capabilities[index % 3 === 2 ? 2 : index % 3 === 1 ? 1 : 0] ?? capabilities[0]!;
        return {
          name: capability.name,
          kind: capability.kind,
          outcome: index === 6 ? "failed" : "completed",
          durationMs: Math.round((capability.averageDurationMs ?? 50) * (0.6 + random() * 0.8)),
          requestedAt: new Date(now.getTime() - index * 95_000).toISOString(),
          sessionId: `demo_session_${((index % 8) + 1).toString().padStart(2, "0")}`,
          agentName: capability.kind === "agent" ? "database-specialist" : "it-support",
        };
      }),
    }),
    gateway: section({
      startDate: range.start.toISOString().slice(0, 10),
      endDate: now.toISOString().slice(0, 10),
      filterTag: "project:it-support-agent",
      totals: {
        totalCostUsd: totalCost,
        marketCostUsd: totalCost * 1.04,
        inputTokens,
        outputTokens,
        requests,
      },
      byModel: [...mergedByModel.entries()]
        .map(([model, entry]) => ({ model, costUsd: entry.costUsd, requests: entry.requests }))
        .sort((a, b) => b.costUsd - a.costUsd),
      byTag: [
        ...byFeature.map((entry) => ({ tag: `feature:${entry.feature}`, costUsd: entry.costUsd, requests: entry.requests })),
        { tag: "agent:it-support", costUsd: (byModel[0]?.costUsd ?? 0), requests: byModel[0]?.requests ?? 0 },
        { tag: "agent:database-specialist", costUsd: byModel[1]?.costUsd ?? 0, requests: byModel[1]?.requests ?? 0 },
        { tag: "agent:document-summarizer", costUsd: byModel[2]?.costUsd ?? 0, requests: byModel[2]?.requests ?? 0 },
      ].sort((a, b) => b.costUsd - a.costUsd),
      cachedAt: now.toISOString(),
    }),
    pipeline: section({
      queue,
      metrics: {
        totals: { submitted, pending, processing, retrying, completed: completedDocuments, failed: failedDocuments },
        activeJobs: processing,
        backlog: pending + retrying,
        averageProcessingMs: 11_800,
        p95ProcessingMs: 24_600,
        averageQueueWaitMs: 1_350,
        averageEndToEndMs: 13_900,
        storageBytes: submitted * 2_460_000,
        redeliveries: Math.max(1, Math.round(submitted * 0.06)),
        retriesScheduled: Math.max(1, Math.round(submitted * 0.05)),
        duplicateDeliveriesSkipped: 2,
        completedLastHour: Math.round(18 * loadFactor(now)) + 2,
        completedLast24Hours: completedDocuments,
        inputTokens: Math.round(byModel[2]?.inputTokens ?? 0),
        outputTokens: Math.round(byModel[2]?.outputTokens ?? 0),
        costUsd: byModel[2]?.costUsd ?? null,
        throughput: throughputStarts.map((start) => ({
          bucketStart: start.toISOString(),
          completed: Math.round(1.6 * loadFactor(start) * (0.5 + random())),
        })),
        bucketMinutes: 5,
        oldestPendingAt: new Date(now.getTime() - 95_000).toISOString(),
      },
    }),
    deployments: section({
      total: 14,
      ready: 13,
      failed: 1,
      building: 0,
      averageBuildSeconds: 74,
      recent: Array.from({ length: 6 }, (_, index) => ({
        id: `dpl_demo${(index + 1).toString().padStart(3, "0")}`,
        state: index === 2 ? "ERROR" : "READY",
        target: index === 0 || index === 4 ? "production" : "preview",
        createdAt: new Date(now.getTime() - (index * 5 + 1) * 3_600_000).toISOString(),
        buildSeconds: index === 2 ? null : Math.round(60 + random() * 30),
        url: null,
      })),
    }),
  };
}
