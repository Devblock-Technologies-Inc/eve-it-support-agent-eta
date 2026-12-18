import type { DocumentErrorCode } from "../shared/errors";
import type {
  DocumentEvent,
  DocumentRecord,
  DocumentSummaryDetails,
  NewDocumentEvent,
  QueueTransport,
  StorageDriverName,
} from "./model";

export interface NewDocument {
  readonly id: string;
  readonly workspaceId: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  readonly storageDriver: StorageDriverName;
  readonly blobPathname: string;
  readonly uploadedAt: Date;
}

export interface DocumentLease {
  readonly owner: string;
  readonly seconds: number;
  readonly deliveryCount: number;
  readonly messageId: string | null;
}

/** Why a delivery could or could not take ownership of a document. */
export type ClaimResult =
  | { readonly kind: "claimed"; readonly record: DocumentRecord }
  | { readonly kind: "not_found" }
  | { readonly kind: "stale_generation"; readonly record: DocumentRecord }
  | { readonly kind: "already_completed"; readonly record: DocumentRecord }
  | { readonly kind: "already_failed"; readonly record: DocumentRecord }
  | { readonly kind: "lease_held"; readonly record: DocumentRecord; readonly retryAfterSeconds: number };

export interface FailureDetails {
  readonly code: DocumentErrorCode;
  readonly message: string;
  readonly retryable: boolean;
}

export interface CompletionDetails {
  readonly summary: string;
  readonly summaryDetails: DocumentSummaryDetails;
  readonly pageCount: number;
  readonly extractedCharacters: number;
  readonly textTruncated: boolean;
  readonly modelId: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly costUsd: number | null;
  readonly agentSessionId: string;
}

export interface PipelineTotals {
  readonly submitted: number;
  readonly pending: number;
  readonly processing: number;
  readonly retrying: number;
  readonly completed: number;
  readonly failed: number;
}

export interface PipelineMetrics {
  readonly totals: PipelineTotals;
  /** Processing documents whose lease is still live: work actually in flight. */
  readonly activeJobs: number;
  /** Published but not finished (uploaded + queued + retrying): application-level backlog. */
  readonly backlog: number;
  readonly averageProcessingMs: number | null;
  readonly p95ProcessingMs: number | null;
  readonly averageQueueWaitMs: number | null;
  readonly averageEndToEndMs: number | null;
  readonly storageBytes: number;
  /** Deliveries beyond the first, summed across documents. */
  readonly redeliveries: number;
  readonly retriesScheduled: number;
  readonly duplicateDeliveriesSkipped: number;
  readonly completedLastHour: number;
  readonly completedLast24Hours: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
  /** Completions per bucket over the trailing hour, oldest first. */
  readonly throughput: readonly { readonly bucketStart: string; readonly completed: number }[];
  readonly bucketMinutes: number;
  readonly oldestPendingAt: Date | null;
}

export interface DocumentRepository {
  /** Creates the record, or returns the existing one for the same Blob pathname (idempotent). */
  insertUploaded(document: NewDocument): Promise<{ readonly record: DocumentRecord; readonly created: boolean }>;
  markQueued(
    id: string,
    generation: number,
    publish: { readonly transport: QueueTransport; readonly messageId: string | null },
  ): Promise<void>;
  markPublishFailed(id: string, generation: number, failure: FailureDetails): Promise<void>;
  claim(id: string, generation: number, lease: DocumentLease): Promise<ClaimResult>;
  renewLease(id: string, owner: string, seconds: number): Promise<boolean>;
  recordExtraction(
    id: string,
    owner: string,
    extraction: { readonly pageCount: number; readonly extractedCharacters: number; readonly textTruncated: boolean },
  ): Promise<void>;
  complete(id: string, owner: string, completion: CompletionDetails): Promise<boolean>;
  scheduleRetry(id: string, owner: string, failure: FailureDetails): Promise<boolean>;
  fail(id: string, owner: string, failure: FailureDetails): Promise<boolean>;
  /** Manual recovery: bumps the generation and returns the record ready to republish. */
  requestRecovery(workspaceId: string, id: string): Promise<DocumentRecord | null>;
  appendEvent(event: NewDocumentEvent): Promise<void>;
  findById(id: string): Promise<DocumentRecord | null>;
  getForWorkspace(workspaceId: string, id: string): Promise<DocumentRecord | null>;
  listForWorkspace(workspaceId: string, options: { readonly limit: number }): Promise<readonly DocumentRecord[]>;
  listEvents(documentId: string): Promise<readonly DocumentEvent[]>;
  pipelineMetrics(workspaceId: string, now?: Date): Promise<PipelineMetrics>;
}
