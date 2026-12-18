import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PostgresDocumentRepository } from "../../core/documents/postgres-repository";
import type { NewDocument } from "../../core/documents/repository";
import { buildDocumentPathname } from "../../core/storage/types";
import { connectTestDatabase } from "./helpers";

const database = connectTestDatabase();
const repository = new PostgresDocumentRepository(database.db);

beforeEach(() => database.reset());
afterAll(() => database.close());

function newDocument(overrides: Partial<NewDocument> = {}): NewDocument {
  const id = overrides.id ?? randomUUID();
  return {
    id,
    workspaceId: "default",
    fileName: "Report.pdf",
    sizeBytes: 2048,
    contentType: "application/pdf",
    storageDriver: "local",
    blobPathname: buildDocumentPathname("default", id, "Report.pdf"),
    uploadedAt: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  };
}

const failure = { code: "SUMMARIZER_UNAVAILABLE" as const, message: "agent unreachable", retryable: true };
const completion = {
  summary: "One paragraph.",
  summaryDetails: {
    documentType: "Report",
    keyTopics: ["A"],
    language: "English",
    confidence: "high" as const,
    contentSufficiency: "sufficient" as const,
    suspectedPromptInjection: false,
    wordCount: 2,
  },
  pageCount: 2,
  extractedCharacters: 900,
  textTruncated: false,
  modelId: "openai/gpt-5.4-mini",
  inputTokens: 1000,
  outputTokens: 120,
  costUsd: 0.00042,
  agentSessionId: "sess_1",
};

describe("PostgresDocumentRepository", () => {
  it("assigns monotonically increasing submission sequence numbers", async () => {
    const records = [];
    for (let index = 0; index < 3; index += 1) records.push((await repository.insertUploaded(newDocument())).record);
    expect(records.map((record) => record.sequence)).toEqual([1, 2, 3]);
    const listed = await repository.listForWorkspace("default", { limit: 10 });
    expect(listed.map((record) => record.sequence)).toEqual([3, 2, 1]);
  });

  it("deduplicates registration on the Blob pathname", async () => {
    const document = newDocument();
    const first = await repository.insertUploaded(document);
    const second = await repository.insertUploaded({ ...document, id: randomUUID() });
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.record.id).toBe(first.record.id);
  });

  it("lets exactly one of many concurrent deliveries claim a document", async () => {
    const { record } = await repository.insertUploaded(newDocument());
    await repository.markQueued(record.id, 1, { transport: "vercel-queues", messageId: "msg_1" });
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        repository.claim(record.id, 1, { owner: `worker-${index}`, seconds: 60, deliveryCount: index + 1, messageId: "msg_1" }),
      ),
    );
    expect(results.filter((result) => result.kind === "claimed")).toHaveLength(1);
    expect(results.filter((result) => result.kind === "lease_held")).toHaveLength(7);
  });

  it("guards completion with the lease owner", async () => {
    const { record } = await repository.insertUploaded(newDocument());
    await repository.claim(record.id, 1, { owner: "worker-a", seconds: 60, deliveryCount: 1, messageId: null });
    expect(await repository.complete(record.id, "worker-b", completion)).toBe(false);
    expect(await repository.complete(record.id, "worker-a", completion)).toBe(true);
    const stored = await repository.findById(record.id);
    expect(stored).toMatchObject({ status: "completed", inputTokens: 1000, costUsd: 0.00042, summaryDetails: completion.summaryDetails });
    expect(await repository.claim(record.id, 1, { owner: "worker-c", seconds: 60, deliveryCount: 2, messageId: null })).toMatchObject({
      kind: "already_completed",
    });
  });

  it("lets a new delivery take over after the lease expires", async () => {
    const { record } = await repository.insertUploaded(newDocument());
    await repository.claim(record.id, 1, { owner: "crashed", seconds: 60, deliveryCount: 1, messageId: null });
    await database.pool.query("update documents set lease_expires_at = now() - interval '1 second' where id = $1", [record.id]);
    const takeover = await repository.claim(record.id, 1, { owner: "rescuer", seconds: 60, deliveryCount: 2, messageId: null });
    expect(takeover).toMatchObject({ kind: "claimed" });
    expect(takeover.kind === "claimed" && takeover.record.attemptCount).toBe(2);
    expect(await repository.complete(record.id, "crashed", completion)).toBe(false);
  });

  it("moves through retrying and failed, and fences stale generations after recovery", async () => {
    const { record } = await repository.insertUploaded(newDocument());
    await repository.claim(record.id, 1, { owner: "w1", seconds: 60, deliveryCount: 1, messageId: null });
    expect(await repository.scheduleRetry(record.id, "w1", failure)).toBe(true);
    expect((await repository.findById(record.id))?.status).toBe("retrying");

    await repository.claim(record.id, 1, { owner: "w2", seconds: 60, deliveryCount: 2, messageId: null });
    expect(await repository.fail(record.id, "w2", failure)).toBe(true);
    expect(await repository.findById(record.id)).toMatchObject({ status: "failed", errorCode: "SUMMARIZER_UNAVAILABLE" });

    expect(await repository.requestRecovery("other-workspace", record.id)).toBeNull();
    const recovered = await repository.requestRecovery("default", record.id);
    expect(recovered).toMatchObject({
      status: "uploaded",
      generation: 2,
      idempotencyKey: `document:${record.id}:generation:2`,
      errorCode: null,
    });
    expect(await repository.claim(record.id, 1, { owner: "old", seconds: 60, deliveryCount: 3, messageId: null })).toMatchObject({
      kind: "stale_generation",
    });
    expect(await repository.claim(record.id, 2, { owner: "new", seconds: 60, deliveryCount: 1, messageId: null })).toMatchObject({
      kind: "claimed",
    });
  });

  it("only recovers failed, unpublished, or stalled documents", async () => {
    const { record } = await repository.insertUploaded(newDocument());
    await repository.markQueued(record.id, 1, { transport: "local", messageId: "m" });
    expect(await repository.requestRecovery("default", record.id)).toBeNull();
    await database.pool.query("update documents set updated_at = now() - interval '20 minutes' where id = $1", [record.id]);
    expect((await repository.requestRecovery("default", record.id))?.generation).toBe(2);
  });

  it("scopes reads to the workspace", async () => {
    const { record } = await repository.insertUploaded(newDocument());
    expect(await repository.getForWorkspace("default", record.id)).not.toBeNull();
    expect(await repository.getForWorkspace("someone-else", record.id)).toBeNull();
  });

  it("computes pipeline metrics from processing records", async () => {
    const now = new Date();
    const completed = await repository.insertUploaded(newDocument({ sizeBytes: 1000 }));
    const failed = await repository.insertUploaded(newDocument({ sizeBytes: 3000 }));
    await repository.insertUploaded(newDocument({ sizeBytes: 500 }));

    await repository.markQueued(completed.record.id, 1, { transport: "local", messageId: "m1" });
    await repository.claim(completed.record.id, 1, { owner: "a", seconds: 60, deliveryCount: 1, messageId: "m1" });
    await repository.scheduleRetry(completed.record.id, "a", failure);
    await repository.claim(completed.record.id, 1, { owner: "b", seconds: 60, deliveryCount: 2, messageId: "m1" });
    await repository.complete(completed.record.id, "b", completion);
    await repository.appendEvent({ documentId: completed.record.id, type: "processing.retry_scheduled" });

    await repository.claim(failed.record.id, 1, { owner: "c", seconds: 60, deliveryCount: 1, messageId: "m2" });
    await repository.fail(failed.record.id, "c", { ...failure, retryable: false, code: "NOT_A_PDF" });

    const metrics = await repository.pipelineMetrics("default", now);
    expect(metrics.totals).toEqual({ submitted: 3, pending: 1, processing: 0, retrying: 0, completed: 1, failed: 1 });
    expect(metrics.backlog).toBe(1);
    expect(metrics.storageBytes).toBe(4500);
    expect(metrics.redeliveries).toBe(1);
    expect(metrics.retriesScheduled).toBe(1);
    expect(metrics.inputTokens).toBe(1000);
    expect(metrics.costUsd).toBeCloseTo(0.00042);
    expect(metrics.completedLastHour).toBe(1);
    expect(metrics.averageProcessingMs).not.toBeNull();
    expect(metrics.throughput.length).toBeGreaterThanOrEqual(12);
    expect(metrics.throughput.reduce((sum, bucket) => sum + bucket.completed, 0)).toBe(1);
  });
});

describe("recovery resets per-generation tracking", () => {
  it("restarts delivery count and timings for the new generation, keeping cumulative attempts", async () => {
    const { record } = await repository.insertUploaded(newDocument());
    await repository.markQueued(record.id, 1, { transport: "local", messageId: "m1" });
    await repository.claim(record.id, 1, { owner: "w1", seconds: 60, deliveryCount: 3, messageId: "m1" });
    await repository.fail(record.id, "w1", { code: "STORAGE_UNAVAILABLE", message: "down", retryable: true });
    const recovered = await repository.requestRecovery("default", record.id);
    expect(recovered).toMatchObject({ generation: 2, deliveryCount: 0, attemptCount: 1, firstProcessingStartedAt: null, queuedAt: null });
    await repository.markQueued(record.id, 2, { transport: "local", messageId: "m2" });
    await repository.claim(record.id, 2, { owner: "w2", seconds: 60, deliveryCount: 1, messageId: "m2" });
    const metrics = await repository.pipelineMetrics("default");
    expect(metrics.averageQueueWaitMs).not.toBeNull();
    expect(metrics.averageQueueWaitMs!).toBeGreaterThanOrEqual(0);
    expect((await repository.findById(record.id))?.deliveryCount).toBe(1);
  });
});
