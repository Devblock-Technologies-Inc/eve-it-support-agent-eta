"use client";

import {
  CheckCircle2Icon,
  CpuIcon,
  DatabaseIcon,
  InboxIcon,
  RotateCwIcon,
  TimerIcon,
  XCircleIcon,
} from "lucide-react";
import type { PipelineMetricsDto, QueueSettingsDto } from "@core/documents/dto";
import { ChartCard } from "@/components/charts/chart-card";
import { TimeSeriesChart } from "@/components/charts/time-series-chart";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat, StatGrid } from "@/components/ui/stat";
import { formatBytes, formatCount, formatCurrency, formatDateTime, formatDuration, formatTime } from "@/lib/format";

const THROUGHPUT_SERIES = [{ key: "completed", label: "Documents completed", color: "var(--chart-1)" }] as const;

export function PipelineStats({ metrics, queue }: { readonly metrics: PipelineMetricsDto; readonly queue: QueueSettingsDto }) {
  const { totals } = metrics;
  return (
    <StatGrid className="xl:grid-cols-4 2xl:grid-cols-8">
      <Stat icon={<InboxIcon />} label="Submitted" value={formatCount(totals.submitted)} hint={`${formatCount(metrics.completedLastHour)} completed last hour`} />
      <Stat
        icon={<InboxIcon />}
        label="Queue backlog"
        value={formatCount(metrics.backlog)}
        hint={`${formatCount(totals.pending)} pending · ${formatCount(totals.retrying)} retrying`}
      />
      <Stat
        icon={<CpuIcon />}
        label="Active jobs"
        value={formatCount(metrics.activeJobs)}
        hint={`Consumer concurrency ${queue.maxConcurrency}`}
      />
      <Stat icon={<CheckCircle2Icon />} label="Completed" value={formatCount(totals.completed)} />
      <Stat icon={<XCircleIcon />} label="Failed" value={formatCount(totals.failed)} />
      <Stat
        icon={<TimerIcon />}
        label="Avg processing"
        value={formatDuration(metrics.averageProcessingMs)}
        hint={`p95 ${formatDuration(metrics.p95ProcessingMs)} · wait ${formatDuration(metrics.averageQueueWaitMs)}`}
      />
      <Stat
        icon={<RotateCwIcon />}
        label="Redeliveries"
        value={formatCount(metrics.redeliveries)}
        hint={`${formatCount(metrics.retriesScheduled)} retries · ${formatCount(metrics.duplicateDeliveriesSkipped)} duplicates skipped`}
      />
      <Stat icon={<DatabaseIcon />} label="Storage used" value={formatBytes(metrics.storageBytes)} hint="Private Blob objects" />
    </StatGrid>
  );
}

export function PipelineThroughput({ metrics, queue }: { readonly metrics: PipelineMetricsDto; readonly queue: QueueSettingsDto }) {
  const data = metrics.throughput.map((bucket) => ({ t: bucket.bucketStart, values: { completed: bucket.completed } }));
  return (
    <div className="grid items-start gap-4 xl:grid-cols-3">
      <ChartCard
        className="xl:col-span-2"
        title="Queue throughput"
        description={`Documents completed per ${metrics.bucketMinutes} minutes over the last hour`}
        table={{
          columns: ["Bucket start", "Completed"],
          rows: metrics.throughput.map((bucket) => [formatDateTime(bucket.bucketStart), bucket.completed]),
        }}
      >
        <TimeSeriesChart
          ariaLabel="Documents completed per five minutes"
          data={data}
          formatAxisTime={formatTime}
          formatTooltipTime={formatDateTime}
          formatValue={formatCount}
          height={240}
          series={THROUGHPUT_SERIES}
          variant="stacked-bars"
        />
      </ChartCard>
      <QueueConfigCard metrics={metrics} queue={queue} />
    </div>
  );
}

export function QueueConfigCard({ metrics, queue }: { readonly metrics: PipelineMetricsDto; readonly queue: QueueSettingsDto }) {
  const rows: [string, string][] = [
    ["Topic", queue.topic],
    ["Max concurrency", `${queue.maxConcurrency} in flight`],
    ["Max deliveries", `${queue.maxDeliveries} per message`],
    ["Retry backoff", "15 s doubling to 5 min"],
    ["Visibility timeout", `${queue.visibilityTimeoutSeconds} s, auto-extended`],
    ["Tokens used", `${formatCount(metrics.inputTokens)} in · ${formatCount(metrics.outputTokens)} out`],
    ["Reported cost", formatCurrency(metrics.costUsd)],
  ];
  return (
    <Card>
      <CardHeader>
        <div className="space-y-1">
          <CardTitle>Queue configuration</CardTitle>
          <CardDescription>The consumer settings this deployment runs with</CardDescription>
        </div>
        <Badge variant={queue.transport === "vercel-queues" ? "info" : "warning"}>
          {queue.transport === "vercel-queues" ? "Vercel Queues" : "Local dispatcher"}
        </Badge>
      </CardHeader>
      <CardContent>
        <dl className="space-y-2 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-right font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 border-t pt-3 text-muted-foreground text-xs leading-relaxed">
          Vercel scales consumer instances automatically on Fluid compute and doesn&apos;t expose an instance count, so this
          view reports active jobs against the configured concurrency. Delivery is at-least-once in approximate order;
          submission order is kept in the history by sequence number.
        </p>
      </CardContent>
    </Card>
  );
}
