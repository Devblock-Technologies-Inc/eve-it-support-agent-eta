import { readEnv } from "../config/env";
import { DEFAULT_WORKSPACE_ID } from "../auth/principal";
import { getDatabase, isDatabaseConfigured } from "../db/client";
import { toPipelineMetricsDto, type QueueSettingsDto } from "../documents/dto";
import { PostgresDocumentRepository } from "../documents/postgres-repository";
import { DOCUMENT_PROCESSING_TOPIC, getDocumentQueueSettings } from "../queue/config";
import { describeError } from "../shared/errors";
import { fetchGatewaySpendReport } from "./ai-gateway";
import { generateDemoDataset } from "./demo-data";
import { queryAgentOperations, queryModelUsage, queryRunDetail, queryToolExecution } from "./telemetry-queries";
import { resolveTimeRange, type TimeRangeKey } from "./time-range";
import type { DataMode, ObservabilitySnapshot, RunDetail, Section } from "./types";
import { fetchDeploymentActivity, vercelDashboardLinks } from "./vercel-platform";

const TELEMETRY_PROVENANCE = "eve lifecycle instrumentation → Postgres (application-level)";
const PIPELINE_PROVENANCE = "Document processing records → Postgres (application-level)";

export function queueSettingsDto(): QueueSettingsDto {
  const env = readEnv();
  const settings = getDocumentQueueSettings();
  return {
    topic: DOCUMENT_PROCESSING_TOPIC,
    transport: env.queue.driver,
    maxConcurrency: settings.maxConcurrency,
    maxDeliveries: settings.maxDeliveries,
    retryAfterSeconds: settings.retryAfterSeconds,
    visibilityTimeoutSeconds: settings.visibilityTimeoutSeconds,
  };
}

export async function getObservabilitySnapshot(options: {
  readonly mode: DataMode;
  readonly range: TimeRangeKey;
  readonly now?: Date;
}): Promise<ObservabilitySnapshot> {
  const env = readEnv();
  const now = options.now ?? new Date();
  const range = resolveTimeRange(options.range, now);
  const queue = queueSettingsDto();
  const { links, generic } = vercelDashboardLinks({
    teamSlug: env.vercelApi.teamSlug,
    projectName: env.vercelApi.projectName,
    environment: env.runtime.environment,
    range: options.range,
  });
  const base = {
    mode: options.mode,
    range: range.key,
    rangeLabel: range.label,
    bucketLabel: range.bucketLabel,
    generatedAt: now.toISOString(),
  };

  if (options.mode === "demo") {
    const demo = generateDemoDataset(range, queue, now);
    return {
      ...base,
      agents: demo.agents,
      models: demo.models,
      tools: demo.tools,
      gateway: demo.gateway,
      pipeline: demo.pipeline,
      infrastructure: { deployments: demo.deployments, links, linksAreGeneric: generic },
    };
  }

  const [agents, models, tools, pipeline, gateway, deployments] = await Promise.all([
    telemetrySection(async (db) => {
      const data = await queryAgentOperations(db, range);
      return { data, empty: data.totals.turns === 0 };
    }),
    telemetrySection(async (db) => {
      const data = await queryModelUsage(db, range);
      return { data, empty: data.totals.requests === 0 };
    }),
    telemetrySection(async (db) => {
      const data = await queryToolExecution(db, range);
      return { data, empty: data.totals.calls === 0 };
    }),
    pipelineSection(queue, now),
    fetchGatewaySpendReport({
      start: range.start,
      end: now,
      credentials: { apiKey: env.aiGateway.apiKey, useOidc: env.runtime.isVercel },
      now,
    }),
    fetchDeploymentActivity({
      token: env.vercelApi.token,
      projectId: env.vercelApi.projectId,
      teamId: env.vercelApi.teamId,
      since: range.start,
      now,
    }),
  ]);

  return {
    ...base,
    agents,
    models,
    tools,
    gateway,
    pipeline,
    infrastructure: { deployments, links, linksAreGeneric: generic },
  };
}

async function telemetrySection<T>(
  query: (db: Awaited<ReturnType<typeof getDatabase>>) => Promise<{ data: T; empty: boolean }>,
): Promise<Section<T>> {
  if (!isDatabaseConfigured()) {
    return {
      status: "unconfigured",
      source: "application",
      provenance: TELEMETRY_PROVENANCE,
      message: "Connect Postgres (DATABASE_URL) to record agent telemetry. Switch to Demo data to preview this view.",
      data: null,
    };
  }
  try {
    const { data, empty } = await query(await getDatabase());
    return {
      status: empty ? "empty" : "ready",
      source: "application",
      provenance: TELEMETRY_PROVENANCE,
      message: empty ? "No agent activity in this time range yet. Ask the IT Support agent something to generate telemetry." : undefined,
      data,
    };
  } catch (error) {
    return { status: "error", source: "application", provenance: TELEMETRY_PROVENANCE, message: describeError(error), data: null };
  }
}

async function pipelineSection(queue: QueueSettingsDto, now: Date): Promise<ObservabilitySnapshot["pipeline"]> {
  if (!isDatabaseConfigured()) {
    return {
      status: "unconfigured",
      source: "application",
      provenance: PIPELINE_PROVENANCE,
      message: "Connect Postgres (DATABASE_URL) to persist document processing records.",
      data: null,
    };
  }
  try {
    const repository = new PostgresDocumentRepository(await getDatabase());
    const metrics = toPipelineMetricsDto(await repository.pipelineMetrics(DEFAULT_WORKSPACE_ID, now));
    return {
      status: metrics.totals.submitted === 0 ? "empty" : "ready",
      source: "application",
      provenance: PIPELINE_PROVENANCE,
      message: metrics.totals.submitted === 0 ? "No documents submitted yet." : undefined,
      data: { metrics, queue },
    };
  } catch (error) {
    return { status: "error", source: "application", provenance: PIPELINE_PROVENANCE, message: describeError(error), data: null };
  }
}

export async function getRunDetail(sessionId: string): Promise<RunDetail | null> {
  if (!isDatabaseConfigured()) return null;
  return queryRunDetail(await getDatabase(), sessionId);
}
