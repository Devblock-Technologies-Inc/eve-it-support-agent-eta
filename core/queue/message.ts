import { z } from "zod";
import type { DocumentRecord } from "../documents/model";

/**
 * The document-processing queue message.
 *
 * Messages are pointers, never payloads: they carry identifiers and metadata only. The
 * PDF stays in private Blob storage and the database stays the source of truth, so a
 * forged, stale, or duplicated message can never change a document it doesn't match.
 */
export const DOCUMENT_MESSAGE_SCHEMA_VERSION = 1;

export const DocumentProcessingMessageSchema = z
  .object({
    schemaVersion: z.literal(DOCUMENT_MESSAGE_SCHEMA_VERSION),
    documentId: z.uuid(),
    workspaceId: z.string().min(1).max(64),
    blobPathname: z.string().min(1).max(512),
    /** Submission sequence number, used to present FIFO-style history. */
    sequence: z.number().int().positive(),
    /** Processing generation; bumped by manual recovery. */
    generation: z.number().int().positive(),
    uploadedAt: z.iso.datetime(),
    publishedAt: z.iso.datetime(),
    /** Also sent to Vercel Queues so a republished message is deduplicated at publish time. */
    idempotencyKey: z.string().min(1).max(256),
  })
  .strict();

export type DocumentProcessingMessage = z.infer<typeof DocumentProcessingMessageSchema>;

export function documentIdempotencyKey(documentId: string, generation: number): string {
  return `document:${documentId}:generation:${generation}`;
}

export function createDocumentMessage(
  record: Pick<
    DocumentRecord,
    "id" | "workspaceId" | "blobPathname" | "sequence" | "generation" | "uploadedAt"
  >,
  publishedAt: Date = new Date(),
): DocumentProcessingMessage {
  return {
    schemaVersion: DOCUMENT_MESSAGE_SCHEMA_VERSION,
    documentId: record.id,
    workspaceId: record.workspaceId,
    blobPathname: record.blobPathname,
    sequence: record.sequence,
    generation: record.generation,
    uploadedAt: record.uploadedAt.toISOString(),
    publishedAt: publishedAt.toISOString(),
    idempotencyKey: documentIdempotencyKey(record.id, record.generation),
  };
}

export type ParsedMessage =
  | { readonly ok: true; readonly message: DocumentProcessingMessage }
  | { readonly ok: false; readonly reason: string };

export function parseDocumentMessage(value: unknown): ParsedMessage {
  const parsed = DocumentProcessingMessageSchema.safeParse(value);
  if (parsed.success) return { ok: true, message: parsed.data };
  return { ok: false, reason: z.prettifyError(parsed.error) };
}
