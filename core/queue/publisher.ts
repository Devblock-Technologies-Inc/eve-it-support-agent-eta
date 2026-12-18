import { randomUUID } from "node:crypto";
import type { QueueTransport } from "../documents/model";
import { describeError } from "../shared/errors";
import { log } from "../shared/logger";
import { DOCUMENT_PROCESSING_TOPIC, getDocumentQueueSettings } from "./config";
import type { DocumentProcessingMessage } from "./message";
import { retryDelaySeconds, type DeliveryOutcome } from "./retry-policy";

export interface PublishResult {
  /** `null` when the queue accepted the message for deferred processing. */
  readonly messageId: string | null;
}

/** Producer side of the document queue. */
export interface DocumentQueuePublisher {
  readonly transport: QueueTransport;
  publish(message: DocumentProcessingMessage): Promise<PublishResult>;
}

export interface DeliveryInfo {
  readonly messageId: string | null;
  /** 1-based count of deliveries of this message, as Vercel Queues reports it. */
  readonly deliveryCount: number;
  readonly transport: QueueTransport;
}

/**
 * Publishes to Vercel Queues. The message's idempotency key deduplicates republishing at
 * the queue (within its dedup window); delivery itself stays at-least-once, which the
 * consumer handles with database leases.
 */
export class VercelQueuePublisher implements DocumentQueuePublisher {
  readonly transport = "vercel-queues" as const;

  async publish(message: DocumentProcessingMessage): Promise<PublishResult> {
    const { send } = await import("@vercel/queue");
    const settings = getDocumentQueueSettings();
    const { messageId } = await send(DOCUMENT_PROCESSING_TOPIC, message, {
      idempotencyKey: message.idempotencyKey,
      retentionSeconds: settings.retentionSeconds,
    });
    return { messageId };
  }
}

type Consumer = (message: unknown, delivery: DeliveryInfo) => Promise<DeliveryOutcome>;

/**
 * DEVELOPMENT FALLBACK — not Vercel Queues.
 *
 * Delivers messages in-process with the same at-least-once contract the consumer is built
 * for: each message is handed to the same `processDocumentDelivery` function the Vercel
 * Queues consumer route calls, and redelivered with the same backoff on `retry`
 * outcomes. It exists so the pipeline runs on a laptop without Vercel credentials; it is
 * never selected on Vercel.
 */
export class LocalQueuePublisher implements DocumentQueuePublisher {
  readonly transport = "local" as const;

  constructor(
    private readonly consume: Consumer,
    private readonly options: { readonly maxDeliveries: number; readonly initialDelayMs?: number },
  ) {}

  async publish(message: DocumentProcessingMessage): Promise<PublishResult> {
    const messageId = `local_${randomUUID()}`;
    this.deliver(message, messageId, 1, this.options.initialDelayMs ?? 400);
    return { messageId };
  }

  private deliver(message: DocumentProcessingMessage, messageId: string, deliveryCount: number, delayMs: number) {
    const timer = setTimeout(() => {
      void this.consume(message, { messageId, deliveryCount, transport: "local" })
        .then((outcome) => {
          if (outcome.kind === "retry" && deliveryCount < this.options.maxDeliveries) {
            this.deliver(message, messageId, deliveryCount + 1, outcome.afterSeconds * 1000);
          }
        })
        .catch((error: unknown) => {
          log("warn", "queue.local.delivery_error", {
            messageId,
            deliveryCount,
            error: describeError(error),
          });
          if (deliveryCount < this.options.maxDeliveries) {
            this.deliver(message, messageId, deliveryCount + 1, retryDelaySeconds(deliveryCount) * 1000);
          }
        });
    }, delayMs);
    timer.unref?.();
  }
}
