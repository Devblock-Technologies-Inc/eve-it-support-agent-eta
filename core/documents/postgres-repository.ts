import type { Database } from "../db/client";
import type { DocumentErrorCode } from "../shared/errors";
import { documentIdempotencyKey } from "../queue/message";
import { STALL_THRESHOLD_MS } from "./model";
import type {
  DocumentEvent,
  DocumentEventType,
  DocumentRecord,
  DocumentStatus,
  DocumentSummaryDetails,
  NewDocumentEvent,
  QueueTransport,
  StorageDriverName,
} from "./model";
import type {
  ClaimResult,
  CompletionDetails,
  DocumentLease,
  DocumentRepository,
  FailureDetails,
  NewDocument,
  PipelineMetrics,
} from "./repository";

const THROUGHPUT_BUCKET_MINUTES = 5;
const THROUGHPUT_WINDOW_MINUTES = 60;

interface DocumentRow {
  id: string;
  workspace_id: string;
  sequence: string;
  file_name: string;
  size_bytes: string;
  content_type: string;
  storage_driver: string;
  blob_pathname: string;
  status: string;
  generation: number;
  idempotency_key: string;
  queue_transport: string | null;
  queue_message_id: string | null;
  delivery_count: number;
  attempt_count: number;
  lease_expires_at: Date | null;
  page_count: number | null;
  extracted_characters: number | null;
  text_truncated: boolean | null;
  summary: string | null;
  summary_details: DocumentSummaryDetails | null;
  model_id: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: string | null;
  agent_session_id: string | null;
  error_code: string | null;
  error_message: string | null;
  error_retryable: boolean | null;
  uploaded_at: Date;
  submitted_at: Date;
  queued_at: Date | null;
  first_processing_started_at: Date | null;
  processing_started_at: Date | null;
  completed_at: Date | null;
  failed_at: Date | null;
  updated_at: Date;
}

const DOCUMENT_COLUMNS = `
  id, workspace_id, sequence, file_name, size_bytes, content_type, storage_driver,
  blob_pathname, status, generation, idempotency_key, queue_transport, queue_message_id,
  delivery_count, attempt_count, lease_expires_at, page_count, extracted_characters,
  text_truncated, summary, summary_details, model_id, input_tokens, output_tokens,
  cost_usd, agent_session_id, error_code, error_message, error_retryable, uploaded_at,
  submitted_at, queued_at, first_processing_started_at, processing_started_at,
  completed_at, failed_at, updated_at`;

export function toDocumentRecord(row: DocumentRow): DocumentRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    sequence: Number(row.sequence),
    fileName: row.file_name,
    sizeBytes: Number(row.size_bytes),
    contentType: row.content_type,
    storageDriver: row.storage_driver as StorageDriverName,
    blobPathname: row.blob_pathname,
    status: row.status as DocumentStatus,
    generation: row.generation,
    idempotencyKey: row.idempotency_key,
    queueTransport: row.queue_transport as QueueTransport | null,
    queueMessageId: row.queue_message_id,
    deliveryCount: row.delivery_count,
    attemptCount: row.attempt_count,
    leaseExpiresAt: row.lease_expires_at,
    pageCount: row.page_count,
    extractedCharacters: row.extracted_characters,
    textTruncated: row.text_truncated,
    summary: row.summary,
    summaryDetails: row.summary_details,
    modelId: row.model_id,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
    agentSessionId: row.agent_session_id,
    errorCode: row.error_code as DocumentErrorCode | null,
    errorMessage: row.error_message,
    errorRetryable: row.error_retryable,
    uploadedAt: row.uploaded_at,
    submittedAt: row.submitted_at,
    queuedAt: row.queued_at,
    firstProcessingStartedAt: row.first_processing_started_at,
    processingStartedAt: row.processing_started_at,
    completedAt: row.completed_at,
    failedAt: row.failed_at,
    updatedAt: row.updated_at,
  };
}

export class PostgresDocumentRepository implements DocumentRepository {
  constructor(private readonly db: Database) {}

  async insertUploaded(document: NewDocument) {
    const inserted = await this.db.query<DocumentRow>(
      `insert into documents (
         id, workspace_id, file_name, size_bytes, content_type, storage_driver,
         blob_pathname, status, generation, idempotency_key, uploaded_at)
       values ($1, $2, $3, $4, $5, $6, $7, 'uploaded', 1, $8, $9)
       on conflict (blob_pathname) do nothing
       returning ${DOCUMENT_COLUMNS}`,
      [
        document.id,
        document.workspaceId,
        document.fileName,
        document.sizeBytes,
        document.contentType,
        document.storageDriver,
        document.blobPathname,
        documentIdempotencyKey(document.id, 1),
        document.uploadedAt,
      ],
    );
    const created = inserted[0];
    if (created !== undefined) return { record: toDocumentRecord(created), created: true };

    const existing = await this.db.query<DocumentRow>(
      `select ${DOCUMENT_COLUMNS} from documents where blob_pathname = $1`,
      [document.blobPathname],
    );
    const row = existing[0];
    if (row === undefined) throw new Error("Document insert conflicted but no row was found.");
    return { record: toDocumentRecord(row), created: false };
  }

  async markQueued(id: string, generation: number, publish: { transport: QueueTransport; messageId: string | null }) {
    // Only advance `uploaded` → `queued`: a fast consumer may already own the document.
    await this.db.query(
      `update documents
          set status = case when status = 'uploaded' then 'queued' else status end,
              queue_transport = $3,
              queue_message_id = coalesce($4, queue_message_id),
              queued_at = coalesce(queued_at, now()),
              error_code = case when status = 'uploaded' then null else error_code end,
              error_message = case when status = 'uploaded' then null else error_message end,
              updated_at = now()
        where id = $1 and generation = $2`,
      [id, generation, publish.transport, publish.messageId],
    );
  }

  async markPublishFailed(id: string, generation: number, failure: FailureDetails) {
    await this.db.query(
      `update documents
          set error_code = $3, error_message = $4, error_retryable = $5, updated_at = now()
        where id = $1 and generation = $2 and status = 'uploaded'`,
      [id, generation, failure.code, failure.message, failure.retryable],
    );
  }

  async claim(id: string, generation: number, lease: DocumentLease): Promise<ClaimResult> {
    const claimed = await this.db.query<DocumentRow>(
      `update documents
          set status = 'processing',
              lease_owner = $3,
              lease_expires_at = now() + make_interval(secs => $4),
              attempt_count = attempt_count + 1,
              delivery_count = greatest(delivery_count, $5),
              queue_message_id = coalesce(queue_message_id, $6),
              processing_started_at = now(),
              first_processing_started_at = coalesce(first_processing_started_at, now()),
              updated_at = now()
        where id = $1
          and generation = $2
          and (status in ('uploaded', 'queued', 'retrying')
               or (status = 'processing' and lease_expires_at < now()))
        returning ${DOCUMENT_COLUMNS}`,
      [id, generation, lease.owner, lease.seconds, lease.deliveryCount, lease.messageId],
    );
    const row = claimed[0];
    if (row !== undefined) return { kind: "claimed", record: toDocumentRecord(row) };

    const current = await this.db.query<DocumentRow & { lease_remaining_seconds: number | null }>(
      `select ${DOCUMENT_COLUMNS},
              ceil(extract(epoch from (lease_expires_at - now())))::int as lease_remaining_seconds
         from documents where id = $1`,
      [id],
    );
    const existing = current[0];
    if (existing === undefined) return { kind: "not_found" };
    const record = toDocumentRecord(existing);
    if (record.generation !== generation) return { kind: "stale_generation", record };
    if (record.status === "completed") return { kind: "already_completed", record };
    if (record.status === "failed") return { kind: "already_failed", record };
    return {
      kind: "lease_held",
      record,
      retryAfterSeconds: Math.max(5, existing.lease_remaining_seconds ?? lease.seconds),
    };
  }

  async renewLease(id: string, owner: string, seconds: number) {
    const rows = await this.db.query(
      `update documents set lease_expires_at = now() + make_interval(secs => $3), updated_at = now()
        where id = $1 and lease_owner = $2 and status = 'processing'
        returning id`,
      [id, owner, seconds],
    );
    return rows.length > 0;
  }

  async recordExtraction(
    id: string,
    owner: string,
    extraction: { pageCount: number; extractedCharacters: number; textTruncated: boolean },
  ) {
    await this.db.query(
      `update documents
          set page_count = $3, extracted_characters = $4, text_truncated = $5, updated_at = now()
        where id = $1 and lease_owner = $2`,
      [id, owner, extraction.pageCount, extraction.extractedCharacters, extraction.textTruncated],
    );
  }

  async complete(id: string, owner: string, completion: CompletionDetails) {
    const rows = await this.db.query(
      `update documents
          set status = 'completed',
              summary = $3,
              summary_details = $4,
              page_count = $5,
              extracted_characters = $6,
              text_truncated = $7,
              model_id = $8,
              input_tokens = $9,
              output_tokens = $10,
              cost_usd = $11,
              agent_session_id = $12,
              error_code = null, error_message = null, error_retryable = null,
              lease_owner = null, lease_expires_at = null,
              completed_at = now(), updated_at = now()
        where id = $1 and lease_owner = $2 and status = 'processing'
        returning id`,
      [
        id,
        owner,
        completion.summary,
        JSON.stringify(completion.summaryDetails),
        completion.pageCount,
        completion.extractedCharacters,
        completion.textTruncated,
        completion.modelId,
        completion.inputTokens,
        completion.outputTokens,
        completion.costUsd,
        completion.agentSessionId,
      ],
    );
    return rows.length > 0;
  }

  async scheduleRetry(id: string, owner: string, failure: FailureDetails) {
    const rows = await this.db.query(
      `update documents
          set status = 'retrying', error_code = $3, error_message = $4, error_retryable = true,
              lease_owner = null, lease_expires_at = null, updated_at = now()
        where id = $1 and lease_owner = $2 and status = 'processing'
        returning id`,
      [id, owner, failure.code, failure.message],
    );
    return rows.length > 0;
  }

  async fail(id: string, owner: string, failure: FailureDetails) {
    const rows = await this.db.query(
      `update documents
          set status = 'failed', error_code = $3, error_message = $4, error_retryable = $5,
              lease_owner = null, lease_expires_at = null, failed_at = now(), updated_at = now()
        where id = $1 and lease_owner = $2 and status = 'processing'
        returning id`,
      [id, owner, failure.code, failure.message, failure.retryable],
    );
    return rows.length > 0;
  }

  async requestRecovery(workspaceId: string, id: string) {
    const rows = await this.db.query<DocumentRow>(
      `update documents
          set status = 'uploaded',
              generation = generation + 1,
              idempotency_key = 'document:' || id::text || ':generation:' || (generation + 1)::text,
              queue_message_id = null,
              queued_at = null,
              -- A new generation is a fresh message: restart its delivery count and timings.
              -- attempt_count stays cumulative; document_events keeps the full history.
              delivery_count = 0,
              first_processing_started_at = null,
              processing_started_at = null,
              error_code = null, error_message = null, error_retryable = null,
              lease_owner = null, lease_expires_at = null,
              failed_at = null, updated_at = now()
        where id = $1 and workspace_id = $2
          and (status = 'failed'
               or (status = 'uploaded' and error_code = 'QUEUE_PUBLISH_FAILED')
               or (status <> 'completed'
                   and updated_at < now() - make_interval(secs => $3)
                   and (lease_expires_at is null or lease_expires_at < now())))
        returning ${DOCUMENT_COLUMNS}`,
      [id, workspaceId, STALL_THRESHOLD_MS / 1000],
    );
    const row = rows[0];
    return row === undefined ? null : toDocumentRecord(row);
  }

  async appendEvent(event: NewDocumentEvent) {
    await this.db.query(
      `insert into document_events (document_id, type, generation, delivery_count, message, data)
       values ($1, $2, $3, $4, $5, $6)`,
      [
        event.documentId,
        event.type,
        event.generation ?? null,
        event.deliveryCount ?? null,
        event.message ?? null,
        event.data === undefined ? null : JSON.stringify(event.data),
      ],
    );
  }

  async findById(id: string) {
    const rows = await this.db.query<DocumentRow>(`select ${DOCUMENT_COLUMNS} from documents where id = $1`, [id]);
    const row = rows[0];
    return row === undefined ? null : toDocumentRecord(row);
  }

  async getForWorkspace(workspaceId: string, id: string) {
    const rows = await this.db.query<DocumentRow>(
      `select ${DOCUMENT_COLUMNS} from documents where id = $1 and workspace_id = $2`,
      [id, workspaceId],
    );
    const row = rows[0];
    return row === undefined ? null : toDocumentRecord(row);
  }

  async listForWorkspace(workspaceId: string, options: { limit: number }) {
    const rows = await this.db.query<DocumentRow>(
      `select ${DOCUMENT_COLUMNS} from documents where workspace_id = $1 order by sequence desc limit $2`,
      [workspaceId, Math.min(Math.max(options.limit, 1), 200)],
    );
    return rows.map(toDocumentRecord);
  }

  async listEvents(documentId: string): Promise<readonly DocumentEvent[]> {
    const rows = await this.db.query<{
      id: string;
      document_id: string;
      type: string;
      occurred_at: Date;
      generation: number | null;
      delivery_count: number | null;
      message: string | null;
      data: Record<string, unknown> | null;
    }>(
      `select id, document_id, type, occurred_at, generation, delivery_count, message, data
         from document_events where document_id = $1 order by id asc limit 500`,
      [documentId],
    );
    return rows.map((row) => ({
      id: Number(row.id),
      documentId: row.document_id,
      type: row.type as DocumentEventType,
      occurredAt: row.occurred_at,
      generation: row.generation,
      deliveryCount: row.delivery_count,
      message: row.message,
      data: row.data,
    }));
  }

  async pipelineMetrics(workspaceId: string, now: Date = new Date()): Promise<PipelineMetrics> {
    const [aggregate] = await this.db.query<{
      submitted: string;
      pending: string;
      processing: string;
      retrying: string;
      completed: string;
      failed: string;
      active_jobs: string;
      avg_processing_ms: string | null;
      p95_processing_ms: string | null;
      avg_queue_wait_ms: string | null;
      avg_end_to_end_ms: string | null;
      storage_bytes: string;
      redeliveries: string;
      completed_last_hour: string;
      completed_last_day: string;
      input_tokens: string | null;
      output_tokens: string | null;
      cost_usd: string | null;
      oldest_pending_at: Date | null;
    }>(
      `select
         count(*) as submitted,
         count(*) filter (where status in ('uploaded', 'queued')) as pending,
         count(*) filter (where status = 'processing') as processing,
         count(*) filter (where status = 'retrying') as retrying,
         count(*) filter (where status = 'completed') as completed,
         count(*) filter (where status = 'failed') as failed,
         count(*) filter (where status = 'processing' and lease_expires_at > $2) as active_jobs,
         avg(extract(epoch from (completed_at - first_processing_started_at)) * 1000)
           filter (where status = 'completed') as avg_processing_ms,
         percentile_cont(0.95) within group (
           order by extract(epoch from (completed_at - first_processing_started_at)) * 1000)
           filter (where status = 'completed') as p95_processing_ms,
         avg(greatest(0, extract(epoch from (first_processing_started_at - coalesce(queued_at, submitted_at))) * 1000))
           filter (where first_processing_started_at is not null) as avg_queue_wait_ms,
         avg(extract(epoch from (completed_at - submitted_at)) * 1000)
           filter (where status = 'completed') as avg_end_to_end_ms,
         coalesce(sum(size_bytes), 0) as storage_bytes,
         coalesce(sum(greatest(delivery_count - 1, 0)), 0) as redeliveries,
         count(*) filter (where completed_at >= $2::timestamptz - interval '1 hour') as completed_last_hour,
         count(*) filter (where completed_at >= $2::timestamptz - interval '24 hours') as completed_last_day,
         sum(input_tokens) as input_tokens,
         sum(output_tokens) as output_tokens,
         sum(cost_usd) as cost_usd,
         min(submitted_at) filter (where status in ('uploaded', 'queued', 'retrying')) as oldest_pending_at
       from documents where workspace_id = $1`,
      [workspaceId, now],
    );

    const [eventCounts] = await this.db.query<{ retries: string; duplicates: string }>(
      `select
         count(*) filter (where e.type = 'processing.retry_scheduled') as retries,
         count(*) filter (where e.type = 'delivery.duplicate_skipped') as duplicates
       from document_events e join documents d on d.id = e.document_id
       where d.workspace_id = $1`,
      [workspaceId],
    );

    const windowStart = floorToMinutes(
      new Date(now.getTime() - THROUGHPUT_WINDOW_MINUTES * 60_000),
      THROUGHPUT_BUCKET_MINUTES,
    );
    const buckets = await this.db.query<{ bucket: Date; completed: string }>(
      `select date_bin(make_interval(mins => $3), completed_at, $2::timestamptz) as bucket,
              count(*) as completed
         from documents
        where workspace_id = $1 and completed_at >= $2::timestamptz
        group by 1`,
      [workspaceId, windowStart, THROUGHPUT_BUCKET_MINUTES],
    );

    const toNumber = (value: string | null | undefined) => (value == null ? 0 : Number(value));
    const toNullableNumber = (value: string | null | undefined) => (value == null ? null : Number(value));
    const totals = {
      submitted: toNumber(aggregate?.submitted),
      pending: toNumber(aggregate?.pending),
      processing: toNumber(aggregate?.processing),
      retrying: toNumber(aggregate?.retrying),
      completed: toNumber(aggregate?.completed),
      failed: toNumber(aggregate?.failed),
    };

    return {
      totals,
      activeJobs: toNumber(aggregate?.active_jobs),
      backlog: totals.pending + totals.retrying,
      averageProcessingMs: toNullableNumber(aggregate?.avg_processing_ms),
      p95ProcessingMs: toNullableNumber(aggregate?.p95_processing_ms),
      averageQueueWaitMs: toNullableNumber(aggregate?.avg_queue_wait_ms),
      averageEndToEndMs: toNullableNumber(aggregate?.avg_end_to_end_ms),
      storageBytes: toNumber(aggregate?.storage_bytes),
      redeliveries: toNumber(aggregate?.redeliveries),
      retriesScheduled: toNumber(eventCounts?.retries),
      duplicateDeliveriesSkipped: toNumber(eventCounts?.duplicates),
      completedLastHour: toNumber(aggregate?.completed_last_hour),
      completedLast24Hours: toNumber(aggregate?.completed_last_day),
      inputTokens: toNumber(aggregate?.input_tokens),
      outputTokens: toNumber(aggregate?.output_tokens),
      costUsd: toNullableNumber(aggregate?.cost_usd),
      throughput: fillBuckets(
        windowStart,
        now,
        THROUGHPUT_BUCKET_MINUTES,
        buckets.map((row) => ({ bucket: row.bucket, completed: Number(row.completed) })),
      ),
      bucketMinutes: THROUGHPUT_BUCKET_MINUTES,
      oldestPendingAt: aggregate?.oldest_pending_at ?? null,
    };
  }
}

export function floorToMinutes(date: Date, minutes: number): Date {
  const size = minutes * 60_000;
  return new Date(Math.floor(date.getTime() / size) * size);
}

/** Fills the empty buckets between `start` and `now` so charts show gaps as zeros. */
export function fillBuckets(
  start: Date,
  now: Date,
  bucketMinutes: number,
  rows: readonly { readonly bucket: Date; readonly completed: number }[],
): readonly { readonly bucketStart: string; readonly completed: number }[] {
  const size = bucketMinutes * 60_000;
  const byStart = new Map(rows.map((row) => [row.bucket.getTime(), row.completed]));
  const result: { bucketStart: string; completed: number }[] = [];
  for (let time = start.getTime(); time <= now.getTime(); time += size) {
    result.push({ bucketStart: new Date(time).toISOString(), completed: byStart.get(time) ?? 0 });
  }
  return result;
}
