/**
 * Single source of truth for the document-processing queue.
 *
 * `vercel.ts` reads this module to emit the `queue/v2beta` trigger for the consumer
 * function, and the dashboards read it to display the *configured* consumer settings.
 * Keep this file free of imports: it is evaluated by the Vercel build configuration.
 */

export const DOCUMENT_PROCESSING_TOPIC = "document-processing";

/** Consumer route, relative to the `web` service root (`apps/web`). */
export const DOCUMENT_CONSUMER_FUNCTION = "app/api/queues/document-processing/route.ts";

export interface DocumentQueueSettings {
  /** Messages in flight at once for the consumer group (`maxConcurrency`). */
  readonly maxConcurrency: number;
  /** Platform redelivery delay after a failed delivery without a retry directive. */
  readonly retryAfterSeconds: number;
  /** Deliveries after which Vercel Queues stops retrying a message (`maxDeliveries`). */
  readonly maxDeliveries: number;
  /** How long a delivery stays leased; the SDK extends it while the handler runs. */
  readonly visibilityTimeoutSeconds: number;
  /** Vercel Function duration ceiling for the consumer. */
  readonly maxDurationSeconds: number;
  /** Message retention (TTL) in Vercel Queues. */
  readonly retentionSeconds: number;
}

type EnvSource = Readonly<Record<string, string | undefined>>;

function readPositiveInt(source: EnvSource, key: string, fallback: number): number {
  const raw = source[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

export function getDocumentQueueSettings(source: EnvSource = process.env): DocumentQueueSettings {
  return {
    // Hobby teams are limited to a concurrency of 1 per consumer group; Pro and
    // Enterprise are unlimited. 4 keeps the demo parallel without flooding the model.
    maxConcurrency: readPositiveInt(source, "DOCUMENT_QUEUE_MAX_CONCURRENCY", 4),
    retryAfterSeconds: readPositiveInt(source, "DOCUMENT_QUEUE_RETRY_AFTER_SECONDS", 30),
    maxDeliveries: readPositiveInt(source, "DOCUMENT_QUEUE_MAX_DELIVERIES", 6),
    visibilityTimeoutSeconds: 300,
    maxDurationSeconds: 300,
    retentionSeconds: 24 * 60 * 60,
  };
}

/** The `experimentalTriggers` entry for the consumer function. */
export function documentQueueTrigger(settings: DocumentQueueSettings = getDocumentQueueSettings()) {
  return {
    type: "queue/v2beta" as const,
    topic: DOCUMENT_PROCESSING_TOPIC,
    retryAfterSeconds: settings.retryAfterSeconds,
    initialDelaySeconds: 0,
    maxDeliveries: settings.maxDeliveries,
    maxConcurrency: settings.maxConcurrency,
  };
}
