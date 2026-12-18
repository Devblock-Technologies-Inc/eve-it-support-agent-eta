import { z } from "zod";
import { describeError } from "../shared/errors";
import { PROJECT_TAG } from "../telemetry/gateway-tags";
import type { GatewaySpendReport, Section } from "./types";

/**
 * Vercel AI Gateway Custom Reporting API (`GET https://ai-gateway.vercel.sh/v1/report`).
 *
 * - Authoritative spend reported by AI Gateway, filtered to this project's reporting tag.
 * - Available on Pro and Enterprise plans (403 otherwise; 402 without a positive balance).
 * - Each query is billed (USD 5 per 1,000), so results are cached for 10 minutes per
 *   instance and never polled by the browser directly.
 * - Daily granularity: the report covers whole UTC days that overlap the selected range.
 */

const REPORT_URL = "https://ai-gateway.vercel.sh/v1/report";
const CACHE_TTL_MS = 10 * 60 * 1000;

const ReportRowSchema = z
  .object({
    model: z.string().optional(),
    tag: z.string().optional(),
    total_cost: z.coerce.number().default(0),
    market_cost: z.coerce.number().default(0),
    input_tokens: z.coerce.number().default(0),
    output_tokens: z.coerce.number().default(0),
    request_count: z.coerce.number().default(0),
  })
  .loose();

const ReportResponseSchema = z.object({ results: z.array(ReportRowSchema) });

export interface GatewayCredentials {
  readonly apiKey?: string;
  /** On Vercel, the deployment's OIDC token identifies the team. */
  readonly useOidc: boolean;
}

const cache = new Map<string, { readonly expiresAt: number; readonly value: Section<GatewaySpendReport> }>();

export function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function fetchGatewaySpendReport(options: {
  readonly start: Date;
  readonly end: Date;
  readonly credentials: GatewayCredentials;
  readonly fetchImpl?: typeof fetch;
  readonly now?: Date;
}): Promise<Section<GatewaySpendReport>> {
  const provenance = "Vercel AI Gateway Custom Reporting API";
  if (options.credentials.apiKey === undefined && !options.credentials.useOidc) {
    return {
      status: "unconfigured",
      source: "ai-gateway",
      provenance,
      message:
        "Set AI_GATEWAY_API_KEY (Pro or Enterprise plan) or run on a Vercel deployment to read authoritative AI Gateway spend.",
      data: null,
    };
  }

  const startDate = utcDate(options.start);
  const endDate = utcDate(options.end);
  const cacheKey = `${startDate}:${endDate}:${options.credentials.apiKey === undefined ? "oidc" : "key"}`;
  const now = options.now ?? new Date();
  const cached = cache.get(cacheKey);
  if (cached !== undefined && cached.expiresAt > now.getTime()) return cached.value;

  let token: string;
  try {
    token = options.credentials.apiKey ?? (await (await import("@vercel/oidc")).getVercelOidcToken());
  } catch (error) {
    return { status: "error", source: "ai-gateway", provenance, message: `No AI Gateway credential: ${describeError(error)}`, data: null };
  }

  const fetcher = options.fetchImpl ?? fetch;
  const request = async (groupBy: "model" | "tag") => {
    const url = new URL(REPORT_URL);
    url.searchParams.set("start_date", startDate);
    url.searchParams.set("end_date", endDate);
    url.searchParams.set("group_by", groupBy);
    url.searchParams.set("tags", PROJECT_TAG);
    const response = await fetcher(url, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    return response;
  };

  let value: Section<GatewaySpendReport>;
  try {
    const [byModelResponse, byTagResponse] = await Promise.all([request("model"), request("tag")]);
    const failed = [byModelResponse, byTagResponse].find((response) => !response.ok);
    if (failed !== undefined) {
      value = {
        status: failed.status === 403 || failed.status === 402 ? "unavailable" : "error",
        source: "ai-gateway",
        provenance,
        message:
          failed.status === 403
            ? "Custom Reporting is available on Pro and Enterprise plans only."
            : failed.status === 402
              ? "Custom Reporting requires a positive AI Gateway credit balance."
              : `AI Gateway returned HTTP ${failed.status}.`,
        data: null,
      };
    } else {
      const byModel = ReportResponseSchema.parse(await byModelResponse.json()).results;
      const byTag = ReportResponseSchema.parse(await byTagResponse.json()).results;
      const report = summarizeReport({ startDate, endDate, byModel, byTag, cachedAt: now });
      value = {
        status: report.totals.requests === 0 ? "empty" : "ready",
        source: "ai-gateway",
        provenance,
        message:
          report.totals.requests === 0
            ? `No requests tagged ${PROJECT_TAG} between ${startDate} and ${endDate} (UTC). New requests can take a few minutes to appear.`
            : undefined,
        data: report,
      };
    }
  } catch (error) {
    value = { status: "error", source: "ai-gateway", provenance, message: describeError(error), data: null };
  }

  cache.set(cacheKey, { expiresAt: now.getTime() + CACHE_TTL_MS, value });
  return value;
}

export function summarizeReport(input: {
  readonly startDate: string;
  readonly endDate: string;
  readonly byModel: readonly z.infer<typeof ReportRowSchema>[];
  readonly byTag: readonly z.infer<typeof ReportRowSchema>[];
  readonly cachedAt: Date;
}): GatewaySpendReport {
  const totals = input.byModel.reduce(
    (acc, row) => ({
      totalCostUsd: acc.totalCostUsd + row.total_cost,
      marketCostUsd: acc.marketCostUsd + row.market_cost,
      inputTokens: acc.inputTokens + row.input_tokens,
      outputTokens: acc.outputTokens + row.output_tokens,
      requests: acc.requests + row.request_count,
    }),
    { totalCostUsd: 0, marketCostUsd: 0, inputTokens: 0, outputTokens: 0, requests: 0 },
  );
  return {
    startDate: input.startDate,
    endDate: input.endDate,
    filterTag: PROJECT_TAG,
    totals,
    byModel: input.byModel
      .map((row) => ({ model: row.model ?? "unknown", costUsd: row.total_cost, requests: row.request_count }))
      .sort((a, b) => b.costUsd - a.costUsd),
    // The project tag is on every row by construction; show the dimensions inside it.
    byTag: input.byTag
      .filter((row) => row.tag !== undefined && row.tag !== PROJECT_TAG)
      .map((row) => ({ tag: row.tag ?? "unknown", costUsd: row.total_cost, requests: row.request_count }))
      .sort((a, b) => b.costUsd - a.costUsd),
    cachedAt: input.cachedAt.toISOString(),
  };
}

/** Test hook. */
export function clearGatewayReportCache(): void {
  cache.clear();
}
