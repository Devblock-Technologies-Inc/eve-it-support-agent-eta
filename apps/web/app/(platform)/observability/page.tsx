import type { Metadata } from "next";
import { connection } from "next/server";
import { getObservabilitySnapshot } from "@core/observability/service";
import { parseTimeRangeKey } from "@core/observability/time-range";
import { ObservabilityDashboard } from "@/components/observability/dashboard";

export const metadata: Metadata = { title: "Observability" };

export default async function ObservabilityPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const params = await searchParams;
  // Server-rendered first paint; the client then polls /api/observability.
  const snapshot = await getObservabilitySnapshot({
    mode: params.mode === "demo" ? "demo" : "live",
    range: parseTimeRangeKey(typeof params.range === "string" ? params.range : undefined),
  });
  return <ObservabilityDashboard initial={snapshot} />;
}
