"use client";

import { BotIcon, BrainIcon, ExternalLinkIcon, WrenchIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { RecentRun, RunDetail } from "@core/observability/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Skeleton, SourceNotice } from "@/components/ui/feedback";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { formatCount, formatCurrency, formatDateTime, formatDuration } from "@/lib/format";

type TimelineEntry =
  | { readonly kind: "turn"; readonly at: string; readonly item: RunDetail["turns"][number] }
  | { readonly kind: "model"; readonly at: string; readonly item: RunDetail["modelCalls"][number] }
  | { readonly kind: "call"; readonly at: string; readonly item: RunDetail["capabilityCalls"][number] };

export function RunDetailSheet({
  run,
  isDemo,
  onOpenChange,
}: {
  readonly run: RecentRun | null;
  readonly isDemo: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [result, setResult] = useState<{
    readonly sessionId: string;
    readonly detail: RunDetail | null;
    readonly error: string | null;
  } | null>(null);

  useEffect(() => {
    if (run === null || isDemo) return;
    const sessionId = run.sessionId;
    const controller = new AbortController();
    fetch(`/api/observability/runs/${encodeURIComponent(sessionId)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(response.status === 404 ? "No execution record found for this run." : `Request failed (${response.status})`);
        }
        setResult({ sessionId, detail: (await response.json()) as RunDetail, error: null });
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ sessionId, detail: null, error: cause instanceof Error ? cause.message : "Request failed" });
        }
      });
    return () => controller.abort();
  }, [run, isDemo]);

  // Derived from the selected run, so a newly opened run never shows stale data.
  const current = run !== null && result?.sessionId === run.sessionId ? result : null;
  const loading = run !== null && !isDemo && current === null;
  const detail = current?.detail ?? null;
  const error = current?.error ?? null;

  const timeline: TimelineEntry[] =
    detail === null
      ? []
      : [
          ...detail.turns.map((item) => ({ kind: "turn" as const, at: item.startedAt, item })),
          ...detail.modelCalls.map((item) => ({ kind: "model" as const, at: item.startedAt ?? "", item })),
          ...detail.capabilityCalls.map((item) => ({ kind: "call" as const, at: item.requestedAt ?? "", item })),
        ].sort((a, b) => a.at.localeCompare(b.at));

  const agentOf = (sessionId: string) => detail?.sessions.find((session) => session.sessionId === sessionId)?.agentName ?? "agent";

  return (
    <Sheet open={run !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle>Agent run</SheetTitle>
          <SheetDescription className="font-mono text-xs">{run?.sessionId}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {run !== null ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
              <Field label="Agent" value={run.agentName} />
              <Field label="Started" value={formatDateTime(run.startedAt)} />
              <Field label="Turns" value={formatCount(run.turns)} />
              <Field label="Time in turns" value={formatDuration(run.durationMs)} />
              <Field label="Tokens" value={`${formatCount(run.inputTokens)} in · ${formatCount(run.outputTokens)} out`} />
              <Field label="Cost" value={formatCurrency(run.costUsd)} />
            </dl>
          ) : null}

          {run !== null && run.feature === "it-support" && !isDemo ? (
            <Button asChild size="sm" variant="outline">
              <Link href={`/s/${encodeURIComponent(run.sessionId)}`}>
                <ExternalLinkIcon />
                Open conversation
              </Link>
            </Button>
          ) : null}

          {isDemo ? (
            <SourceNotice
              status="unavailable"
              message="Demo runs are synthetic; they have no recorded execution. Switch to live data and run the IT Support agent to inspect real runs."
            />
          ) : loading ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }, (_, index) => (
                <Skeleton key={index} className="h-10 w-full" />
              ))}
            </div>
          ) : error !== null ? (
            <SourceNotice status="error" message={error} />
          ) : timeline.length === 0 ? (
            <EmptyState title="No recorded steps" description="Telemetry for this run hasn't been written yet." />
          ) : (
            <section aria-labelledby="run-timeline" className="space-y-3">
              <h3 id="run-timeline" className="font-medium text-sm">
                Execution timeline
              </h3>
              <ol className="relative space-y-2 border-l pl-5">
                {timeline.map((entry, index) => (
                  <li key={index} className="relative">
                    <span className="absolute top-2.5 -left-[25px] size-2 rounded-full border-2 border-background bg-muted-foreground" aria-hidden="true" />
                    <TimelineRow entry={entry} agentName={agentOf(entry.item.sessionId)} />
                  </li>
                ))}
              </ol>
              <p className="text-muted-foreground text-xs">
                Recorded by eve lifecycle instrumentation (metadata only — no prompts or outputs). Full traces, including
                reasoning, are in Vercel Agent Runs.
              </p>
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="truncate font-medium tabular">{value}</dd>
    </div>
  );
}

function TimelineRow({ entry, agentName }: { readonly entry: TimelineEntry; readonly agentName: string }) {
  const failed =
    entry.item.outcome !== null && entry.item.outcome !== undefined && !["completed", "cancelled"].includes(entry.item.outcome);
  const icon =
    entry.kind === "model" ? <BrainIcon /> : entry.kind === "call" && entry.item.kind === "agent" ? <BotIcon /> : <WrenchIcon />;
  const title =
    entry.kind === "turn"
      ? `Turn · ${agentName}`
      : entry.kind === "model"
        ? `Model call · ${entry.item.modelId ?? "model"}`
        : `${entry.item.kind === "agent" ? "Subagent" : entry.item.kind === "skill" ? "Skill" : "Tool"} · ${entry.item.name}`;
  const detail =
    entry.kind === "model"
      ? `${formatCount(entry.item.inputTokens)} in · ${formatCount(entry.item.outputTokens)} out${
          entry.item.costUsd !== null ? ` · ${formatCurrency(entry.item.costUsd)}` : ""
        }`
      : entry.kind === "call"
        ? (entry.item.errorCode ?? "")
        : (entry.item.errorCode ?? "");

  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
      <div className="flex min-w-0 items-start gap-2 [&>svg]:mt-0.5 [&>svg]:size-3.5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
        {icon}
        <div className="min-w-0">
          <p className="truncate font-medium">{title}</p>
          {detail ? <p className="truncate text-muted-foreground text-xs">{detail}</p> : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-muted-foreground text-xs tabular">{formatDuration(entry.item.durationMs)}</span>
        {failed ? <Badge variant="danger">{entry.item.outcome}</Badge> : null}
      </div>
    </div>
  );
}
