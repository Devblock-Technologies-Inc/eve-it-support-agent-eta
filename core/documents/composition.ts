import { readEnv, type AppEnv } from "../config/env";
import { getDatabase } from "../db/client";
import { getDocumentQueueSettings } from "../queue/config";
import {
  LocalQueuePublisher,
  VercelQueuePublisher,
  type DocumentQueuePublisher,
} from "../queue/publisher";
import { LocalFileStorage } from "../storage/local";
import type { DocumentStorage } from "../storage/types";
import { VercelBlobStorage } from "../storage/vercel-blob";
import { EveDocumentSummarizer } from "../summarizer/eve-summarizer";
import { PostgresDocumentRepository } from "./postgres-repository";
import { processDocumentDelivery, type DocumentServices } from "./service";

/**
 * Composition root for the document pipeline: picks concrete adapters from the
 * environment. Route handlers and the queue consumer get their dependencies here, so the
 * domain service stays framework-free and fully testable with fakes.
 */
let servicesPromise: Promise<DocumentServices> | undefined;

export function getDocumentServices(): Promise<DocumentServices> {
  servicesPromise ??= createDocumentServices(readEnv()).catch((error: unknown) => {
    servicesPromise = undefined;
    throw error;
  });
  return servicesPromise;
}

export async function createDocumentServices(env: AppEnv): Promise<DocumentServices> {
  const database = await getDatabase();
  const queueSettings = getDocumentQueueSettings();
  const settings = {
    maxBytes: env.documents.maxBytes,
    maxPages: env.documents.maxPages,
    maxPromptCharacters: env.documents.maxPromptCharacters,
    maxDeliveries: queueSettings.maxDeliveries,
    leaseSeconds: 120,
    leaseRenewIntervalMs: 30_000,
  };

  const storage: DocumentStorage =
    env.storage.driver === "vercel-blob"
      ? new VercelBlobStorage()
      : new LocalFileStorage(env.storage.localDirectory);

  const queue: DocumentQueuePublisher =
    env.queue.driver === "vercel-queues"
      ? new VercelQueuePublisher()
      : new LocalQueuePublisher(
          async (message, delivery) => processDocumentDelivery(await getDocumentServices(), message, delivery),
          { maxDeliveries: settings.maxDeliveries },
        );

  const summarizer = new EveDocumentSummarizer({
    baseUrl: env.eve.baseUrl,
    useOidc: env.runtime.isVercel,
    automationBypassSecret: env.runtime.automationBypassSecret,
  });

  return {
    repository: new PostgresDocumentRepository(database),
    storage,
    queue,
    summarizer,
    settings,
  };
}
