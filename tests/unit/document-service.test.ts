import { beforeEach, describe, expect, it } from "vitest";
import type { Principal } from "../../core/auth/principal";
import {
  processDocumentDelivery,
  registerUploadedDocument,
  requestDocumentRecovery,
  type DocumentServices,
} from "../../core/documents/service";
import { createDocumentMessage } from "../../core/queue/message";
import { DocumentProcessingError, InputValidationError } from "../../core/shared/errors";
import { buildDocumentPathname } from "../../core/storage/types";
import { createTextPdf, INCIDENT_REPORT_PAGES } from "../fixtures/pdf";
import {
  FakeSummarizer,
  InMemoryDocumentRepository,
  InMemoryStorage,
  RecordingPublisher,
} from "../fakes/document-fakes";

const principal: Principal = { id: "user", workspaceId: "default", mode: "public-demo" };
const DOC_ID = "8b9c0d1e-2f3a-4b5c-8d6e-7f8091a2b3c4";
const pathname = buildDocumentPathname("default", DOC_ID, "Postmortem.pdf");

let repository: InMemoryDocumentRepository;
let storage: InMemoryStorage;
let queue: RecordingPublisher;
let summarizer: FakeSummarizer;
let services: DocumentServices;

beforeEach(() => {
  repository = new InMemoryDocumentRepository();
  storage = new InMemoryStorage();
  queue = new RecordingPublisher();
  summarizer = new FakeSummarizer();
  services = {
    repository,
    storage,
    queue,
    summarizer,
    settings: {
      maxBytes: 5 * 1024 * 1024,
      maxPages: 50,
      maxPromptCharacters: 20_000,
      maxDeliveries: 3,
      leaseSeconds: 120,
      leaseRenewIntervalMs: 60_000,
    },
  };
});

async function registerSamplePdf() {
  storage.put(pathname, createTextPdf(INCIDENT_REPORT_PAGES));
  return registerUploadedDocument(services, principal, { pathname, fileName: "Postmortem.pdf" });
}

const delivery = (deliveryCount = 1) => ({ messageId: "msg_1", deliveryCount, transport: "local" as const });

describe("registration (producer)", () => {
  it("verifies the stored file, persists the record, and publishes a pointer message", async () => {
    const record = await registerSamplePdf();
    expect(record.status).toBe("queued");
    expect(record.sequence).toBe(1);
    expect(queue.messages).toHaveLength(1);
    expect(queue.messages[0]).toMatchObject({ documentId: DOC_ID, blobPathname: pathname, sequence: 1, generation: 1 });
    expect(JSON.stringify(queue.messages[0])).not.toContain("Postmortem: ERP");
    expect(repository.eventTypes(DOC_ID)).toEqual(["document.uploaded", "queue.published"]);
  });

  it("is idempotent when the browser and the Blob webhook both register the upload", async () => {
    await registerSamplePdf();
    const again = await registerUploadedDocument(services, principal, { pathname, fileName: "Postmortem.pdf" });
    expect(again.id).toBe(DOC_ID);
    expect(queue.messages).toHaveLength(1);
  });

  it("rejects and deletes content that is not a PDF, whatever its name says", async () => {
    storage.put(pathname, new Uint8Array(Buffer.from("MZ\u0090\u0000 this is an executable")));
    await expect(registerUploadedDocument(services, principal, { pathname, fileName: "invoice.pdf" })).rejects.toMatchObject({
      code: "NOT_A_PDF",
      status: 415,
    });
    expect(storage.deleted).toEqual([pathname]);
    expect(repository.records.size).toBe(0);
  });

  it("rejects pathnames for another workspace", async () => {
    const foreign = buildDocumentPathname("other-team", DOC_ID, "x.pdf");
    storage.put(foreign, createTextPdf(INCIDENT_REPORT_PAGES));
    await expect(registerUploadedDocument(services, principal, { pathname: foreign, fileName: "x.pdf" })).rejects.toBeInstanceOf(
      InputValidationError,
    );
  });

  it("keeps the document recoverable when publishing fails", async () => {
    queue.fail = true;
    const record = await registerSamplePdf();
    expect(record).toMatchObject({ status: "uploaded", errorCode: "QUEUE_PUBLISH_FAILED" });
    queue.fail = false;
    const recovered = await requestDocumentRecovery(services, principal, DOC_ID);
    expect(recovered).toMatchObject({ status: "queued", generation: 2 });
    expect(queue.messages.at(-1)?.idempotencyKey).toBe(`document:${DOC_ID}:generation:2`);
  });
});

describe("processing (consumer)", () => {
  it("extracts, summarizes, and persists the result", async () => {
    await registerSamplePdf();
    const outcome = await processDocumentDelivery(services, queue.messages[0], delivery());
    expect(outcome).toEqual({ kind: "completed", documentId: DOC_ID });
    const record = await repository.findById(DOC_ID);
    expect(record).toMatchObject({
      status: "completed",
      pageCount: 2,
      modelId: "openai/gpt-5.4-mini",
      inputTokens: 1200,
      outputTokens: 140,
      agentSessionId: "session_1",
      deliveryCount: 1,
    });
    expect(record?.summary).toMatch(/blocking chain/);
    expect(summarizer.requests[0]?.text).toContain("missing index on the invoices table");
    expect(repository.eventTypes(DOC_ID)).toEqual([
      "document.uploaded",
      "queue.published",
      "delivery.received",
      "processing.started",
      "extraction.completed",
      "summary.completed",
      "processing.completed",
    ]);
  });

  it("acknowledges duplicate deliveries of a completed document without reprocessing", async () => {
    await registerSamplePdf();
    await processDocumentDelivery(services, queue.messages[0], delivery());
    const duplicate = await processDocumentDelivery(services, queue.messages[0], delivery(2));
    expect(duplicate).toEqual({ kind: "skipped", reason: "already_completed", documentId: DOC_ID });
    expect(summarizer.requests).toHaveLength(1);
    expect(repository.eventTypes(DOC_ID).at(-1)).toBe("delivery.duplicate_skipped");
  });

  it("asks for redelivery when another delivery holds a live lease", async () => {
    await registerSamplePdf();
    await repository.claim(DOC_ID, 1, { owner: "other-worker", seconds: 60, deliveryCount: 1, messageId: "msg_1" });
    const outcome = await processDocumentDelivery(services, queue.messages[0], delivery(2));
    expect(outcome).toMatchObject({ kind: "retry", code: "LEASE_HELD" });
    expect(summarizer.requests).toHaveLength(0);
  });

  it("takes over a document whose previous worker's lease expired", async () => {
    await registerSamplePdf();
    await repository.claim(DOC_ID, 1, { owner: "crashed-worker", seconds: 60, deliveryCount: 1, messageId: "msg_1" });
    repository.expireLease(DOC_ID);
    const outcome = await processDocumentDelivery(services, queue.messages[0], delivery(2));
    expect(outcome.kind).toBe("completed");
  });

  it("schedules a retry for transient failures, then succeeds on redelivery", async () => {
    await registerSamplePdf();
    summarizer.failures.push(
      new DocumentProcessingError("SUMMARIZER_UNAVAILABLE", "agent unreachable", { retryable: true }),
    );
    const first = await processDocumentDelivery(services, queue.messages[0], delivery(1));
    expect(first).toMatchObject({ kind: "retry", afterSeconds: 15, code: "SUMMARIZER_UNAVAILABLE" });
    expect((await repository.findById(DOC_ID))?.status).toBe("retrying");

    const second = await processDocumentDelivery(services, queue.messages[0], delivery(2));
    expect(second.kind).toBe("completed");
    expect(await repository.findById(DOC_ID)).toMatchObject({ status: "completed", attemptCount: 2, deliveryCount: 2 });
  });

  it("fails terminally once the delivery budget is spent, and stays recoverable", async () => {
    await registerSamplePdf();
    storage.failReads = 10;
    expect((await processDocumentDelivery(services, queue.messages[0], delivery(1))).kind).toBe("retry");
    expect((await processDocumentDelivery(services, queue.messages[0], delivery(2))).kind).toBe("retry");
    const last = await processDocumentDelivery(services, queue.messages[0], delivery(3));
    expect(last).toMatchObject({ kind: "failed", code: "STORAGE_UNAVAILABLE" });
    expect(await repository.findById(DOC_ID)).toMatchObject({ status: "failed", errorRetryable: true });

    storage.failReads = 0;
    const recovered = await requestDocumentRecovery(services, principal, DOC_ID);
    expect(recovered.generation).toBe(2);
    const retried = await processDocumentDelivery(services, queue.messages.at(-1), delivery(1));
    expect(retried.kind).toBe("completed");
  });

  it("ignores stale messages from before a manual recovery", async () => {
    await registerSamplePdf();
    storage.failReads = 10;
    for (const count of [1, 2, 3]) await processDocumentDelivery(services, queue.messages[0], delivery(count));
    await requestDocumentRecovery(services, principal, DOC_ID);
    const stale = await processDocumentDelivery(services, queue.messages[0], delivery(4));
    expect(stale).toEqual({ kind: "skipped", reason: "stale_generation", documentId: DOC_ID });
  });

  it("fails immediately, without retries, for documents that can never succeed", async () => {
    storage.put(pathname, createTextPdf([[]]));
    await registerUploadedDocument(services, principal, { pathname, fileName: "scan.pdf" });
    const outcome = await processDocumentDelivery(services, queue.messages[0], delivery(1));
    expect(outcome).toMatchObject({ kind: "failed", code: "NO_EXTRACTABLE_TEXT" });
    expect(await repository.findById(DOC_ID)).toMatchObject({ status: "failed", errorRetryable: false });
  });

  it("skips malformed and unknown messages", async () => {
    expect(await processDocumentDelivery(services, { hello: "world" }, delivery())).toEqual({
      kind: "skipped",
      reason: "invalid_message",
    });
    const orphan = createDocumentMessage({
      id: DOC_ID,
      workspaceId: "default",
      blobPathname: pathname,
      sequence: 1,
      generation: 1,
      uploadedAt: new Date(),
    });
    expect(await processDocumentDelivery(services, orphan, delivery())).toMatchObject({ kind: "skipped", reason: "not_found" });
  });

  it("refuses recovery for documents that are still healthy", async () => {
    await registerSamplePdf();
    await expect(requestDocumentRecovery(services, principal, DOC_ID)).rejects.toMatchObject({ code: "NOT_RECOVERABLE" });
  });
});
