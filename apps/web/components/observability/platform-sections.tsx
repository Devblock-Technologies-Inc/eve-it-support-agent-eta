"use client";

import { ArrowRightIcon, ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import type { DeploymentActivity, ObservabilitySnapshot, Section } from "@core/observability/types";
import { PipelineStats, PipelineThroughput } from "@/components/documents/pipeline-overview";
import { SourceBadge } from "@/components/platform/source-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { formatCount, formatDuration, formatRelativeTime } from "@/lib/format";
import { DashboardSection, SectionGate } from "./section";

export function PipelineSection({ snapshot }: { readonly snapshot: ObservabilitySnapshot }) {
  const section = snapshot.pipeline;
  return (
    <DashboardSection
      id="pipeline"
      title="Document processing and queues"
      description="Application-level view of the PDF pipeline: backlog, active jobs, throughput, and redeliveries, derived from processing records."
      source={section.source}
      provenance={section.provenance}
      actions={
        <Button asChild size="sm" variant="outline">
          <Link href="/documents">
            Open Document Processing
            <ArrowRightIcon />
          </Link>
        </Button>
      }
    >
      <SectionGate section={section}>
        {(data) => (
          <div className="space-y-4">
            <PipelineStats metrics={data.metrics} queue={data.queue} />
            <PipelineThroughput metrics={data.metrics} queue={data.queue} />
          </div>
        )}
      </SectionGate>
    </DashboardSection>
  );
}

export function InfrastructureSection({ snapshot }: { readonly snapshot: ObservabilitySnapshot }) {
  const { deployments, links, linksAreGeneric } = snapshot.infrastructure;
  return (
    <DashboardSection
      id="infrastructure"
      title="Vercel infrastructure"
      description="Hosting and runtime telemetry. Deployments come from the documented REST API; function, CDN, queue, Blob, and workflow metrics live in Vercel Observability."
      source={deployments.source}
      provenance={deployments.provenance}
    >
      <div className="grid gap-4 xl:grid-cols-3">
        <DeploymentsCard section={deployments} />
        <Card className="xl:col-span-2">
          <CardHeader>
            <div className="space-y-1">
              <CardTitle>Available in Vercel Observability</CardTitle>
              <CardDescription>
                These metrics have no documented REST API (programmatic access is via <code className="font-mono text-xs">vercel metrics</code> with
                Observability Plus), so the app links to them instead of scraping the dashboard.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-3 sm:grid-cols-2">
              {links.map((link) => (
                <li key={link.id} className="flex flex-col gap-2 rounded-lg border p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-medium text-sm">{link.label}</p>
                    <Button asChild className="-mt-1 -mr-1 shrink-0" size="icon-xs" variant="ghost">
                      <a aria-label={`Open ${link.label} in the Vercel dashboard`} href={link.href} rel="noreferrer" target="_blank">
                        <ExternalLinkIcon />
                      </a>
                    </Button>
                  </div>
                  <p className="text-muted-foreground text-xs leading-relaxed">{link.description}</p>
                  <div className="mt-auto flex flex-wrap gap-1">
                    {link.metrics.map((metric) => (
                      <Badge key={metric} variant="neutral" className="font-normal">
                        {metric}
                      </Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            {linksAreGeneric ? (
              <p className="mt-3 text-muted-foreground text-xs">
                Set VERCEL_TEAM_SLUG and VERCEL_PROJECT_NAME to link straight to this project&apos;s Observability tabs.
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </DashboardSection>
  );
}

function DeploymentsCard({ section }: { readonly section: Section<DeploymentActivity> }) {
  return (
    <Card>
      <CardHeader>
        <div className="space-y-1">
          <CardTitle>Build activity</CardTitle>
          <CardDescription>Deployments created in this range</CardDescription>
        </div>
        <SourceBadge source={section.source} provenance={section.provenance} />
      </CardHeader>
      <CardContent>
        <SectionGate section={section}>
          {(data) => (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Deployments" value={formatCount(data.total)} hint={`${data.ready} ready · ${data.failed} failed`} />
                <Stat label="Avg build" value={formatDuration(data.averageBuildSeconds === null ? null : data.averageBuildSeconds * 1000)} />
              </div>
              <ul className="space-y-2">
                {data.recent.map((deployment) => (
                  <li key={deployment.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2">
                      <Badge variant={deployment.state === "READY" ? "success" : deployment.state === "ERROR" ? "danger" : "info"}>
                        {deployment.state.toLowerCase()}
                      </Badge>
                      <span className="truncate text-muted-foreground">{deployment.target ?? "preview"}</span>
                    </span>
                    <span className="shrink-0 text-muted-foreground text-xs">
                      {deployment.buildSeconds !== null ? `${Math.round(deployment.buildSeconds)}s · ` : ""}
                      {formatRelativeTime(deployment.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </SectionGate>
      </CardContent>
    </Card>
  );
}
