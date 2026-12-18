import type { PipelineMetricsDto, QueueSettingsDto } from "../documents/dto";
import type { TimeRangeKey } from "./time-range";

/**
 * Where a metric comes from. Rendered next to every number so nobody mistakes an
 * estimate or demo value for platform telemetry.
 */
export type MetricSource =
  /** Captured by this application (eve instrumentation, pipeline records) in Postgres. */
  | "application"
  /** Reported by Vercel AI Gateway (Custom Reporting API). */
  | "ai-gateway"
  /** Read from the Vercel REST API. */
  | "vercel-api"
  /** Synthetic, seeded demo data. Never real usage. */
  | "demo";

export type DataMode = "live" | "demo";

export type SectionStatus = "ready" | "empty" | "unconfigured" | "unavailable" | "error";

export interface Section<T> {
  readonly status: SectionStatus;
  readonly source: MetricSource;
  /** Human-readable provenance, e.g. "eve lifecycle instrumentation → Postgres". */
  readonly provenance: string;
  readonly message?: string;
  readonly data: T | null;
}

export interface SeriesPoint<K extends string> {
  readonly t: string;
  readonly values: Readonly<Record<K, number>>;
}

export interface AgentOperations {
  readonly totals: {
    readonly turns: number;
    readonly sessions: number;
    readonly activeSessions: number;
    readonly completed: number;
    readonly failed: number;
    readonly cancelled: number;
    readonly averageDurationMs: number | null;
    readonly p95DurationMs: number | null;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly toolInvocations: number;
    readonly skillLoads: number;
    readonly subagentDelegations: number;
  };
  readonly runsSeries: readonly SeriesPoint<"completed" | "failed">[];
  readonly byAgent: readonly {
    readonly agent: string;
    readonly turns: number;
    readonly failed: number;
    readonly averageDurationMs: number | null;
  }[];
  readonly recentRuns: readonly RecentRun[];
}

export interface RecentRun {
  readonly sessionId: string;
  readonly agentName: string;
  readonly feature: string;
  readonly startedAt: string;
  readonly lastActivityAt: string;
  readonly turns: number;
  readonly failedTurns: number;
  readonly durationMs: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  readonly toolCalls: number;
  readonly subagentCalls: number;
  readonly status: "completed" | "failed" | "running";
}

export interface ModelUsage {
  readonly totals: {
    readonly requests: number;
    readonly failedRequests: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly costUsd: number | null;
    readonly costedRequests: number;
    readonly averageDurationMs: number | null;
  };
  readonly byModel: readonly {
    readonly model: string;
    readonly provider: string;
    readonly requests: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costUsd: number | null;
    readonly averageDurationMs: number | null;
  }[];
  readonly byProvider: readonly { readonly provider: string; readonly requests: number; readonly costUsd: number | null }[];
  readonly byFeature: readonly {
    readonly feature: string;
    readonly requests: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costUsd: number | null;
  }[];
  readonly tokenSeries: readonly SeriesPoint<"input" | "output">[];
}

export interface ToolExecution {
  readonly totals: {
    readonly calls: number;
    readonly succeeded: number;
    readonly failed: number;
    readonly averageDurationMs: number | null;
  };
  readonly byCapability: readonly {
    readonly name: string;
    readonly kind: string;
    readonly calls: number;
    readonly succeeded: number;
    readonly failed: number;
    readonly averageDurationMs: number | null;
    readonly p95DurationMs: number | null;
  }[];
  readonly byKind: readonly { readonly kind: string; readonly calls: number }[];
  readonly recent: readonly {
    readonly name: string;
    readonly kind: string;
    readonly outcome: string;
    readonly durationMs: number | null;
    readonly requestedAt: string;
    readonly sessionId: string;
    readonly agentName: string;
  }[];
}

export interface GatewaySpendReport {
  readonly startDate: string;
  readonly endDate: string;
  readonly filterTag: string;
  readonly totals: {
    readonly totalCostUsd: number;
    readonly marketCostUsd: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly requests: number;
  };
  readonly byModel: readonly { readonly model: string; readonly costUsd: number; readonly requests: number }[];
  readonly byTag: readonly { readonly tag: string; readonly costUsd: number; readonly requests: number }[];
  readonly cachedAt: string;
}

export interface DeploymentActivity {
  readonly total: number;
  readonly ready: number;
  readonly failed: number;
  readonly building: number;
  readonly averageBuildSeconds: number | null;
  readonly recent: readonly {
    readonly id: string;
    readonly state: string;
    readonly target: string | null;
    readonly createdAt: string;
    readonly buildSeconds: number | null;
    readonly url: string | null;
  }[];
}

export interface DashboardLink {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly href: string;
  /** Metrics available on that dashboard page that this app cannot read through a documented API. */
  readonly metrics: readonly string[];
}

export interface InfrastructureOverview {
  readonly deployments: Section<DeploymentActivity>;
  readonly links: readonly DashboardLink[];
  readonly linksAreGeneric: boolean;
}

export interface PipelineOverview {
  readonly metrics: PipelineMetricsDto;
  readonly queue: QueueSettingsDto;
}

export interface RunDetail {
  readonly sessionId: string;
  readonly agentName: string;
  readonly feature: string;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly outcome: string | null;
  readonly sessions: readonly { readonly sessionId: string; readonly agentName: string; readonly parentSessionId: string | null }[];
  readonly turns: readonly {
    readonly sessionId: string;
    readonly turnId: string;
    readonly agentName: string;
    readonly startedAt: string;
    readonly durationMs: number | null;
    readonly outcome: string | null;
    readonly errorCode: string | null;
  }[];
  readonly modelCalls: readonly {
    readonly sessionId: string;
    readonly modelId: string | null;
    readonly startedAt: string | null;
    readonly durationMs: number | null;
    readonly inputTokens: number | null;
    readonly outputTokens: number | null;
    readonly costUsd: number | null;
    readonly outcome: string | null;
  }[];
  readonly capabilityCalls: readonly {
    readonly sessionId: string;
    readonly kind: string;
    readonly name: string;
    readonly requestedAt: string | null;
    readonly durationMs: number | null;
    readonly outcome: string | null;
    readonly errorCode: string | null;
  }[];
}

export interface ObservabilitySnapshot {
  readonly mode: DataMode;
  readonly range: TimeRangeKey;
  readonly rangeLabel: string;
  readonly bucketLabel: string;
  readonly generatedAt: string;
  readonly agents: Section<AgentOperations>;
  readonly models: Section<ModelUsage>;
  readonly tools: Section<ToolExecution>;
  readonly gateway: Section<GatewaySpendReport>;
  readonly pipeline: Section<PipelineOverview>;
  readonly infrastructure: InfrastructureOverview;
}
