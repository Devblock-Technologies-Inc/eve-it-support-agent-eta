"use client";

import {
  ActivityIcon,
  AlertTriangleIcon,
  BotIcon,
  CoinsIcon,
  GaugeIcon,
  HashIcon,
  SearchIcon,
  TimerIcon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react";
import type {
  AgentOperations,
  GatewaySpendReport,
  ModelUsage,
  ObservabilitySnapshot,
  RecentRun,
  Section,
  ToolExecution,
} from "@core/observability/types";
import { BarList } from "@/components/charts/bar-list";
import { ChartCard } from "@/components/charts/chart-card";
import { SegmentedBar } from "@/components/charts/segmented-bar";
import { ChartLegend, TimeSeriesChart } from "@/components/charts/time-series-chart";
import { SourceBadge } from "@/components/platform/source-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, SourceNotice } from "@/components/ui/feedback";
import { Stat, StatGrid } from "@/components/ui/stat";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  axisTimeFormatter,
  formatCount,
  formatCurrency,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatRelativeTime,
} from "@/lib/format";
import { DashboardSection, SectionGate } from "./section";

const RUN_SERIES = [
  { key: "completed", label: "Completed", color: "var(--chart-1)" },
  { key: "failed", label: "Failed", color: "var(--chart-2)" },
] as const;

const TOKEN_SERIES = [
  { key: "input", label: "Input tokens", color: "var(--chart-1)" },
  { key: "output", label: "Output tokens", color: "var(--chart-2)" },
] as const;

const KIND_LABEL: Record<string, string> = { tool: "Tool", skill: "Skill", agent: "Subagent" };
const FEATURE_LABEL: Record<string, string> = { "it-support": "IT support", "document-summary": "Document summaries" };

export function AgentOperationsSection({
  snapshot,
  onInspect,
}: {
  readonly snapshot: ObservabilitySnapshot;
  readonly onInspect: (run: RecentRun) => void;
}) {
  const section = snapshot.agents;
  return (
    <DashboardSection
      id="agents"
      title="AI agent operations"
      description="Runs, sessions, outcomes, and delegation across the IT support and document agents, from eve lifecycle events."
      source={section.source}
      provenance={section.provenance}
    >
      <SectionGate section={section}>
        {(data) => <AgentOperationsBody data={data} snapshot={snapshot} onInspect={onInspect} />}
      </SectionGate>
    </DashboardSection>
  );
}

function AgentOperationsBody({
  data,
  snapshot,
  onInspect,
}: {
  readonly data: AgentOperations;
  readonly snapshot: ObservabilitySnapshot;
  readonly onInspect: (run: RecentRun) => void;
}) {
  const { totals } = data;
  const settled = totals.completed + totals.failed;
  const axis = axisTimeFormatter(snapshot.range);
  return (
    <div className="space-y-4">
      <StatGrid>
        <Stat icon={<ActivityIcon />} label="Agent runs" value={formatCount(totals.turns)} hint={`${formatCount(totals.sessions)} sessions`} />
        <Stat icon={<UsersIcon />} label="Active sessions" value={formatCount(totals.activeSessions)} hint="Open, active in last 15 min" />
        <Stat
          icon={<AlertTriangleIcon />}
          label="Failed runs"
          value={formatCount(totals.failed)}
          hint={settled > 0 ? `${formatPercent(totals.completed / settled)} success rate` : "No settled runs"}
        />
        <Stat icon={<TimerIcon />} label="Avg run duration" value={formatDuration(totals.averageDurationMs)} hint={`p95 ${formatDuration(totals.p95DurationMs)}`} />
        <Stat
          icon={<HashIcon />}
          label="Tokens"
          value={formatCount(totals.inputTokens + totals.outputTokens)}
          hint={`${formatCount(totals.inputTokens)} in · ${formatCount(totals.outputTokens)} out`}
        />
        <Stat
          icon={<WrenchIcon />}
          label="Tool invocations"
          value={formatCount(totals.toolInvocations)}
          hint={`${formatCount(totals.subagentDelegations)} delegations · ${formatCount(totals.skillLoads)} skills`}
        />
      </StatGrid>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Agent runs over time"
          description={`Root-agent turns per ${snapshot.bucketLabel}, by outcome`}
          table={{
            columns: ["Bucket start", "Completed", "Failed"],
            rows: data.runsSeries.map((point) => [formatDateTime(point.t), point.values.completed, point.values.failed]),
          }}
        >
          <TimeSeriesChart
            ariaLabel="Agent runs over time by outcome"
            data={data.runsSeries}
            formatAxisTime={axis}
            formatTooltipTime={formatDateTime}
            formatValue={formatCount}
            series={RUN_SERIES}
            variant="stacked-bars"
          />
          <ChartLegend
            className="mt-3"
            items={RUN_SERIES.map((series) => ({
              label: series.label,
              color: series.color,
              value: formatCount(series.key === "completed" ? totals.completed : totals.failed),
            }))}
            kind="rect"
          />
        </ChartCard>
        <ChartCard
          title="Turns by agent"
          description="Including delegated subagent turns"
          table={{
            columns: ["Agent", "Turns", "Failed", "Avg duration"],
            rows: data.byAgent.map((row) => [row.agent, row.turns, row.failed, formatDuration(row.averageDurationMs)]),
          }}
        >
          {data.byAgent.length === 0 ? (
            <EmptyState title="No turns yet" />
          ) : (
            <BarList
              formatValue={formatCount}
              items={data.byAgent.map((row) => ({
                id: row.agent,
                label: row.agent,
                value: row.turns,
                detail: `${row.failed} failed · avg ${formatDuration(row.averageDurationMs)}`,
              }))}
            />
          )}
        </ChartCard>
      </div>

      <Card>
        <CardHeader>
          <div className="space-y-1">
            <CardTitle>Recent runs</CardTitle>
            <CardDescription>Root sessions with activity in this range. Inspect one to see its recorded execution.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-2">
          {data.recentRuns.length === 0 ? (
            <EmptyState title="No runs in this range" description="Ask the IT Support agent something to record a run." />
          ) : (
            <Table>
              <TableCaption>Recent agent runs</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Status</TableHead>
                  <TableHead>Agent</TableHead>
                  <TableHead>Last activity</TableHead>
                  <TableHead className="text-right">Turns</TableHead>
                  <TableHead className="text-right">Time in turns</TableHead>
                  <TableHead className="text-right">Tokens</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="text-right">Tools · Delegations</TableHead>
                  <TableHead>
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.recentRuns.map((run) => (
                  <TableRow key={run.sessionId}>
                    <TableCell>
                      <RunStatus status={run.status} />
                    </TableCell>
                    <TableCell>
                      <span className="font-medium">{run.agentName}</span>
                      <span className="block font-mono text-muted-foreground text-xs">{run.sessionId.slice(0, 14)}…</span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{formatRelativeTime(run.lastActivityAt)}</TableCell>
                    <TableCell className="text-right tabular">{run.turns}</TableCell>
                    <TableCell className="text-right tabular">{formatDuration(run.durationMs)}</TableCell>
                    <TableCell className="text-right tabular">{formatCount(run.inputTokens + run.outputTokens)}</TableCell>
                    <TableCell className="text-right tabular">{formatCurrency(run.costUsd)}</TableCell>
                    <TableCell className="text-right tabular">
                      {run.toolCalls} · {run.subagentCalls}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button onClick={() => onInspect(run)} size="xs" variant="ghost">
                        <SearchIcon />
                        Inspect
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function RunStatus({ status }: { readonly status: RecentRun["status"] }) {
  if (status === "running") return <Badge variant="info">Running</Badge>;
  if (status === "failed") return <Badge variant="danger">Failed</Badge>;
  return <Badge variant="success">Completed</Badge>;
}

export function ModelUsageSection({ snapshot }: { readonly snapshot: ObservabilitySnapshot }) {
  const section = snapshot.models;
  return (
    <DashboardSection
      id="models"
      title="AI model usage and costs"
      description="Every model call routed through Vercel AI Gateway, tagged by project, feature, environment, and agent for Custom Reporting."
      source={section.source}
      provenance={section.provenance}
    >
      <SectionGate section={section}>{(data) => <ModelUsageBody data={data} snapshot={snapshot} />}</SectionGate>
      <GatewayReportCard section={snapshot.gateway} />
    </DashboardSection>
  );
}

function ModelUsageBody({ data, snapshot }: { readonly data: ModelUsage; readonly snapshot: ObservabilitySnapshot }) {
  const { totals } = data;
  const featureParts = data.byFeature.map((row, index) => ({
    id: row.feature,
    label: FEATURE_LABEL[row.feature] ?? row.feature,
    value: totals.costUsd !== null ? (row.costUsd ?? 0) : row.inputTokens + row.outputTokens,
    color: `var(--chart-${(index % 4) + 1})`,
    darkLabel: index % 4 === 3,
  }));
  const costLabel = totals.costUsd !== null ? "Cost by feature" : "Tokens by feature";
  return (
    <div className="space-y-4">
      <StatGrid>
        <Stat icon={<GaugeIcon />} label="Model requests" value={formatCount(totals.requests)} hint={`${formatCount(totals.failedRequests)} failed`} />
        <Stat icon={<HashIcon />} label="Input tokens" value={formatCount(totals.inputTokens)} hint={`${formatCount(totals.cacheReadTokens)} from prompt cache`} />
        <Stat icon={<HashIcon />} label="Output tokens" value={formatCount(totals.outputTokens)} />
        <Stat
          icon={<CoinsIcon />}
          label="Reported cost"
          value={formatCurrency(totals.costUsd)}
          hint={
            totals.costUsd === null
              ? "No cost reported yet"
              : `AI Gateway cost on ${formatCount(totals.costedRequests)} of ${formatCount(totals.requests)} calls`
          }
        />
        <Stat icon={<TimerIcon />} label="Avg model latency" value={formatDuration(totals.averageDurationMs)} hint="Per provider call" />
        <Stat icon={<BotIcon />} label="Models in use" value={formatCount(data.byModel.length)} hint={`${formatCount(data.byProvider.length)} providers`} />
      </StatGrid>

      <div className="grid gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Token usage over time"
          description={`Tokens per ${snapshot.bucketLabel}`}
          table={{
            columns: ["Bucket start", "Input", "Output"],
            rows: data.tokenSeries.map((point) => [formatDateTime(point.t), point.values.input, point.values.output]),
          }}
        >
          <TimeSeriesChart
            ariaLabel="Input and output tokens over time"
            data={data.tokenSeries}
            formatAxisTime={axisTimeFormatter(snapshot.range)}
            formatTooltipTime={formatDateTime}
            formatValue={formatCount}
            series={TOKEN_SERIES}
            variant="lines"
          />
          <ChartLegend
            className="mt-3"
            items={[
              { label: "Input tokens", color: "var(--chart-1)", value: formatCount(totals.inputTokens) },
              { label: "Output tokens", color: "var(--chart-2)", value: formatCount(totals.outputTokens) },
            ]}
            kind="line"
          />
        </ChartCard>
        <ChartCard
          title={costLabel}
          description={totals.costUsd !== null ? "Share of reported cost" : "No cost reported yet; showing token share"}
          table={{
            columns: ["Feature", "Requests", "Tokens", "Cost"],
            rows: data.byFeature.map((row) => [
              FEATURE_LABEL[row.feature] ?? row.feature,
              row.requests,
              formatCount(row.inputTokens + row.outputTokens),
              formatCurrency(row.costUsd),
            ]),
          }}
        >
          <SegmentedBar
            ariaLabel={costLabel}
            formatValue={totals.costUsd !== null ? formatCurrency : formatCount}
            parts={featureParts}
          />
        </ChartCard>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartCard
          title="Requests by model"
          description="AI Gateway model IDs"
          table={{
            columns: ["Model", "Requests", "Input", "Output", "Cost", "Avg latency"],
            rows: data.byModel.map((row) => [
              row.model,
              row.requests,
              formatCount(row.inputTokens),
              formatCount(row.outputTokens),
              formatCurrency(row.costUsd),
              formatDuration(row.averageDurationMs),
            ]),
          }}
        >
          <BarList
            formatValue={formatCount}
            items={data.byModel.map((row) => ({
              id: row.model,
              label: <span className="font-mono text-xs">{row.model}</span>,
              value: row.requests,
              detail: `${formatCurrency(row.costUsd)} · avg ${formatDuration(row.averageDurationMs)}`,
            }))}
          />
        </ChartCard>
        <ChartCard
          title="Requests by provider"
          description="The provider AI Gateway routed each call to"
          table={{
            columns: ["Provider", "Requests", "Cost"],
            rows: data.byProvider.map((row) => [row.provider, row.requests, formatCurrency(row.costUsd)]),
          }}
        >
          <BarList
            formatValue={formatCount}
            items={data.byProvider.map((row) => ({
              id: row.provider,
              label: row.provider,
              value: row.requests,
              detail: formatCurrency(row.costUsd),
            }))}
          />
        </ChartCard>
      </div>
    </div>
  );
}

function GatewayReportCard({ section }: { readonly section: Section<GatewaySpendReport> }) {
  return (
    <Card>
      <CardHeader>
        <div className="space-y-1">
          <CardTitle>AI Gateway Custom Reporting</CardTitle>
          <CardDescription>
            Authoritative spend for requests tagged <code className="font-mono text-xs">project:it-support-agent</code>,
            reported by AI Gateway at daily (UTC) granularity.
          </CardDescription>
        </div>
        <SourceBadge source={section.source} provenance={section.provenance} />
      </CardHeader>
      <CardContent>
        {section.data === null ? (
          <SourceNotice status={section.status === "ready" ? "empty" : section.status} message={section.message} />
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <dl className="grid grid-cols-2 gap-4 lg:grid-cols-1">
              <div>
                <dt className="text-muted-foreground text-xs">Total spend</dt>
                <dd className="font-semibold text-2xl tracking-tight">{formatCurrency(section.data.totals.totalCostUsd)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Market cost</dt>
                <dd className="font-medium">{formatCurrency(section.data.totals.marketCostUsd)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Requests</dt>
                <dd className="font-medium">{formatCount(section.data.totals.requests)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground text-xs">Period (UTC)</dt>
                <dd className="font-medium">
                  {section.data.startDate} → {section.data.endDate}
                </dd>
              </div>
            </dl>
            <div className="min-w-0 space-y-3">
              <p className="text-muted-foreground text-xs">Spend by tag (feature, environment, agent)</p>
              {section.data.byTag.length === 0 ? (
                <EmptyState title="No tagged spend" />
              ) : (
                <BarList
                  formatValue={formatCurrency}
                  items={section.data.byTag.slice(0, 8).map((row) => ({
                    id: row.tag,
                    label: <span className="font-mono text-xs">{row.tag}</span>,
                    value: row.costUsd,
                    detail: `${formatCount(row.requests)} requests`,
                  }))}
                />
              )}
              {section.status === "empty" && section.message ? (
                <p className="text-muted-foreground text-xs">{section.message}</p>
              ) : null}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function ToolExecutionSection({ snapshot }: { readonly snapshot: ObservabilitySnapshot }) {
  const section = snapshot.tools;
  return (
    <DashboardSection
      id="tools"
      title="Tool execution"
      description="Tools, skills, and subagent delegations the agents invoked, with outcomes and durations."
      source={section.source}
      provenance={section.provenance}
    >
      <SectionGate section={section}>{(data) => <ToolExecutionBody data={data} />}</SectionGate>
    </DashboardSection>
  );
}

function ToolExecutionBody({ data }: { readonly data: ToolExecution }) {
  const { totals } = data;
  const settled = totals.succeeded + totals.failed;
  return (
    <div className="space-y-4">
      <StatGrid className="xl:grid-cols-4">
        <Stat label="Invocations" value={formatCount(totals.calls)} />
        <Stat label="Succeeded" value={formatCount(totals.succeeded)} hint={settled > 0 ? `${formatPercent(totals.succeeded / settled)} success rate` : undefined} />
        <Stat label="Failed" value={formatCount(totals.failed)} />
        <Stat label="Avg duration" value={formatDuration(totals.averageDurationMs)} />
      </StatGrid>
      <div className="grid gap-4 xl:grid-cols-5">
        <ChartCard
          className="xl:col-span-2"
          title="Most used capabilities"
          description="Invocations in this range"
          table={{
            columns: ["Capability", "Kind", "Calls", "Succeeded", "Failed", "Avg", "p95"],
            rows: data.byCapability.map((row) => [
              row.name,
              KIND_LABEL[row.kind] ?? row.kind,
              row.calls,
              row.succeeded,
              row.failed,
              formatDuration(row.averageDurationMs),
              formatDuration(row.p95DurationMs),
            ]),
          }}
        >
          <BarList
            formatValue={formatCount}
            items={data.byCapability.slice(0, 8).map((row) => ({
              id: `${row.kind}:${row.name}`,
              label: <span className="font-mono text-xs">{row.name}</span>,
              value: row.calls,
              adornment: <Badge variant="outline">{KIND_LABEL[row.kind] ?? row.kind}</Badge>,
              detail: `${row.failed} failed · avg ${formatDuration(row.averageDurationMs)} · p95 ${formatDuration(row.p95DurationMs)}`,
            }))}
          />
        </ChartCard>
        <Card className="xl:col-span-3">
          <CardHeader>
            <div className="space-y-1">
              <CardTitle>Recent activity</CardTitle>
              <CardDescription>Latest tool, skill, and subagent calls</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="px-0 pb-2">
            <Table>
              <TableCaption>Recent tool activity</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Capability</TableHead>
                  <TableHead>Agent</TableHead>
                  <TableHead>Outcome</TableHead>
                  <TableHead className="text-right">Duration</TableHead>
                  <TableHead className="text-right">When</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.recent.slice(0, 8).map((row, index) => (
                  <TableRow key={`${row.requestedAt}-${index}`}>
                    <TableCell>
                      <span className="font-mono text-xs">{row.name}</span>{" "}
                      <span className="text-muted-foreground text-xs">{KIND_LABEL[row.kind] ?? row.kind}</span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{row.agentName}</TableCell>
                    <TableCell>
                      {row.outcome === "completed" ? (
                        <Badge variant="success">Completed</Badge>
                      ) : row.outcome === "running" ? (
                        <Badge variant="info">Running</Badge>
                      ) : (
                        <Badge variant="danger">{row.outcome}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right tabular">{formatDuration(row.durationMs)}</TableCell>
                    <TableCell className="whitespace-nowrap text-right text-muted-foreground">{formatRelativeTime(row.requestedAt)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
