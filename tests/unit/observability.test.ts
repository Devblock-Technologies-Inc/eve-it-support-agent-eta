import { describe, expect, it, vi } from "vitest";
import { clearGatewayReportCache, fetchGatewaySpendReport } from "../../core/observability/ai-gateway";
import { generateDemoDataset } from "../../core/observability/demo-data";
import { bucketStarts, fillSeries, parseTimeRangeKey, resolveTimeRange } from "../../core/observability/time-range";
import {
  clearDeploymentCache,
  fetchDeploymentActivity,
  summarizeDeployments,
  vercelDashboardLinks,
} from "../../core/observability/vercel-platform";

const NOW = new Date("2026-12-17T15:42:10Z");
const queue = {
  topic: "document-processing",
  transport: "vercel-queues" as const,
  maxConcurrency: 4,
  maxDeliveries: 6,
  retryAfterSeconds: 30,
  visibilityTimeoutSeconds: 300,
};

describe("time ranges", () => {
  it("aligns buckets so a refresh keeps the same bucket boundaries", () => {
    const range = resolveTimeRange("24h", NOW);
    expect(range.start.toISOString()).toBe("2026-12-16T16:00:00.000Z");
    expect(bucketStarts(range)).toHaveLength(24);
    expect(bucketStarts(resolveTimeRange("1h", NOW))).toHaveLength(12);
  });

  it("falls back to 24h for unknown keys", () => {
    expect(parseTimeRangeKey("15m")).toBe("24h");
    expect(parseTimeRangeKey("7d")).toBe("7d");
  });

  it("fills sparse rows with zeros and ignores rows outside the range", () => {
    const range = resolveTimeRange("1h", NOW);
    const series = fillSeries(range, ["completed"] as const, [
      { bucket: new Date(range.start.getTime() + 5 * 60_000), values: { completed: 3 } },
      { bucket: new Date(range.start.getTime() - 60 * 60_000), values: { completed: 99 } },
    ]);
    expect(series.map((point) => point.values.completed)).toEqual([0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("demo dataset", () => {
  it("is deterministic and always labeled as demo data", () => {
    const range = resolveTimeRange("24h", NOW);
    const first = generateDemoDataset(range, queue, NOW);
    const second = generateDemoDataset(range, queue, NOW);
    expect(first).toEqual(second);
    for (const section of Object.values(first)) {
      expect(section.source).toBe("demo");
      expect(section.provenance).toMatch(/not real usage/);
    }
  });

  it("keeps totals internally consistent", () => {
    const data = generateDemoDataset(resolveTimeRange("7d", NOW), queue, NOW);
    const agents = data.agents.data!;
    expect(agents.totals.completed + agents.totals.failed + agents.totals.cancelled).toBe(agents.totals.turns);
    const series = agents.runsSeries.reduce((sum, point) => sum + point.values.completed + point.values.failed, 0);
    expect(series).toBe(agents.totals.turns);
    const pipeline = data.pipeline.data!.metrics.totals;
    expect(pipeline.pending + pipeline.processing + pipeline.retrying + pipeline.completed + pipeline.failed).toBe(
      pipeline.submitted,
    );
  });
});

describe("AI Gateway Custom Reporting", () => {
  const range = { start: new Date("2026-12-16T16:00:00Z"), end: NOW };

  it("reports unconfigured without a credential, without calling the API", async () => {
    const fetchImpl = vi.fn();
    const section = await fetchGatewaySpendReport({ ...range, credentials: { useOidc: false }, fetchImpl, now: NOW });
    expect(section.status).toBe("unconfigured");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("explains plan limits on 403", async () => {
    clearGatewayReportCache();
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 403 }));
    const section = await fetchGatewaySpendReport({ ...range, credentials: { apiKey: "key", useOidc: false }, fetchImpl, now: NOW });
    expect(section.status).toBe("unavailable");
    expect(section.message).toMatch(/Pro and Enterprise/);
  });

  it("queries by model and tag for the project tag, and caches the result", async () => {
    clearGatewayReportCache();
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input));
      expect(url.searchParams.get("tags")).toBe("project:it-support-agent");
      expect(url.searchParams.get("start_date")).toBe("2026-12-16");
      expect(url.searchParams.get("end_date")).toBe("2026-12-17");
      const rows =
        url.searchParams.get("group_by") === "model"
          ? [{ model: "openai/gpt-5.4-mini", total_cost: 0.42, market_cost: 0.44, input_tokens: 9000, output_tokens: 800, request_count: 12 }]
          : [
              { tag: "project:it-support-agent", total_cost: 0.42, request_count: 12 },
              { tag: "feature:document-summary", total_cost: 0.3, request_count: 7 },
            ];
      return Response.json({ results: rows });
    });
    const section = await fetchGatewaySpendReport({ ...range, credentials: { apiKey: "key", useOidc: false }, fetchImpl, now: NOW });
    expect(section.status).toBe("ready");
    expect(section.data?.totals).toMatchObject({ totalCostUsd: 0.42, requests: 12 });
    expect(section.data?.byTag).toEqual([{ tag: "feature:document-summary", costUsd: 0.3, requests: 7 }]);
    await fetchGatewaySpendReport({ ...range, credentials: { apiKey: "key", useOidc: false }, fetchImpl, now: NOW });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("Vercel platform data", () => {
  it("summarizes deployments into build activity", () => {
    const activity = summarizeDeployments([
      { uid: "a", readyState: "READY", buildingAt: 1_000, ready: 61_000, createdAt: 900, target: "production" },
      { uid: "b", state: "ERROR", createdAt: 800, target: null },
      { uid: "c", readyState: "BUILDING", createdAt: 700 },
    ]);
    expect(activity).toMatchObject({ total: 3, ready: 1, failed: 1, building: 1, averageBuildSeconds: 60 });
  });

  it("is unconfigured without a token and project", async () => {
    clearDeploymentCache();
    const section = await fetchDeploymentActivity({ since: NOW });
    expect(section.status).toBe("unconfigured");
  });

  it("builds documented Observability deep links", () => {
    const { links, generic } = vercelDashboardLinks({ teamSlug: "acme", projectName: "it-support-agent", environment: "production", range: "24h" });
    expect(generic).toBe(false);
    expect(links.find((link) => link.id === "queues")?.href).toBe(
      "https://vercel.com/acme/it-support-agent/observability/queues?environment=production&period=24h",
    );
    expect(links.find((link) => link.id === "ai-gateway")?.href).toBe("https://vercel.com/acme/~/ai-gateway");
    expect(vercelDashboardLinks({ environment: "development", range: "1h" }).generic).toBe(true);
  });
});
