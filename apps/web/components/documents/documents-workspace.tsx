"use client";

import { ArrowRightIcon, BotIcon, DatabaseIcon, HardDriveIcon, LayersIcon, RefreshCwIcon, UploadIcon } from "lucide-react";
import { useCallback, useState } from "react";
import type { ApiErrorDto, DocumentDto, DocumentsOverviewDto } from "@core/documents/dto";
import { PageHeader } from "@/components/shell/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCount, formatRelativeTime } from "@/lib/format";
import { usePolling } from "@/lib/use-polling";
import { cn } from "@/lib/utils";
import { DocumentDetailSheet } from "./document-detail-sheet";
import { DocumentHistory } from "./document-history";
import { PipelineStats, PipelineThroughput } from "./pipeline-overview";
import { UploadDropzone, type UploadConfig } from "./upload-dropzone";

/** Fast polling while documents are in flight, slow when the pipeline is idle. */
function pollingInterval(data: DocumentsOverviewDto): number {
  const active = data.documents.some((document) => !["completed", "failed"].includes(document.status) && !document.stalled);
  return active ? 2_500 : 15_000;
}

export function DocumentsWorkspace({
  initial,
  upload,
}: {
  readonly initial: DocumentsOverviewDto;
  readonly upload: UploadConfig;
}) {
  const { data, error, isRefreshing, lastUpdated, refresh } = usePolling<DocumentsOverviewDto>("/api/documents", {
    initialData: initial,
    intervalMs: pollingInterval,
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<ReadonlySet<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);

  const onRegistered = useCallback((_document: DocumentDto) => {
    void refresh();
  }, [refresh]);

  const retry = useCallback(
    async (id: string) => {
      setActionError(null);
      setRetrying((current) => new Set(current).add(id));
      try {
        const response = await fetch(`/api/documents/${id}/retry`, { method: "POST" });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as ApiErrorDto | null;
          throw new Error(body?.error.message ?? `Retry failed (${response.status})`);
        }
        await refresh();
      } catch (cause) {
        setActionError(cause instanceof Error ? cause.message : "Retry failed");
      } finally {
        setRetrying((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    },
    [refresh],
  );

  const { metrics, queue } = data;

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <PageHeader
        eyebrow="Pipelines"
        title="Document Processing"
        description="Upload PDFs to private Vercel Blob storage. A Vercel Queues consumer extracts their text and the eve document agent writes a one-paragraph summary."
        actions={
          <>
            <Badge variant={upload.mode === "local" ? "warning" : "info"}>
              <HardDriveIcon />
              {upload.mode === "local" ? "Local storage (dev fallback)" : "Vercel Blob · private"}
            </Badge>
            <Badge variant={queue.transport === "local" ? "warning" : "info"}>
              <LayersIcon />
              {queue.transport === "local" ? "Local dispatcher (dev fallback)" : "Vercel Queues"}
            </Badge>
          </>
        }
      />

      <div className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-2">
          <CardHeader>
            <div className="space-y-1">
              <CardTitle>Submit documents</CardTitle>
              <CardDescription>Files go straight from your browser to storage; the server then verifies each one.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <UploadDropzone config={upload} onRegistered={onRegistered} />
          </CardContent>
        </Card>
        <LifecycleCard data={data} />
      </div>

      <section aria-labelledby="pipeline-metrics" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="pipeline-metrics" className="font-semibold text-lg tracking-tight">
            Pipeline
          </h2>
          <div className="flex items-center gap-2 text-muted-foreground text-xs">
            <span aria-live="polite">Updated {formatRelativeTime(new Date(lastUpdated).toISOString())}</span>
            <Button aria-label="Refresh now" disabled={isRefreshing} onClick={() => void refresh()} size="icon-xs" variant="ghost">
              <RefreshCwIcon className={cn(isRefreshing && "motion-safe:animate-spin")} />
            </Button>
          </div>
        </div>
        {error !== null ? (
          <p className="text-danger-foreground text-sm" role="alert">
            Refresh failed: {error}. Showing the last loaded data.
          </p>
        ) : null}
        {actionError !== null ? (
          <p className="text-danger-foreground text-sm" role="alert">
            {actionError}
          </p>
        ) : null}
        <PipelineStats metrics={metrics} queue={queue} />
        <PipelineThroughput metrics={metrics} queue={queue} />
      </section>

      <DocumentHistory documents={data.documents} onInspect={setSelected} onRetry={(id) => void retry(id)} retrying={retrying} />

      <DocumentDetailSheet
        documentId={selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        onRetry={(id) => void retry(id)}
        retrying={selected !== null && retrying.has(selected)}
      />
    </div>
  );
}

function LifecycleCard({ data }: { readonly data: DocumentsOverviewDto }) {
  const { totals } = data.metrics;
  const stages = [
    { icon: <UploadIcon />, label: "Uploaded", detail: "Private Blob", count: totals.submitted, caption: "submitted in total" },
    { icon: <LayersIcon />, label: "Queued", detail: "Vercel Queues", count: totals.pending + totals.retrying, caption: "waiting or retrying" },
    { icon: <BotIcon />, label: "Processing", detail: "Consumer + eve agent", count: totals.processing, caption: "in flight now" },
    { icon: <DatabaseIcon />, label: "Summarized", detail: "Persisted in Postgres", count: totals.completed, caption: "completed" },
  ];
  return (
    <Card className="xl:col-span-3">
      <CardHeader>
        <div className="space-y-1">
          <CardTitle>How a document flows</CardTitle>
          <CardDescription>
            Messages carry IDs only, never file contents. Every step is idempotent, so redelivered messages are safe.
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <ol className="grid gap-3 sm:grid-cols-4">
          {stages.map((stage, index) => (
            <li key={stage.label} className="relative rounded-lg border bg-background p-3">
              <div className="flex items-center gap-2 text-muted-foreground text-xs [&_svg]:size-3.5">
                {stage.icon}
                <span>Step {index + 1}</span>
              </div>
              <p className="mt-2 font-medium text-sm">{stage.label}</p>
              <p className="text-muted-foreground text-xs">{stage.detail}</p>
              <p className="mt-2 font-semibold text-xl tracking-tight">{formatCount(stage.count)}</p>
              <p className="text-muted-foreground text-[11px]">{stage.caption}</p>
              {index < stages.length - 1 ? (
                <ArrowRightIcon
                  aria-hidden="true"
                  className="absolute top-1/2 -right-2.5 hidden size-4 -translate-y-1/2 rounded-full bg-background text-muted-foreground sm:block"
                />
              ) : null}
            </li>
          ))}
        </ol>
        <ul className="grid gap-2 text-muted-foreground text-xs sm:grid-cols-2">
          <li>• Server re-checks size and the %PDF- signature; anything else is deleted.</li>
          <li>• Text is extracted in application code; the model only summarizes.</li>
          <li>• Document text is fenced as untrusted data; the agent has no tools.</li>
          <li>• Failures retry with backoff; exhausted documents can be retried manually.</li>
        </ul>
      </CardContent>
    </Card>
  );
}
