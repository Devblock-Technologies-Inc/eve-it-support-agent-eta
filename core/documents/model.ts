import type { DocumentErrorCode } from "../shared/errors";

/**
 * Document lifecycle:
 *
 *   uploaded ──publish──▶ queued ──claim──▶ processing ──▶ completed
 *       │                   ▲                  │
 *       │ publish failed    │ redelivery       ├──▶ retrying ──claim──▶ processing …
 *       ▼                   │                  │
 *   (stays uploaded) ───────┘                  └──▶ failed ──manual retry──▶ uploaded (generation + 1)
 *
 * `generation` increments on every manual recovery so messages from an earlier attempt
 * can never overwrite the outcome of a newer one.
 */
export const DOCUMENT_STATUSES = [
  "uploaded",
  "queued",
  "processing",
  "retrying",
  "completed",
  "failed",
] as const;

export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export type StorageDriverName = "vercel-blob" | "local";
export type QueueTransport = "vercel-queues" | "local";

export interface DocumentSummaryDetails {
  readonly documentType: string;
  readonly keyTopics: readonly string[];
  readonly language: string;
  readonly confidence: "high" | "medium" | "low";
  readonly contentSufficiency: "sufficient" | "limited" | "insufficient";
  readonly suspectedPromptInjection: boolean;
  readonly wordCount: number;
}

export interface DocumentRecord {
  readonly id: string;
  readonly workspaceId: string;
  readonly sequence: number;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly storageDriver: StorageDriverName;
  readonly blobPathname: string;
  readonly status: DocumentStatus;
  readonly generation: number;
  readonly idempotencyKey: string;
  readonly queueTransport: QueueTransport | null;
  readonly queueMessageId: string | null;
  readonly deliveryCount: number;
  readonly attemptCount: number;
  readonly leaseExpiresAt: Date | null;
  readonly pageCount: number | null;
  readonly extractedCharacters: number | null;
  readonly textTruncated: boolean | null;
  readonly summary: string | null;
  readonly summaryDetails: DocumentSummaryDetails | null;
  readonly modelId: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costUsd: number | null;
  readonly agentSessionId: string | null;
  readonly errorCode: DocumentErrorCode | null;
  readonly errorMessage: string | null;
  readonly errorRetryable: boolean | null;
  readonly uploadedAt: Date;
  readonly submittedAt: Date;
  readonly queuedAt: Date | null;
  readonly firstProcessingStartedAt: Date | null;
  readonly processingStartedAt: Date | null;
  readonly completedAt: Date | null;
  readonly failedAt: Date | null;
  readonly updatedAt: Date;
}

export const DOCUMENT_EVENT_TYPES = [
  "document.uploaded",
  "queue.published",
  "queue.publish_failed",
  "delivery.received",
  "delivery.duplicate_skipped",
  "delivery.lease_held",
  "processing.started",
  "extraction.completed",
  "summary.completed",
  "processing.completed",
  "processing.retry_scheduled",
  "processing.failed",
  "recovery.requested",
] as const;

export type DocumentEventType = (typeof DOCUMENT_EVENT_TYPES)[number];

export interface DocumentEvent {
  readonly id: number;
  readonly documentId: string;
  readonly type: DocumentEventType;
  readonly occurredAt: Date;
  readonly generation: number | null;
  readonly deliveryCount: number | null;
  readonly message: string | null;
  readonly data: Readonly<Record<string, unknown>> | null;
}

export interface NewDocumentEvent {
  readonly documentId: string;
  readonly type: DocumentEventType;
  readonly generation?: number;
  readonly deliveryCount?: number;
  readonly message?: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

/** The terminal states a user can act on. */
export function isTerminal(status: DocumentStatus): boolean {
  return status === "completed" || status === "failed";
}

/** A non-terminal document untouched for this long, with no live lease, is stalled. */
export const STALL_THRESHOLD_MS = 15 * 60 * 1000;

/**
 * Detects work that will not finish on its own: for example a message that expired after
 * its delivery budget, or a consumer that crashed after its lease lapsed.
 */
export function isStalled(
  record: Pick<DocumentRecord, "status" | "updatedAt" | "leaseExpiresAt">,
  now: Date = new Date(),
): boolean {
  if (isTerminal(record.status)) return false;
  if (record.leaseExpiresAt !== null && record.leaseExpiresAt.getTime() > now.getTime()) return false;
  return now.getTime() - record.updatedAt.getTime() > STALL_THRESHOLD_MS;
}

/** Whether an operator can request reprocessing (mirrors the SQL in `requestRecovery`). */
export function isRecoverable(
  record: Pick<DocumentRecord, "status" | "updatedAt" | "leaseExpiresAt" | "errorCode">,
  now: Date = new Date(),
): boolean {
  if (record.status === "failed") return true;
  if (record.status === "uploaded" && record.errorCode === "QUEUE_PUBLISH_FAILED") return true;
  return isStalled(record, now);
}

export function processingDurationMs(record: DocumentRecord): number | null {
  if (record.completedAt === null || record.firstProcessingStartedAt === null) return null;
  return record.completedAt.getTime() - record.firstProcessingStartedAt.getTime();
}

export function endToEndDurationMs(record: DocumentRecord): number | null {
  const end = record.completedAt ?? record.failedAt;
  if (end === null) return null;
  return end.getTime() - record.submittedAt.getTime();
}
