"use client";

import {
  AlertTriangleIcon,
  BotIcon,
  CheckCircle2Icon,
  CircleDotIcon,
  CopyXIcon,
  ExternalLinkIcon,
  FileSearchIcon,
  InboxIcon,
  RotateCwIcon,
  SendIcon,
  UploadIcon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { DocumentDetailDto, DocumentEventDto } from "@core/documents/dto";
import type { DocumentEventType } from "@core/documents/model";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton, SourceNotice } from "@/components/ui/feedback";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  formatBytes,
  formatCount,
  formatCurrency,
  formatDateTime,
  formatDuration,
  formatRelativeTime,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import { DocumentStatusBadge } from "./status-badge";

const EVENT_ICONS: Record<DocumentEventType, React.ReactNode> = {
  "document.uploaded": <UploadIcon />,
  "queue.published": <SendIcon />,
  "queue.publish_failed": <XCircleIcon />,
  "delivery.received": <InboxIcon />,
  "delivery.duplicate_skipped": <CopyXIcon />,
  "delivery.lease_held": <CircleDotIcon />,
  "processing.started": <CircleDotIcon />,
  "extraction.completed": <FileSearchIcon />,
  "summary.completed": <BotIcon />,
  "processing.completed": <CheckCircle2Icon />,
  "processing.retry_scheduled": <RotateCwIcon />,
  "processing.failed": <XCircleIcon />,
  "recovery.requested": <RotateCwIcon />,
};

const NEGATIVE_EVENTS = new Set<DocumentEventType>(["queue.publish_failed", "processing.failed"]);
const WARNING_EVENTS = new Set<DocumentEventType>(["processing.retry_scheduled", "delivery.duplicate_skipped", "delivery.lease_held"]);

export function DocumentDetailSheet({
  documentId,
  onOpenChange,
  onRetry,
  retrying,
}: {
  readonly documentId: string | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRetry: (id: string) => void;
  readonly retrying: boolean;
}) {
  const [loaded, setLoaded] = useState<{ readonly id: string; readonly detail: DocumentDetailDto } | null>(null);
  const [failure, setFailure] = useState<{ readonly id: string; readonly message: string } | null>(null);

  useEffect(() => {
    if (documentId === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const response = await fetch(`/api/documents/${documentId}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`Request failed (${response.status})`);
        const next = (await response.json()) as DocumentDetailDto;
        if (cancelled) return;
        setLoaded({ id: documentId, detail: next });
        setFailure(null);
        // Keep following the document while it is still moving through the pipeline.
        if (!["completed", "failed"].includes(next.document.status)) timer = setTimeout(() => void load(), 2_500);
      } catch (cause) {
        if (!cancelled) setFailure({ id: documentId, message: cause instanceof Error ? cause.message : "Request failed" });
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [documentId]);

  // Derived, so switching documents never shows the previous one's data.
  const detail = loaded !== null && loaded.id === documentId ? loaded.detail : null;
  const error = failure !== null && failure.id === documentId ? failure.message : null;
  const document = detail?.document;

  return (
    <Sheet open={documentId !== null} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="truncate">{document?.fileName ?? "Document"}</SheetTitle>
            {document ? <DocumentStatusBadge stalled={document.stalled} status={document.status} /> : null}
          </div>
          <SheetDescription>
            {document ? `#${document.sequence} · ${formatBytes(document.sizeBytes)} · submitted ${formatRelativeTime(document.submittedAt)}` : "Loading…"}
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-7 overflow-y-auto px-6 py-5">
          {error !== null ? <SourceNotice status="error" message={error} /> : null}
          {document === undefined ? (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-40 w-full" />
            </div>
          ) : (
            <>
              <section aria-labelledby="summary-heading" className="space-y-2">
                <h3 id="summary-heading" className="font-medium text-sm">
                  Summary
                </h3>
                {document.summary ? (
                  <p className="rounded-lg border bg-card px-4 py-3 text-sm leading-relaxed">{document.summary}</p>
                ) : document.status === "failed" ? (
                  <SourceNotice status="error" message={`${document.errorCode ?? "Error"}: ${document.errorMessage ?? "Processing failed."}`} />
                ) : (
                  <p className="text-muted-foreground text-sm">The summary appears here when processing completes.</p>
                )}
                {document.summaryDetails?.suspectedPromptInjection ? (
                  <div className="flex items-start gap-2 rounded-lg border border-warning/50 px-3 py-2 text-sm" role="note">
                    <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                    <p>
                      The document contains text addressed to AI systems. It was treated as data and not followed.
                    </p>
                  </div>
                ) : null}
                {document.status === "retrying" && document.errorMessage ? (
                  <div className="flex items-start gap-2 rounded-lg border border-warning/50 border-dashed px-3 py-2 text-sm" role="status">
                    <RotateCwIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
                    <div className="min-w-0">
                      <p className="font-medium">Redelivery scheduled</p>
                      <p className="text-muted-foreground">
                        {document.errorCode}: {document.errorMessage}
                      </p>
                    </div>
                  </div>
                ) : null}
              </section>

              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <a href={`/api/documents/${document.id}/file`} rel="noreferrer" target="_blank">
                    <ExternalLinkIcon />
                    Open PDF
                  </a>
                </Button>
                {document.recoverable ? (
                  <Button disabled={retrying} onClick={() => onRetry(document.id)} size="sm">
                    <RotateCwIcon />
                    Retry processing
                  </Button>
                ) : null}
              </div>

              <section aria-labelledby="details-heading" className="space-y-3">
                <h3 id="details-heading" className="font-medium text-sm">
                  Details
                </h3>
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                  <Field label="Document type" value={document.summaryDetails?.documentType} />
                  <Field label="Language" value={document.summaryDetails?.language} />
                  <Field label="Confidence" value={document.summaryDetails?.confidence} />
                  <Field label="Content" value={document.summaryDetails?.contentSufficiency} />
                  <Field
                    label="Pages"
                    value={document.pageCount === null ? undefined : `${document.pageCount}${document.textTruncated ? " (text truncated)" : ""}`}
                  />
                  <Field
                    label="Extracted text"
                    value={document.extractedCharacters === null ? undefined : `${formatCount(document.extractedCharacters)} characters`}
                  />
                  <Field label="Model" value={document.modelId ?? undefined} mono />
                  <Field
                    label="Tokens"
                    value={document.inputTokens === null ? undefined : `${formatCount(document.inputTokens)} in · ${formatCount(document.outputTokens)} out`}
                  />
                  <Field label="Reported cost" value={document.costUsd === null ? undefined : formatCurrency(document.costUsd)} />
                  <Field label="Agent session" value={document.agentSessionId ?? undefined} mono />
                  <Field label="Queue" value={document.queueTransport === "vercel-queues" ? "Vercel Queues" : document.queueTransport === "local" ? "Local dispatcher" : undefined} />
                  <Field label="Deliveries · attempts" value={`${document.deliveryCount} · ${document.attemptCount} (generation ${document.generation})`} />
                  <Field label="Processing time" value={formatDuration(document.processingDurationMs)} />
                  <Field label="End to end" value={formatDuration(document.endToEndDurationMs)} />
                </dl>
                {document.summaryDetails && document.summaryDetails.keyTopics.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {document.summaryDetails.keyTopics.map((topic) => (
                      <Badge key={topic} variant="neutral">
                        {topic}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </section>

              <section aria-labelledby="timeline-heading" className="space-y-3">
                <h3 id="timeline-heading" className="font-medium text-sm">
                  Lifecycle
                </h3>
                <ol className="space-y-2">
                  {detail?.events.map((event) => <TimelineEvent key={event.id} event={event} />)}
                </ol>
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Field({ label, value, mono = false }: { readonly label: string; readonly value: string | undefined; readonly mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className={cn("truncate font-medium", mono ? "font-mono text-xs" : "first-letter:uppercase")} title={value}>
        {value ?? "—"}
      </dd>
    </div>
  );
}

function TimelineEvent({ event }: { readonly event: DocumentEventDto }) {
  return (
    <li className="flex items-start gap-3 text-sm">
      <span
        className={cn(
          "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border bg-card [&_svg]:size-3.5",
          NEGATIVE_EVENTS.has(event.type) && "text-danger",
          WARNING_EVENTS.has(event.type) && "text-warning-foreground",
          event.type === "processing.completed" && "text-success",
        )}
        aria-hidden="true"
      >
        {EVENT_ICONS[event.type]}
      </span>
      <div className="min-w-0 flex-1">
        <p className="leading-snug">{event.message ?? event.type}</p>
        <p className="text-muted-foreground text-xs">
          {formatDateTime(event.occurredAt)}
          {event.deliveryCount !== null ? ` · delivery ${event.deliveryCount}` : ""}
        </p>
      </div>
    </li>
  );
}
