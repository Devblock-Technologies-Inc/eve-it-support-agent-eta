import type { DocumentEvent, DocumentRecord, NewDocumentEvent } from "../../core/documents/model";
import type {
  ClaimResult,
  CompletionDetails,
  DocumentLease,
  DocumentRepository,
  FailureDetails,
  NewDocument,
  PipelineMetrics,
} from "../../core/documents/repository";
import type { DocumentProcessingMessage } from "../../core/queue/message";
import type { DocumentQueuePublisher, PublishResult } from "../../core/queue/publisher";
import type { DocumentStorage, StoredObjectInfo, StoredObjectStream } from "../../core/storage/types";
import type { SummarizationRequest } from "../../core/summarizer/prompt";
import type { DocumentSummarizer, SummarizerResult } from "../../core/summarizer/eve-summarizer";
import { normalizeSummary } from "../../core/summarizer/schema";
import { documentIdempotencyKey } from "../../core/queue/message";

type MutableRecord = { -readonly [K in keyof DocumentRecord]: DocumentRecord[K] } & {
  leaseOwner: string | null;
};

/** Mirrors PostgresDocumentRepository's state machine, in memory. */
export class InMemoryDocumentRepository implements DocumentRepository {
  readonly records = new Map<string, MutableRecord>();
  readonly events: DocumentEvent[] = [];
  private sequence = 0;
  now = () => new Date();

  async insertUploaded(document: NewDocument) {
    const existing = [...this.records.values()].find((record) => record.blobPathname === document.blobPathname);
    if (existing !== undefined) return { record: this.snapshot(existing), created: false };
    const now = this.now();
    const record: MutableRecord = {
      id: document.id,
      workspaceId: document.workspaceId,
      sequence: (this.sequence += 1),
      fileName: document.fileName,
      sizeBytes: document.sizeBytes,
      contentType: document.contentType,
      storageDriver: document.storageDriver,
      blobPathname: document.blobPathname,
      status: "uploaded",
      generation: 1,
      idempotencyKey: documentIdempotencyKey(document.id, 1),
      queueTransport: null,
      queueMessageId: null,
      deliveryCount: 0,
      attemptCount: 0,
      leaseExpiresAt: null,
      leaseOwner: null,
      pageCount: null,
      extractedCharacters: null,
      textTruncated: null,
      summary: null,
      summaryDetails: null,
      modelId: null,
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
      agentSessionId: null,
      errorCode: null,
      errorMessage: null,
      errorRetryable: null,
      uploadedAt: document.uploadedAt,
      submittedAt: now,
      queuedAt: null,
      firstProcessingStartedAt: null,
      processingStartedAt: null,
      completedAt: null,
      failedAt: null,
      updatedAt: now,
    };
    this.records.set(record.id, record);
    return { record: this.snapshot(record), created: true };
  }

  async markQueued(id: string, generation: number, publish: { transport: "vercel-queues" | "local"; messageId: string | null }) {
    const record = this.records.get(id);
    if (record === undefined || record.generation !== generation) return;
    if (record.status === "uploaded") {
      record.status = "queued";
      record.errorCode = null;
      record.errorMessage = null;
    }
    record.queueTransport = publish.transport;
    record.queueMessageId = publish.messageId ?? record.queueMessageId;
    record.queuedAt ??= this.now();
    record.updatedAt = this.now();
  }

  async markPublishFailed(id: string, generation: number, failure: FailureDetails) {
    const record = this.records.get(id);
    if (record === undefined || record.generation !== generation || record.status !== "uploaded") return;
    record.errorCode = failure.code;
    record.errorMessage = failure.message;
    record.errorRetryable = failure.retryable;
  }

  async claim(id: string, generation: number, lease: DocumentLease): Promise<ClaimResult> {
    const record = this.records.get(id);
    if (record === undefined) return { kind: "not_found" };
    const now = this.now();
    const claimable =
      record.generation === generation &&
      (["uploaded", "queued", "retrying"].includes(record.status) ||
        (record.status === "processing" && record.leaseExpiresAt !== null && record.leaseExpiresAt < now));
    if (claimable) {
      record.status = "processing";
      record.leaseOwner = lease.owner;
      record.leaseExpiresAt = new Date(now.getTime() + lease.seconds * 1000);
      record.attemptCount += 1;
      record.deliveryCount = Math.max(record.deliveryCount, lease.deliveryCount);
      record.queueMessageId ??= lease.messageId;
      record.processingStartedAt = now;
      record.firstProcessingStartedAt ??= now;
      record.updatedAt = now;
      return { kind: "claimed", record: this.snapshot(record) };
    }
    if (record.generation !== generation) return { kind: "stale_generation", record: this.snapshot(record) };
    if (record.status === "completed") return { kind: "already_completed", record: this.snapshot(record) };
    if (record.status === "failed") return { kind: "already_failed", record: this.snapshot(record) };
    const remaining = record.leaseExpiresAt === null ? lease.seconds : Math.ceil((record.leaseExpiresAt.getTime() - now.getTime()) / 1000);
    return { kind: "lease_held", record: this.snapshot(record), retryAfterSeconds: Math.max(5, remaining) };
  }

  async renewLease(id: string, owner: string, seconds: number) {
    const record = this.records.get(id);
    if (record === undefined || record.leaseOwner !== owner || record.status !== "processing") return false;
    record.leaseExpiresAt = new Date(this.now().getTime() + seconds * 1000);
    return true;
  }

  async recordExtraction(id: string, owner: string, extraction: { pageCount: number; extractedCharacters: number; textTruncated: boolean }) {
    const record = this.records.get(id);
    if (record === undefined || record.leaseOwner !== owner) return;
    record.pageCount = extraction.pageCount;
    record.extractedCharacters = extraction.extractedCharacters;
    record.textTruncated = extraction.textTruncated;
  }

  async complete(id: string, owner: string, completion: CompletionDetails) {
    const record = this.ownedProcessing(id, owner);
    if (record === undefined) return false;
    Object.assign(record, {
      status: "completed",
      summary: completion.summary,
      summaryDetails: completion.summaryDetails,
      pageCount: completion.pageCount,
      extractedCharacters: completion.extractedCharacters,
      textTruncated: completion.textTruncated,
      modelId: completion.modelId,
      inputTokens: completion.inputTokens,
      outputTokens: completion.outputTokens,
      costUsd: completion.costUsd,
      agentSessionId: completion.agentSessionId,
      errorCode: null,
      errorMessage: null,
      errorRetryable: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      completedAt: this.now(),
      updatedAt: this.now(),
    });
    return true;
  }

  async scheduleRetry(id: string, owner: string, failure: FailureDetails) {
    const record = this.ownedProcessing(id, owner);
    if (record === undefined) return false;
    Object.assign(record, {
      status: "retrying",
      errorCode: failure.code,
      errorMessage: failure.message,
      errorRetryable: true,
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: this.now(),
    });
    return true;
  }

  async fail(id: string, owner: string, failure: FailureDetails) {
    const record = this.ownedProcessing(id, owner);
    if (record === undefined) return false;
    Object.assign(record, {
      status: "failed",
      errorCode: failure.code,
      errorMessage: failure.message,
      errorRetryable: failure.retryable,
      leaseOwner: null,
      leaseExpiresAt: null,
      failedAt: this.now(),
      updatedAt: this.now(),
    });
    return true;
  }

  async requestRecovery(workspaceId: string, id: string) {
    const record = this.records.get(id);
    if (record === undefined || record.workspaceId !== workspaceId) return null;
    const recoverable = record.status === "failed" || (record.status === "uploaded" && record.errorCode === "QUEUE_PUBLISH_FAILED");
    if (!recoverable) return null;
    Object.assign(record, {
      status: "uploaded",
      generation: record.generation + 1,
      idempotencyKey: documentIdempotencyKey(record.id, record.generation + 1),
      queueMessageId: null,
      queuedAt: null,
      deliveryCount: 0,
      firstProcessingStartedAt: null,
      processingStartedAt: null,
      errorCode: null,
      errorMessage: null,
      errorRetryable: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      failedAt: null,
      updatedAt: this.now(),
    });
    return this.snapshot(record);
  }

  async appendEvent(event: NewDocumentEvent) {
    this.events.push({
      id: this.events.length + 1,
      documentId: event.documentId,
      type: event.type,
      occurredAt: this.now(),
      generation: event.generation ?? null,
      deliveryCount: event.deliveryCount ?? null,
      message: event.message ?? null,
      data: event.data ?? null,
    });
  }

  async findById(id: string) {
    const record = this.records.get(id);
    return record === undefined ? null : this.snapshot(record);
  }

  async getForWorkspace(workspaceId: string, id: string) {
    const record = this.records.get(id);
    return record === undefined || record.workspaceId !== workspaceId ? null : this.snapshot(record);
  }

  async listForWorkspace(workspaceId: string, options: { limit: number }) {
    return [...this.records.values()]
      .filter((record) => record.workspaceId === workspaceId)
      .sort((a, b) => b.sequence - a.sequence)
      .slice(0, options.limit)
      .map((record) => this.snapshot(record));
  }

  async listEvents(documentId: string) {
    return this.events.filter((event) => event.documentId === documentId);
  }

  async pipelineMetrics(): Promise<PipelineMetrics> {
    throw new Error("Not implemented in the in-memory fake; covered by integration tests.");
  }

  eventTypes(documentId: string): string[] {
    return this.events.filter((event) => event.documentId === documentId).map((event) => event.type);
  }

  /** Simulates another worker whose lease has lapsed. */
  expireLease(id: string) {
    const record = this.records.get(id);
    if (record !== undefined) record.leaseExpiresAt = new Date(this.now().getTime() - 1_000);
  }

  private ownedProcessing(id: string, owner: string) {
    const record = this.records.get(id);
    return record !== undefined && record.leaseOwner === owner && record.status === "processing" ? record : undefined;
  }

  private snapshot(record: MutableRecord): DocumentRecord {
    const { leaseOwner: _leaseOwner, ...rest } = record;
    return { ...rest };
  }
}

export class InMemoryStorage implements DocumentStorage {
  readonly driver = "local" as const;
  readonly objects = new Map<string, Uint8Array>();
  readonly deleted: string[] = [];
  failReads = 0;

  put(pathname: string, bytes: Uint8Array) {
    this.objects.set(pathname, bytes);
  }

  async stat(pathname: string): Promise<StoredObjectInfo | null> {
    const bytes = this.objects.get(pathname);
    return bytes === undefined
      ? null
      : { pathname, sizeBytes: bytes.byteLength, contentType: "application/pdf", uploadedAt: new Date("2026-12-01T10:00:00Z") };
  }

  async readHead(pathname: string, byteCount: number) {
    return (this.objects.get(pathname) ?? new Uint8Array()).slice(0, byteCount);
  }

  async read(pathname: string) {
    if (this.failReads > 0) {
      this.failReads -= 1;
      const { DocumentProcessingError } = await import("../../core/shared/errors");
      throw new DocumentProcessingError("STORAGE_UNAVAILABLE", "Simulated storage outage.", { retryable: true });
    }
    const bytes = this.objects.get(pathname);
    if (bytes === undefined) throw new Error("missing object");
    return bytes;
  }

  async open(): Promise<StoredObjectStream | null> {
    return null;
  }

  async delete(pathname: string) {
    this.objects.delete(pathname);
    this.deleted.push(pathname);
  }
}

export class RecordingPublisher implements DocumentQueuePublisher {
  readonly transport = "local" as const;
  readonly messages: DocumentProcessingMessage[] = [];
  fail = false;

  async publish(message: DocumentProcessingMessage): Promise<PublishResult> {
    if (this.fail) throw new Error("Simulated queue outage");
    this.messages.push(message);
    return { messageId: `msg_${this.messages.length}` };
  }
}

export class FakeSummarizer implements DocumentSummarizer {
  readonly requests: SummarizationRequest[] = [];
  /** Errors thrown on the next calls, in order. */
  readonly failures: Error[] = [];

  async summarize(request: SummarizationRequest): Promise<SummarizerResult> {
    this.requests.push(request);
    const failure = this.failures.shift();
    if (failure !== undefined) throw failure;
    return {
      summary: normalizeSummary({
        summary:
          "This postmortem describes a 47-minute P2 slowdown of the ERP database on SQLPROD01 caused by a blocking chain from a missing index on the invoices table.",
        documentType: "Incident postmortem",
        keyTopics: ["ERP", "SQL Server", "Blocking"],
        language: "English",
        confidence: "high",
        contentSufficiency: "sufficient",
        suspectedPromptInjection: false,
      }),
      agentSessionId: `session_${this.requests.length}`,
      modelId: "openai/gpt-5.4-mini",
      usage: { inputTokens: 1_200, outputTokens: 140, costUsd: 0.00058 },
      durationMs: 1_500,
    };
  }
}
