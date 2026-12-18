import { getObservabilitySnapshot } from "@core/observability/service";
import { parseTimeRangeKey } from "@core/observability/time-range";
import { authorize, json, toErrorResponse } from "@/server/http";

/**
 * Dashboard snapshot for one time range. Polled by the Observability page. Platform APIs
 * behind it are cached server-side (AI Gateway reporting: 10 min; Vercel REST: 5 min), so
 * polling never multiplies billed or rate-limited upstream calls.
 */
export async function GET(request: Request): Promise<Response> {
  const principal = authorize(request);
  if (principal instanceof Response) return principal;
  const params = new URL(request.url).searchParams;
  try {
    const snapshot = await getObservabilitySnapshot({
      mode: params.get("mode") === "demo" ? "demo" : "live",
      range: parseTimeRangeKey(params.get("range")),
    });
    return json(snapshot);
  } catch (error) {
    return toErrorResponse(error, "observability.snapshot");
  }
}
