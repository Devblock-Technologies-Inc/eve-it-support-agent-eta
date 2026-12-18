import type { MessageMetadata } from "@vercel/queue";
import { getDocumentServices } from "@core/documents/composition";
import { processDocumentDelivery } from "@core/documents/service";
import { getDocumentQueueSettings } from "@core/queue/config";
import { RedeliveryRequestedError, retryDirectiveFor } from "@core/queue/retry-policy";

/**
 * Vercel Queues push consumer for the `document-processing` topic.
 *
 * Wired by the `queue/v2beta` trigger that vercel.ts adds to this function: Vercel invokes
 * it on Fluid compute for each delivery and scales instances with the backlog, within the
 * consumer group's `maxConcurrency`. Delivery is at-least-once; the processing service makes
 * every delivery idempotent with database leases, so this handler only translates outcomes:
 *
 * - completed, skipped (duplicate/stale), failed (terminal) → return → acknowledged
 * - retry → throw → `retry` answers `{ afterSeconds }` with exponential backoff
 */
export const maxDuration = 300;

const settings = getDocumentQueueSettings();
let handler: ((request: Request) => Promise<Response>) | undefined;

async function getHandler() {
  if (handler !== undefined) return handler;
  const { handleCallback } = await import("@vercel/queue");
  handler = handleCallback<unknown>(
    async (message, metadata: MessageMetadata) => {
      const outcome = await processDocumentDelivery(await getDocumentServices(), message, {
        messageId: metadata.messageId,
        deliveryCount: metadata.deliveryCount,
        transport: "vercel-queues",
      });
      if (outcome.kind === "retry") throw new RedeliveryRequestedError(outcome);
    },
    {
      visibilityTimeoutSeconds: settings.visibilityTimeoutSeconds,
      retry: (error, metadata) => retryDirectiveFor(error, metadata.deliveryCount, settings.maxDeliveries),
    },
  );
  return handler;
}

export async function POST(request: Request): Promise<Response> {
  return (await getHandler())(request);
}
