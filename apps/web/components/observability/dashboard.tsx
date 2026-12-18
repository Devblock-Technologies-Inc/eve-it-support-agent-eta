"use client";

import { FlaskConicalIcon, RadioIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { TIME_RANGE_KEYS, type TimeRangeKey } from "@core/observability/time-range";
import type { DataMode, ObservabilitySnapshot, RecentRun } from "@core/observability/types";
import { PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { formatRelativeTime } from "@/lib/format";
import { usePolling } from "@/lib/use-polling";
import { cn } from "@/lib/utils";
import { AgentOperationsSection, ModelUsageSection, ToolExecutionSection } from "./agent-sections";
import { InfrastructureSection, PipelineSection } from "./platform-sections";
import { RunDetailSheet } from "./run-detail-sheet";

const RANGE_LABELS: Record<TimeRangeKey, string> = { "1h": "1h", "24h": "24h", "7d": "7d", "30d": "30d" };
const REFRESH_INTERVAL_MS = 30_000;

export function ObservabilityDashboard({ initial }: { readonly initial: ObservabilitySnapshot }) {
  const [range, setRange] = useState<TimeRangeKey>(initial.range);
  const [mode, setMode] = useState<DataMode>(initial.mode);
  const [selectedRun, setSelectedRun] = useState<RecentRun | null>(null);
  const { data, error, isRefreshing, lastUpdated, refresh } = usePolling<ObservabilitySnapshot>(
    `/api/observability?range=${range}&mode=${mode}`,
    { initialData: initial, intervalMs: REFRESH_INTERVAL_MS },
  );

  // Keep filters in the URL so a view can be shared, without a server round trip.
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("range", range);
    if (mode === "demo") url.searchParams.set("mode", "demo");
    else url.searchParams.delete("mode");
    window.history.replaceState(window.history.state, "", url);
  }, [range, mode]);

  const stale = isRefreshing && (data.range !== range || data.mode !== mode);

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-10 px-4 py-8 sm:px-6 lg:px-8">
      <div className="space-y-5">
        <PageHeader
          eyebrow="Operations"
          title="Observability"
          description="Operational visibility across the eve agents, AI Gateway model usage and spend, tool execution, the document pipeline, and the Vercel platform."
        />
        <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="Dashboard filters">
          <SegmentedControl
            label="Time range"
            onChange={setRange}
            options={TIME_RANGE_KEYS.map((key) => ({ value: key, label: RANGE_LABELS[key] }))}
            value={range}
          />
          <SegmentedControl
            label="Data source"
            onChange={setMode}
            options={[
              { value: "live", label: <><RadioIcon />Live</>, description: "Real telemetry from this deployment" },
              { value: "demo", label: <><FlaskConicalIcon />Demo data</>, description: "Synthetic, seeded dataset" },
            ]}
            value={mode}
          />
          <Button
            aria-label="Refresh now"
            disabled={isRefreshing}
            onClick={() => void refresh()}
            size="sm"
            variant="outline"
          >
            <RefreshCwIcon className={cn(isRefreshing && "motion-safe:animate-spin")} />
            Refresh
          </Button>
          <LastUpdated at={lastUpdated} />
          {error !== null ? (
            <span className="text-danger-foreground text-xs" role="alert">
              Refresh failed: {error}. Showing the last loaded data.
            </span>
          ) : null}
        </div>
        {data.mode === "demo" ? <DemoBanner /> : null}
      </div>

      <nav aria-label="Dashboard sections" className="-mt-4 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-sm">
        {[
          ["#agents", "Agents"],
          ["#models", "Models & cost"],
          ["#tools", "Tools"],
          ["#pipeline", "Documents & queues"],
          ["#infrastructure", "Infrastructure"],
        ].map(([href, label]) => (
          <a key={href} className="rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" href={href}>
            {label}
          </a>
        ))}
      </nav>

      <div className={cn("space-y-12 transition-opacity", stale && "opacity-60")} aria-busy={isRefreshing}>
        <AgentOperationsSection snapshot={data} onInspect={setSelectedRun} />
        <ModelUsageSection snapshot={data} />
        <ToolExecutionSection snapshot={data} />
        <PipelineSection snapshot={data} />
        <InfrastructureSection snapshot={data} />
      </div>

      <RunDetailSheet
        isDemo={data.mode === "demo"}
        onOpenChange={(open) => {
          if (!open) setSelectedRun(null);
        }}
        run={selectedRun}
      />
    </div>
  );
}

function DemoBanner() {
  return (
    <div
      className="flex items-start gap-3 rounded-xl border border-foreground/30 border-dashed bg-card px-4 py-3 text-sm"
      role="note"
    >
      <FlaskConicalIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div>
        <p className="font-medium">Demo data — not real usage</p>
        <p className="text-muted-foreground">
          Every figure below is synthetic, generated deterministically from a fixed seed for presentations. It is never
          stored and never mixed with live telemetry. Switch to Live to see this deployment&apos;s real data.
        </p>
      </div>
    </div>
  );
}

function LastUpdated({ at }: { readonly at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="text-muted-foreground text-xs" aria-live="polite">
      Updated {formatRelativeTime(new Date(at).toISOString(), now)} · auto-refresh every 30s
    </span>
  );
}
