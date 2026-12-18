import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Principal } from "../../core/auth/principal";
import { PostgresDocumentRepository } from "../../core/documents/postgres-repository";
import {
  getDocumentDetail,
  processDocumentDelivery,
  registerUploadedDocument,
  type DocumentServices,
} from "../../core/documents/service";
import { DocumentProcessingError } from "../../core/shared/errors";
import { LocalFileStorage } from "../../core/storage/local";
import { buildDocumentPathname } from "../../core/storage/types";
import { createTextPdf, INCIDENT_REPORT_PAGES } from "../fixtures/pdf";
import { FakeSummarizer, RecordingPublisher } from "../fakes/document-fakes";
import { connectTestDatabase } from "./helpers";

/**
 * End to end through real infrastructure code: the local storage adapter, the Postgres
 * repository, PDF extraction, and the processing service. Only the queue transport and
 * the eve agent are replaced, by a recording publisher and a deterministic summarizer.
 */
const database = connectTestDatabase();
const principal: Principal = { id: "tester", workspaceId: "default", mode: "public-demo" };
let directory: string;
let storage: LocalFileStorage;
let queue: RecordingPublisher;
let summarizer: FakeSummarizer;
let services: DocumentServices;

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "documents-"));
});
afterAll(async () => {
  await rm(directory, { recursive: true, force: true });
  await database.close();
});
beforeEach(async () => {
  await database.reset();
  storage = new LocalFileStorage(directory);
  queue = new RecordingPublisher();
  summarizer = new FakeSummarizer();
  services = {
    repository: new PostgresDocumentRepository(database.db),
    storage,
    queue,
    summarizer,
    settings: {
      maxBytes: 5 * 1024 * 1024,
      maxPages: 50,
      maxPromptCharacters: 20_000,
      maxDeliveries: 4,
      leaseSeconds: 60,
      leaseRenewIntervalMs: 60_000,
    },
  };
});

async function upload(fileName: string, bytes: Uint8Array) {
  const id = crypto.randomUUID();
  const pathname = buildDocumentPathname("default", id, fileName);
  await storage.write(pathname, bytes);
  return registerUploadedDocument(services, principal, { pathname, fileName });
}

describe("document pipeline (Postgres + local storage)", () => {
  it("processes an uploaded PDF from submission to summary", async () => {
    const registered = await upload("Postmortem.pdf", createTextPdf(INCIDENT_REPORT_PAGES));
    expect(registered.status).toBe("queued");

    const outcome = await processDocumentDelivery(services, queue.messages[0], {
      messageId: "msg_1",
      deliveryCount: 1,
      transport: "local",
    });
    expect(outcome.kind).toBe("completed");

    const { record, events } = await getDocumentDetail(services.repository, principal, registered.id);
    expect(record).toMatchObject({ status: "completed", pageCount: 2, textTruncated: false, agentSessionId: "session_1" });
    expect(record.summaryDetails?.documentType).toBe("Incident postmortem");
    expect(events.map((event) => event.type)).toEqual([
      "document.uploaded",
      "queue.published",
      "delivery.received",
      "processing.started",
      "extraction.completed",
      "summary.completed",
      "processing.completed",
    ]);
  });

  it("handles duplicate and concurrent deliveries of the same message safely", async () => {
    const registered = await upload("Postmortem.pdf", createTextPdf(INCIDENT_REPORT_PAGES));
    const message = queue.messages[0];
    const outcomes = await Promise.all(
      [1, 2, 3].map((deliveryCount) =>
        processDocumentDelivery(services, message, { messageId: "msg_1", deliveryCount, transport: "local" }),
      ),
    );
    const kinds = outcomes.map((outcome) => outcome.kind).sort();
    expect(kinds.filter((kind) => kind === "completed")).toHaveLength(1);
    expect(summarizer.requests).toHaveLength(1);
    const after = await processDocumentDelivery(services, message, { messageId: "msg_1", deliveryCount: 4, transport: "local" });
    expect(after).toMatchObject({ kind: "skipped", reason: "already_completed" });
    expect((await services.repository.findById(registered.id))?.status).toBe("completed");
  });

  it("retries after a processing failure and persists the history", async () => {
    const registered = await upload("Postmortem.pdf", createTextPdf(INCIDENT_REPORT_PAGES));
    summarizer.failures.push(new DocumentProcessingError("SUMMARIZER_TIMEOUT", "timed out", { retryable: true }));
    const first = await processDocumentDelivery(services, queue.messages[0], { messageId: "m", deliveryCount: 1, transport: "local" });
    expect(first).toMatchObject({ kind: "retry", code: "SUMMARIZER_TIMEOUT" });
    const second = await processDocumentDelivery(services, queue.messages[0], { messageId: "m", deliveryCount: 2, transport: "local" });
    expect(second.kind).toBe("completed");
    const { record, events } = await getDocumentDetail(services.repository, principal, registered.id);
    expect(record).toMatchObject({ status: "completed", deliveryCount: 2, attemptCount: 2, errorCode: null });
    expect(events.map((event) => event.type)).toContain("processing.retry_scheduled");
  });

  it("rejects invalid files before anything is queued", async () => {
    await expect(upload("notes.pdf", new Uint8Array(Buffer.from("just some text")))).rejects.toMatchObject({ code: "NOT_A_PDF" });
    expect(queue.messages).toHaveLength(0);
    expect((await services.repository.listForWorkspace("default", { limit: 10 })).length).toBe(0);
  });
});
