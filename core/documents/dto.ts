import {
  endToEndDurationMs,
  isRecoverable,
  isStalled,
  processingDurationMs,
  type DocumentEvent,
  type DocumentEventType,
  type DocumentRecord,
  type DocumentStatus,
  type DocumentSummaryDetails,
} from "./model";
import type { PipelineMetrics } from "./repository";

/**
 * JSON shapes returned by the document API routes. Client Components import these types
 * only (type imports are erased), never the server modules that produce them.
 */
export interface DocumentDto {
  readonly id: string;
  readonly sequence: number;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly status: DocumentStatus;
  readonly generation: number;
  readonly storageDriver: string;
  readonly queueTransport: string | null;
  readonly deliveryCount: number;
  readonly attemptCount: number;
  readonly retries: number;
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
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly errorRetryable: boolean | null;
  readonly uploadedAt: string;
  readonly submittedAt: string;
  readonly queuedAt: string | null;
  readonly processingStartedAt: string | null;
  readonly completedAt: string | null;
  readonly failedAt: string | null;
  readonly updatedAt: string;
  readonly processingDurationMs: number | null;
  readonly endToEndDurationMs: number | null;
  readonly stalled: boolean;
  readonly recoverable: boolean;
}

export interface DocumentEventDto {
  readonly id: number;
  readonly type: DocumentEventType;
  readonly occurredAt: string;
  readonly generation: number | null;
  readonly deliveryCount: number | null;
  readonly message: string | null;
  readonly data: Readonly<Record<string, unknown>> | null;
}

export interface PipelineMetricsDto extends Omit<PipelineMetrics, "oldestPendingAt"> {
  readonly oldestPendingAt: string | null;
}

export interface QueueSettingsDto {
  readonly topic: string;
  readonly transport: "vercel-queues" | "local";
  readonly maxConcurrency: number;
  readonly maxDeliveries: number;
  readonly retryAfterSeconds: number;
  readonly visibilityTimeoutSeconds: number;
}

export interface DocumentsOverviewDto {
  readonly documents: readonly DocumentDto[];
  readonly metrics: PipelineMetricsDto;
  readonly queue: QueueSettingsDto;
  readonly generatedAt: string;
}

export interface DocumentDetailDto {
  readonly document: DocumentDto;
  readonly events: readonly DocumentEventDto[];
}

export interface ApiErrorDto {
  readonly error: { readonly code: string; readonly message: string };
}

const iso = (date: Date | null): string | null => (date === null ? null : date.toISOString());

export function toDocumentDto(record: DocumentRecord, now: Date = new Date()): DocumentDto {
  return {
    id: record.id,
    sequence: record.sequence,
    fileName: record.fileName,
    sizeBytes: record.sizeBytes,
    status: record.status,
    generation: record.generation,
    storageDriver: record.storageDriver,
    queueTransport: record.queueTransport,
    deliveryCount: record.deliveryCount,
    attemptCount: record.attemptCount,
    retries: Math.max(0, record.deliveryCount - 1),
    pageCount: record.pageCount,
    extractedCharacters: record.extractedCharacters,
    textTruncated: record.textTruncated,
    summary: record.summary,
    summaryDetails: record.summaryDetails,
    modelId: record.modelId,
    inputTokens: record.inputTokens,
    outputTokens: record.outputTokens,
    costUsd: record.costUsd,
    agentSessionId: record.agentSessionId,
    errorCode: record.errorCode,
    errorMessage: record.errorMessage,
    errorRetryable: record.errorRetryable,
    uploadedAt: record.uploadedAt.toISOString(),
    submittedAt: record.submittedAt.toISOString(),
    queuedAt: iso(record.queuedAt),
    processingStartedAt: iso(record.firstProcessingStartedAt),
    completedAt: iso(record.completedAt),
    failedAt: iso(record.failedAt),
    updatedAt: record.updatedAt.toISOString(),
    processingDurationMs: processingDurationMs(record),
    endToEndDurationMs: endToEndDurationMs(record),
    stalled: isStalled(record, now),
    recoverable: isRecoverable(record, now),
  };
}

export function toDocumentEventDto(event: DocumentEvent): DocumentEventDto {
  return {
    id: event.id,
    type: event.type,
    occurredAt: event.occurredAt.toISOString(),
    generation: event.generation,
    deliveryCount: event.deliveryCount,
    message: event.message,
    data: event.data,
  };
}

export function toPipelineMetricsDto(metrics: PipelineMetrics): PipelineMetricsDto {
  return { ...metrics, oldestPendingAt: iso(metrics.oldestPendingAt) };
}
