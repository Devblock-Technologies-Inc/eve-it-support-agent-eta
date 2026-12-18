import { randomUUID } from "node:crypto";
import type { Principal } from "../auth/principal";
import { DOCUMENT_PROCESSING_TOPIC } from "../queue/config";
import { createDocumentMessage, parseDocumentMessage } from "../queue/message";
import type { DeliveryInfo, DocumentQueuePublisher } from "../queue/publisher";
import { hasDeliveriesLeft, retryDelaySeconds, type DeliveryOutcome } from "../queue/retry-policy";
import {
  DocumentProcessingError,
  InputValidationError,
  NotFoundError,
  describeError,
} from "../shared/errors";
import { log } from "../shared/logger";
import { parseDocumentPathname, type DocumentStorage } from "../storage/types";
import type { DocumentSummarizer } from "../summarizer/eve-summarizer";
import { withSpan } from "../telemetry/tracing";
import type { DocumentEvent, DocumentRecord } from "./model";
import { boundTextForModel, extractPdfText, inspectPdfHeader, validatePdfBytes } from "./pdf";
import type { DocumentRepository, FailureDetails, PipelineMetrics } from "./repository";

export interface ProcessingSettings {
  readonly maxBytes: number;
  readonly maxPages: number;
  readonly maxPromptCharacters: number;
  /** Deliveries allowed before a retryable failure becomes terminal (matches the trigger's `maxDeliveries`). */
  readonly maxDeliveries: number;
  readonly leaseSeconds: number;
  readonly leaseRenewIntervalMs: number;
}

export interface DocumentServices {
  readonly repository: DocumentRepository;
  readonly storage: DocumentStorage;
  readonly queue: DocumentQueuePublisher;
  readonly summarizer: DocumentSummarizer;
  readonly settings: ProcessingSettings;
}

const SIGNATURE_PROBE_BYTES = 1024;

// ---------------------------------------------------------------------------
// Registration (producer side)
// ---------------------------------------------------------------------------

export interface RegisterUploadInput {
  readonly pathname: string;
  readonly fileName: string;
}

/**
 * Registers a file the browser uploaded directly to storage, then publishes it.
 *
 * Idempotent: the browser and the Blob `onUploadCompleted` webhook may both register the
 * same upload; the unique Blob pathname makes the second call return the first record.
 * The server never trusts the browser's claims: it checks the stored object's real size
 * and its first bytes for the PDF signature, and deletes anything that isn't a PDF.
 */
export async function registerUploadedDocument(
  services: DocumentServices,
  principal: Principal,
  input: RegisterUploadInput,
): Promise<DocumentRecord> {
  const parsed = parseDocumentPathname(input.pathname);
  if (parsed === null || parsed.workspaceId !== principal.workspaceId) {
    throw new InputValidationError("INVALID_PATHNAME", "The upload pathname is not valid for this workspace.");
  }

  const existing = await services.repository.findById(parsed.documentId);
  if (existing !== null) {
    if (existing.workspaceId !== principal.workspaceId || existing.blobPathname !== input.pathname) {
      throw new InputValidationError("INVALID_PATHNAME", "The upload pathname is not valid for this workspace.");
    }
    return existing;
  }

  const stored = await services.storage.stat(input.pathname);
  if (stored === null) {
    throw new InputValidationError("UPLOAD_NOT_FOUND", "The uploaded file was not found in storage.", 422);
  }
  if (stored.sizeBytes === 0) {
    await services.storage.delete(input.pathname);
    throw new InputValidationError("FILE_EMPTY", "The file is empty.", 422);
  }
  if (stored.sizeBytes > services.settings.maxBytes) {
    await services.storage.delete(input.pathname);
    throw new InputValidationError(
      "FILE_TOO_LARGE",
      `The file exceeds the ${Math.round(services.settings.maxBytes / (1024 * 1024))} MB limit.`,
      413,
    );
  }

  const head = await services.storage.readHead(input.pathname, SIGNATURE_PROBE_BYTES);
  const header = inspectPdfHeader(head);
  if (header === null) {
    await services.storage.delete(input.pathname);
    throw new InputValidationError(
      "NOT_A_PDF",
      "The file content is not a PDF. Its name or declared type said otherwise, so it was deleted.",
      415,
    );
  }

  const { record, created } = await services.repository.insertUploaded({
    id: parsed.documentId,
    workspaceId: principal.workspaceId,
    fileName: sanitizeDisplayName(input.fileName, parsed.safeFileName),
    sizeBytes: stored.sizeBytes,
    contentType: "application/pdf",
    storageDriver: services.storage.driver,
    blobPathname: input.pathname,
    uploadedAt: stored.uploadedAt,
  });

  if (created) {
    await services.repository.appendEvent({
      documentId: record.id,
      type: "document.uploaded",
      generation: record.generation,
      message: `Stored privately in ${services.storage.driver === "vercel-blob" ? "Vercel Blob" : "local development storage"}`,
      data: { sizeBytes: record.sizeBytes, pdfVersion: header.version, storageDriver: record.storageDriver },
    });
    log("info", "document.registered", {
      documentId: record.id,
      sequence: record.sequence,
      sizeBytes: record.sizeBytes,
    });
    await publishDocument(services, record);
  }

  return (await services.repository.findById(record.id)) ?? record;
}

async function publishDocument(services: DocumentServices, record: DocumentRecord): Promise<void> {
  const message = createDocumentMessage(record);
  try {
    const { messageId } = await withSpan(
      "document.queue.publish",
      { "document.id": record.id, "queue.topic": DOCUMENT_PROCESSING_TOPIC, "queue.transport": services.queue.transport },
      () => services.queue.publish(message),
    );
    await services.repository.markQueued(record.id, record.generation, {
      transport: services.queue.transport,
      messageId,
    });
    await services.repository.appendEvent({
      documentId: record.id,
      type: "queue.published",
      generation: record.generation,
      message:
        services.queue.transport === "vercel-queues"
          ? `Published to Vercel Queues topic "${DOCUMENT_PROCESSING_TOPIC}"`
          : "Published to the local development dispatcher",
      data: { messageId, idempotencyKey: message.idempotencyKey, sequence: record.sequence },
    });
  } catch (error) {
    const failure: FailureDetails = {
      code: "QUEUE_PUBLISH_FAILED",
      message: `The processing message could not be published: ${describeError(error)}`,
      retryable: true,
    };
    log("error", "document.publish_failed", { documentId: record.id, error: describeError(error) });
    await services.repository.markPublishFailed(record.id, record.generation, failure);
    await services.repository.appendEvent({
      documentId: record.id,
      type: "queue.publish_failed",
      generation: record.generation,
      message: failure.message,
    });
  }
}

// ---------------------------------------------------------------------------
// Processing (consumer side)
// ---------------------------------------------------------------------------

/**
 * Processes one delivery of a document message. Transport-agnostic: the Vercel Queues
 * consumer route and the local dispatcher both call this and translate the outcome.
 *
 * Correctness under at-least-once delivery comes from the database, not the queue:
 * - a conditional `claim` (status + generation + lease) lets exactly one delivery work on
 *   a document at a time and turns duplicates into acknowledged no-ops;
 * - every state transition after the claim is guarded by the lease owner, so a delivery
 *   that lost its lease can never overwrite a newer result;
 * - the generation number fences off messages from before a manual recovery.
 */
export async function processDocumentDelivery(
  services: DocumentServices,
  rawMessage: unknown,
  delivery: DeliveryInfo,
): Promise<DeliveryOutcome> {
  const parsed = parseDocumentMessage(rawMessage);
  if (!parsed.ok) {
    log("warn", "document.delivery.invalid_message", { messageId: delivery.messageId, reason: parsed.reason });
    return { kind: "skipped", reason: "invalid_message" };
  }
  const message = parsed.message;
  const { repository, settings } = services;
  const owner = `${delivery.messageId ?? "message"}#${delivery.deliveryCount}#${randomUUID().slice(0, 8)}`;

  const claim = await repository.claim(message.documentId, message.generation, {
    owner,
    seconds: settings.leaseSeconds,
    deliveryCount: delivery.deliveryCount,
    messageId: delivery.messageId,
  });

  if (claim.kind !== "claimed") {
    if (claim.kind === "not_found") return { kind: "skipped", reason: "not_found", documentId: message.documentId };
    if (claim.kind === "lease_held") {
      await repository.appendEvent({
        documentId: message.documentId,
        type: "delivery.lease_held",
        generation: message.generation,
        deliveryCount: delivery.deliveryCount,
        message: `Another delivery holds the lease; redelivering in ${claim.retryAfterSeconds}s`,
      });
      return {
        kind: "retry",
        documentId: message.documentId,
        afterSeconds: claim.retryAfterSeconds,
        code: "LEASE_HELD",
        message: "Another delivery is processing this document.",
      };
    }
    const reason = claim.kind;
    await repository.appendEvent({
      documentId: message.documentId,
      type: "delivery.duplicate_skipped",
      generation: message.generation,
      deliveryCount: delivery.deliveryCount,
      message: DUPLICATE_MESSAGES[reason],
      data: { messageId: delivery.messageId, transport: delivery.transport },
    });
    log("info", "document.delivery.skipped", { documentId: message.documentId, reason });
    return { kind: "skipped", reason, documentId: message.documentId };
  }

  const record = claim.record;
  await repository.appendEvent({
    documentId: record.id,
    type: "delivery.received",
    generation: record.generation,
    deliveryCount: delivery.deliveryCount,
    message:
      delivery.deliveryCount > 1
        ? `Redelivery #${delivery.deliveryCount - 1} received`
        : "Message received by the consumer",
    data: { messageId: delivery.messageId, transport: delivery.transport, attempt: record.attemptCount },
  });

  if (record.blobPathname !== message.blobPathname || record.workspaceId !== message.workspaceId) {
    return failTerminal(services, record, owner, delivery, {
      code: "INVALID_MESSAGE",
      message: "The message does not match the stored document.",
      retryable: false,
    });
  }

  const heartbeat = startLeaseHeartbeat(services, record.id, owner);
  const startedAt = Date.now();
  try {
    await repository.appendEvent({
      documentId: record.id,
      type: "processing.started",
      generation: record.generation,
      deliveryCount: delivery.deliveryCount,
      message: `Processing attempt ${record.attemptCount} started`,
    });

    const spanAttributes = { "document.id": record.id, "document.sequence": record.sequence };
    const bytes = await withSpan("document.storage.read", spanAttributes, () =>
      services.storage.read(record.blobPathname, { maxBytes: settings.maxBytes }),
    );
    const extracted = await withSpan("document.pdf.extract", spanAttributes, async () => {
      validatePdfBytes(bytes, settings.maxBytes);
      return extractPdfText(bytes, { maxPages: settings.maxPages });
    });
    const bounded = boundTextForModel(extracted.text, settings.maxPromptCharacters);
    const textTruncated = bounded.truncated || extracted.pagesRead < extracted.pageCount;

    await repository.recordExtraction(record.id, owner, {
      pageCount: extracted.pageCount,
      extractedCharacters: extracted.characters,
      textTruncated,
    });
    await repository.appendEvent({
      documentId: record.id,
      type: "extraction.completed",
      generation: record.generation,
      deliveryCount: delivery.deliveryCount,
      message: `Extracted ${extracted.characters.toLocaleString("en-US")} characters from ${extracted.pagesRead} of ${extracted.pageCount} pages`,
      data: {
        pageCount: extracted.pageCount,
        pagesRead: extracted.pagesRead,
        characters: extracted.characters,
        truncated: textTruncated,
      },
    });

    const summary = await withSpan("document.summarize", spanAttributes, () =>
      services.summarizer.summarize({
        documentId: record.id,
        fileName: record.fileName,
        pageCount: extracted.pageCount,
        pagesRead: extracted.pagesRead,
        text: bounded.text,
        truncated: textTruncated,
      }),
    );
    await repository.appendEvent({
      documentId: record.id,
      type: "summary.completed",
      generation: record.generation,
      deliveryCount: delivery.deliveryCount,
      message: `Summary generated by the document-summarizer agent in ${(summary.durationMs / 1000).toFixed(1)}s`,
      data: {
        agentSessionId: summary.agentSessionId,
        modelId: summary.modelId,
        inputTokens: summary.usage?.inputTokens ?? null,
        outputTokens: summary.usage?.outputTokens ?? null,
        suspectedPromptInjection: summary.summary.suspectedPromptInjection,
      },
    });

    const completed = await repository.complete(record.id, owner, {
      summary: summary.summary.summary,
      summaryDetails: {
        documentType: summary.summary.documentType,
        keyTopics: summary.summary.keyTopics,
        language: summary.summary.language,
        confidence: summary.summary.confidence,
        contentSufficiency: summary.summary.contentSufficiency,
        suspectedPromptInjection: summary.summary.suspectedPromptInjection,
        wordCount: summary.summary.wordCount,
      },
      pageCount: extracted.pageCount,
      extractedCharacters: extracted.characters,
      textTruncated,
      modelId: summary.modelId,
      inputTokens: summary.usage?.inputTokens ?? null,
      outputTokens: summary.usage?.outputTokens ?? null,
      costUsd: summary.usage?.costUsd ?? null,
      agentSessionId: summary.agentSessionId,
    });
    if (!completed) {
      await repository.appendEvent({
        documentId: record.id,
        type: "delivery.duplicate_skipped",
        generation: record.generation,
        deliveryCount: delivery.deliveryCount,
        message: "Lease was lost before completion; a newer delivery owns this document",
      });
      return { kind: "skipped", reason: "lease_lost", documentId: record.id };
    }

    await repository.appendEvent({
      documentId: record.id,
      type: "processing.completed",
      generation: record.generation,
      deliveryCount: delivery.deliveryCount,
      message: `Completed in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
      data: { durationMs: Date.now() - startedAt },
    });
    log("info", "document.processed", {
      documentId: record.id,
      sequence: record.sequence,
      deliveryCount: delivery.deliveryCount,
      durationMs: Date.now() - startedAt,
    });
    return { kind: "completed", documentId: record.id };
  } catch (error) {
    const failure = toFailure(error);
    if (failure.retryable && hasDeliveriesLeft(delivery.deliveryCount, settings.maxDeliveries)) {
      const afterSeconds = retryDelaySeconds(delivery.deliveryCount);
      const scheduled = await repository.scheduleRetry(record.id, owner, failure);
      if (!scheduled) return { kind: "skipped", reason: "lease_lost", documentId: record.id };
      await repository.appendEvent({
        documentId: record.id,
        type: "processing.retry_scheduled",
        generation: record.generation,
        deliveryCount: delivery.deliveryCount,
        message: `${failure.message} Redelivery in ${afterSeconds}s (${delivery.deliveryCount} of ${settings.maxDeliveries} deliveries used).`,
        data: { code: failure.code, afterSeconds },
      });
      log("warn", "document.retry_scheduled", {
        documentId: record.id,
        code: failure.code,
        deliveryCount: delivery.deliveryCount,
        afterSeconds,
      });
      return { kind: "retry", documentId: record.id, afterSeconds, code: failure.code, message: failure.message };
    }
    return failTerminal(services, record, owner, delivery, failure);
  } finally {
    heartbeat.stop();
  }
}

const DUPLICATE_MESSAGES = {
  already_completed: "Duplicate delivery acknowledged: the document is already completed",
  already_failed: "Duplicate delivery acknowledged: the document already failed; use Retry to reprocess",
  stale_generation: "Stale delivery acknowledged: a newer processing generation exists",
} as const;

async function failTerminal(
  services: DocumentServices,
  record: DocumentRecord,
  owner: string,
  delivery: DeliveryInfo,
  failure: FailureDetails,
): Promise<DeliveryOutcome> {
  const failed = await services.repository.fail(record.id, owner, failure);
  if (!failed) return { kind: "skipped", reason: "lease_lost", documentId: record.id };
  await services.repository.appendEvent({
    documentId: record.id,
    type: "processing.failed",
    generation: record.generation,
    deliveryCount: delivery.deliveryCount,
    message: failure.message,
    data: { code: failure.code, retryable: failure.retryable },
  });
  log("error", "document.failed", {
    documentId: record.id,
    code: failure.code,
    retryable: failure.retryable,
    deliveryCount: delivery.deliveryCount,
  });
  return { kind: "failed", documentId: record.id, code: failure.code, message: failure.message };
}

function toFailure(error: unknown): FailureDetails {
  if (DocumentProcessingError.is(error)) {
    return { code: error.code, message: error.message, retryable: error.retryable };
  }
  return {
    code: "UNEXPECTED",
    message: `Unexpected processing error: ${describeError(error)}`,
    retryable: true,
  };
}

function startLeaseHeartbeat(services: DocumentServices, documentId: string, owner: string) {
  const timer = setInterval(() => {
    void services.repository
      .renewLease(documentId, owner, services.settings.leaseSeconds)
      .catch((error: unknown) => log("warn", "document.lease_renew_failed", { documentId, error: describeError(error) }));
  }, services.settings.leaseRenewIntervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

// ---------------------------------------------------------------------------
// Recovery and reads
// ---------------------------------------------------------------------------

/** Manual recovery for failed, unpublished, or stalled documents. */
export async function requestDocumentRecovery(
  services: DocumentServices,
  principal: Principal,
  documentId: string,
): Promise<DocumentRecord> {
  const record = await services.repository.requestRecovery(principal.workspaceId, documentId);
  if (record === null) {
    const existing = await services.repository.getForWorkspace(principal.workspaceId, documentId);
    if (existing === null) throw new NotFoundError("Document not found.");
    throw new InputValidationError(
      "NOT_RECOVERABLE",
      `A ${existing.status} document can't be reprocessed. Only failed, unpublished, or stalled documents can.`,
      422,
    );
  }
  await services.repository.appendEvent({
    documentId: record.id,
    type: "recovery.requested",
    generation: record.generation,
    message: `Manual reprocessing requested (generation ${record.generation})`,
  });
  await publishDocument(services, record);
  return (await services.repository.findById(record.id)) ?? record;
}

export async function getDocumentDetail(
  repository: DocumentRepository,
  principal: Principal,
  documentId: string,
): Promise<{ readonly record: DocumentRecord; readonly events: readonly DocumentEvent[] }> {
  const record = await repository.getForWorkspace(principal.workspaceId, documentId);
  if (record === null) throw new NotFoundError("Document not found.");
  return { record, events: await repository.listEvents(record.id) };
}

export async function getDocumentsOverview(
  repository: DocumentRepository,
  principal: Principal,
  options: { readonly limit?: number } = {},
): Promise<{ readonly documents: readonly DocumentRecord[]; readonly metrics: PipelineMetrics }> {
  const [documents, metrics] = await Promise.all([
    repository.listForWorkspace(principal.workspaceId, { limit: options.limit ?? 50 }),
    repository.pipelineMetrics(principal.workspaceId),
  ]);
  return { documents, metrics };
}

/** Keeps the user's file name for display, minus control characters and odd lengths. */
export function sanitizeDisplayName(fileName: string, fallback: string): string {
  const cleaned = fileName
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, "")
    .replace(/[\\/]/g, "-")
    .trim()
    .slice(0, 180);
  return cleaned.length > 0 ? cleaned : fallback;
}
