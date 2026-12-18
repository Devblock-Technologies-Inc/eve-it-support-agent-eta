import { describe, expect, it } from "vitest";
import { documentQueueTrigger, getDocumentQueueSettings } from "../../core/queue/config";
import {
  createDocumentMessage,
  documentIdempotencyKey,
  parseDocumentMessage,
} from "../../core/queue/message";
import {
  RedeliveryRequestedError,
  hasDeliveriesLeft,
  retryDelaySeconds,
  retryDirectiveFor,
} from "../../core/queue/retry-policy";

const record = {
  id: "3f0c5c2e-8f4a-4f63-9a51-2b7d1c0e9a11",
  workspaceId: "default",
  blobPathname: "documents/default/3f0c5c2e-8f4a-4f63-9a51-2b7d1c0e9a11/report.pdf",
  sequence: 42,
  generation: 1,
  uploadedAt: new Date("2026-12-01T10:00:00Z"),
};

describe("document queue message", () => {
  it("carries identifiers and metadata, never document content", () => {
    const message = createDocumentMessage(record, new Date("2026-12-01T10:00:05Z"));
    expect(message).toEqual({
      schemaVersion: 1,
      documentId: record.id,
      workspaceId: "default",
      blobPathname: record.blobPathname,
      sequence: 42,
      generation: 1,
      uploadedAt: "2026-12-01T10:00:00.000Z",
      publishedAt: "2026-12-01T10:00:05.000Z",
      idempotencyKey: `document:${record.id}:generation:1`,
    });
    expect(parseDocumentMessage(message)).toEqual({ ok: true, message });
  });

  it("derives a distinct idempotency key per processing generation", () => {
    expect(documentIdempotencyKey(record.id, 1)).not.toBe(documentIdempotencyKey(record.id, 2));
  });

  it("rejects unknown schema versions, extra fields, and malformed ids", () => {
    const message = createDocumentMessage(record);
    expect(parseDocumentMessage({ ...message, schemaVersion: 2 }).ok).toBe(false);
    expect(parseDocumentMessage({ ...message, pdfBase64: "JVBERi0=" }).ok).toBe(false);
    expect(parseDocumentMessage({ ...message, documentId: "not-a-uuid" }).ok).toBe(false);
    expect(parseDocumentMessage("not an object").ok).toBe(false);
  });
});

describe("retry policy", () => {
  it("backs off exponentially from the delivery count, capped at five minutes", () => {
    expect([1, 2, 3, 4, 5, 6, 7].map((count) => retryDelaySeconds(count))).toEqual([15, 30, 60, 120, 240, 300, 300]);
  });

  it("knows when the delivery budget is spent", () => {
    expect(hasDeliveriesLeft(5, 6)).toBe(true);
    expect(hasDeliveriesLeft(6, 6)).toBe(false);
  });

  it("translates outcomes into @vercel/queue retry directives", () => {
    const requested = new RedeliveryRequestedError({
      kind: "retry",
      documentId: record.id,
      afterSeconds: 42,
      code: "SUMMARIZER_UNAVAILABLE",
      message: "agent unreachable",
    });
    expect(retryDirectiveFor(requested, 1, 6)).toEqual({ afterSeconds: 42 });
    expect(retryDirectiveFor(new Error("db down"), 2, 6)).toEqual({ afterSeconds: 30 });
    expect(retryDirectiveFor(new Error("db down"), 6, 6)).toEqual({ acknowledge: true });
  });
});

describe("queue configuration", () => {
  it("emits the documented queue/v2beta trigger fields", () => {
    const settings = getDocumentQueueSettings({});
    expect(documentQueueTrigger(settings)).toEqual({
      type: "queue/v2beta",
      topic: "document-processing",
      retryAfterSeconds: 30,
      initialDelaySeconds: 0,
      maxDeliveries: 6,
      maxConcurrency: 4,
    });
  });

  it("reads consumer concurrency from the environment and ignores invalid values", () => {
    expect(getDocumentQueueSettings({ DOCUMENT_QUEUE_MAX_CONCURRENCY: "1" }).maxConcurrency).toBe(1);
    expect(getDocumentQueueSettings({ DOCUMENT_QUEUE_MAX_CONCURRENCY: "-3" }).maxConcurrency).toBe(4);
    expect(getDocumentQueueSettings({ DOCUMENT_QUEUE_MAX_CONCURRENCY: "lots" }).maxConcurrency).toBe(4);
  });
});
