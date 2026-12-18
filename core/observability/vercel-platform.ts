import { z } from "zod";
import { describeError } from "../shared/errors";
import type { DashboardLink, DeploymentActivity, Section } from "./types";
import type { TimeRangeKey } from "./time-range";

/**
 * Vercel platform data the app can read through documented APIs.
 *
 * Function, CDN, external-API, Blob, and queue metrics are queryable programmatically only
 * through `vercel metrics` (Observability Plus); the REST `/v2/observability/query`
 * endpoint is listed without a documented request shape. The app therefore does not call
 * them: it reads deployments through the documented REST API and links to the matching
 * Observability dashboard pages for the rest. Credentials stay on the server.
 */

const DeploymentSchema = z
  .object({
    uid: z.string(),
    state: z.string().optional(),
    readyState: z.string().optional(),
    target: z.string().nullable().optional(),
    created: z.number().optional(),
    createdAt: z.number().optional(),
    buildingAt: z.number().optional(),
    ready: z.number().optional(),
    url: z.string().optional(),
  })
  .loose();

const DeploymentsResponseSchema = z.object({ deployments: z.array(DeploymentSchema) }).loose();

const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { readonly expiresAt: number; readonly value: Section<DeploymentActivity> }>();

export async function fetchDeploymentActivity(options: {
  readonly token?: string;
  readonly projectId?: string;
  readonly teamId?: string;
  readonly since: Date;
  readonly fetchImpl?: typeof fetch;
  readonly now?: Date;
}): Promise<Section<DeploymentActivity>> {
  const provenance = "Vercel REST API · GET /v7/deployments";
  if (options.token === undefined || options.projectId === undefined) {
    return {
      status: "unconfigured",
      source: "vercel-api",
      provenance,
      message: "Set VERCEL_API_TOKEN and VERCEL_PROJECT_ID (and VERCEL_TEAM_ID for team projects) to show build activity.",
      data: null,
    };
  }

  const now = options.now ?? new Date();
  const cacheKey = `${options.projectId}:${options.since.getTime()}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined && cached.expiresAt > now.getTime()) return cached.value;

  const url = new URL("https://api.vercel.com/v7/deployments");
  url.searchParams.set("projectId", options.projectId);
  url.searchParams.set("since", String(options.since.getTime()));
  url.searchParams.set("limit", "100");
  if (options.teamId !== undefined) url.searchParams.set("teamId", options.teamId);

  let value: Section<DeploymentActivity>;
  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      headers: { authorization: `Bearer ${options.token}` },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!response.ok) {
      value = {
        status: "error",
        source: "vercel-api",
        provenance,
        message: `Vercel API returned HTTP ${response.status}. Check the token's scope and the project/team IDs.`,
        data: null,
      };
    } else {
      const activity = summarizeDeployments(DeploymentsResponseSchema.parse(await response.json()).deployments);
      value = {
        status: activity.total === 0 ? "empty" : "ready",
        source: "vercel-api",
        provenance,
        message: activity.total === 0 ? "No deployments in the selected range." : undefined,
        data: activity,
      };
    }
  } catch (error) {
    value = { status: "error", source: "vercel-api", provenance, message: describeError(error), data: null };
  }
  cache.set(cacheKey, { expiresAt: now.getTime() + CACHE_TTL_MS, value });
  return value;
}

export function summarizeDeployments(deployments: readonly z.infer<typeof DeploymentSchema>[]): DeploymentActivity {
  const stateOf = (deployment: z.infer<typeof DeploymentSchema>) =>
    (deployment.readyState ?? deployment.state ?? "UNKNOWN").toUpperCase();
  const buildSeconds = (deployment: z.infer<typeof DeploymentSchema>) =>
    deployment.ready !== undefined && deployment.buildingAt !== undefined && deployment.ready >= deployment.buildingAt
      ? (deployment.ready - deployment.buildingAt) / 1000
      : null;
  const timed = deployments
    .filter((deployment) => stateOf(deployment) === "READY")
    .map(buildSeconds)
    .filter((value): value is number => value !== null);

  return {
    total: deployments.length,
    ready: deployments.filter((deployment) => stateOf(deployment) === "READY").length,
    failed: deployments.filter((deployment) => stateOf(deployment) === "ERROR").length,
    building: deployments.filter((deployment) => ["BUILDING", "QUEUED", "INITIALIZING"].includes(stateOf(deployment)))
      .length,
    averageBuildSeconds: timed.length > 0 ? timed.reduce((sum, value) => sum + value, 0) / timed.length : null,
    recent: deployments.slice(0, 8).map((deployment) => ({
      id: deployment.uid,
      state: stateOf(deployment),
      target: deployment.target ?? null,
      createdAt: new Date(deployment.createdAt ?? deployment.created ?? 0).toISOString(),
      buildSeconds: buildSeconds(deployment),
      url: deployment.url === undefined ? null : `https://${deployment.url}`,
    })),
  };
}

/**
 * Deep links into the documented Observability URL scheme:
 * `https://vercel.com/{team}/{project}/observability/{tab}?environment=…&period=…`.
 */
export function vercelDashboardLinks(options: {
  readonly teamSlug?: string;
  readonly projectName?: string;
  readonly environment: string;
  readonly range: TimeRangeKey;
}): { readonly links: readonly DashboardLink[]; readonly generic: boolean } {
  const generic = options.teamSlug === undefined || options.projectName === undefined;
  const team = options.teamSlug ?? "~";
  const project = `https://vercel.com/${team}/${options.projectName ?? ""}`;
  const query =
    options.environment === "production" || options.environment === "preview"
      ? `?environment=${options.environment}&period=${options.range}`
      : `?period=${options.range}`;
  const tab = (name: string) => (generic ? "https://vercel.com/dashboard" : `${project}/observability/${name}${query}`);
  const teamPage = (path: string) => (options.teamSlug === undefined ? "https://vercel.com/dashboard" : `https://vercel.com/${team}/~/${path}`);

  return {
    generic,
    links: [
      {
        id: "functions",
        label: "Vercel Functions",
        description: "Invocations, duration, CPU time, memory, TTFB, and errors for every function, including the queue consumer.",
        href: tab("vercel-functions"),
        metrics: ["Invocations", "Duration", "Error rate", "TTFB", "CPU time", "Peak memory"],
      },
      {
        id: "agent-runs",
        label: "Agent Runs",
        description: "eve sessions, turns, tool calls, reasoning, timing, and token usage, as traces.",
        href: tab("agent-runs"),
        metrics: ["Sessions", "Turns", "Tool calls", "Tokens", "Traces"],
      },
      {
        id: "queues",
        label: "Queues",
        description: "Platform queue metrics for the document-processing topic and its consumer group.",
        href: tab("queues"),
        metrics: ["Messages/s", "Queued", "Received", "Deleted", "Redeliveries", "Max message age", "Retry depth"],
      },
      {
        id: "cdn",
        label: "CDN requests",
        description: "Edge requests, cache behavior, and data transfer for the web service.",
        href: tab("cdn-requests"),
        metrics: ["Requests", "Data transfer", "Cache hit rate"],
      },
      {
        id: "external-apis",
        label: "External APIs",
        description: "Outbound requests from functions, such as calls to AI Gateway, Blob, and Postgres.",
        href: tab("external-apis"),
        metrics: ["Requests", "Latency", "Transfer"],
      },
      {
        id: "workflows",
        label: "Workflows",
        description: "Vercel Workflow runs and steps that store and resume eve sessions.",
        href: tab("workflows"),
        metrics: ["Runs", "Steps", "Failures"],
      },
      {
        id: "ai-gateway",
        label: "AI Gateway",
        description: "Requests by model, time to first token, token volume, and spend.",
        href: teamPage("ai-gateway"),
        metrics: ["Requests by model", "P50 TTFT", "Tokens", "Spend"],
      },
      {
        id: "blob",
        label: "Blob",
        description: "Data transfer, downloads, cache activity, and API operations for Blob stores.",
        href: teamPage("observability/blob"),
        metrics: ["Data transfer", "Downloads", "Cache activity", "API operations"],
      },
    ],
  };
}

/** Test hook. */
export function clearDeploymentCache(): void {
  cache.clear();
}
