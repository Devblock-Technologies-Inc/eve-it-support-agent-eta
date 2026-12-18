import type { DocumentErrorCode } from "../shared/errors";

/**
 * What a single delivery of a document message achieved. The processing service returns
 * this value instead of throwing, and each transport (Vercel Queues consumer, local
 * dispatcher) translates it into its own acknowledge/redeliver semantics.
 */
export type DeliveryOutcome =
  | { readonly kind: "completed"; readonly documentId: string }
  | {
      readonly kind: "skipped";
      readonly reason:
        | "already_completed"
        | "already_failed"
        | "stale_generation"
        | "not_found"
        | "invalid_message"
        | "lease_lost";
      readonly documentId?: string;
    }
  | {
      readonly kind: "retry";
      readonly documentId: string;
      readonly afterSeconds: number;
      readonly code: DocumentErrorCode | "LEASE_HELD";
      readonly message: string;
    }
  | {
      readonly kind: "failed";
      readonly documentId: string;
      readonly code: DocumentErrorCode;
      readonly message: string;
    };

/** Exponential backoff from the delivery count (1-based): 15s, 30s, 60s, 120s, 240s, 300s… */
export function retryDelaySeconds(deliveryCount: number, baseSeconds = 15, capSeconds = 300): number {
  const attempt = Math.max(1, Math.floor(deliveryCount));
  return Math.min(capSeconds, baseSeconds * 2 ** (attempt - 1));
}

/** Whether a retryable failure still has a delivery left before the message is exhausted. */
export function hasDeliveriesLeft(deliveryCount: number, maxDeliveries: number): boolean {
  return deliveryCount < maxDeliveries;
}

/** Thrown by a push consumer so the queue redelivers after `afterSeconds`. */
export class RedeliveryRequestedError extends Error {
  override readonly name = "RedeliveryRequestedError";
  readonly afterSeconds: number;
  readonly code: string;

  constructor(outcome: Extract<DeliveryOutcome, { kind: "retry" }>) {
    super(`Redelivery requested for document ${outcome.documentId}: ${outcome.message}`);
    this.afterSeconds = outcome.afterSeconds;
    this.code = outcome.code;
  }

  static is(value: unknown): value is RedeliveryRequestedError {
    return value instanceof Error && value.name === "RedeliveryRequestedError";
  }
}

/**
 * The retry directive for a thrown delivery error, in the shape `@vercel/queue`'s
 * `retry` callback expects: `{ afterSeconds }` to redeliver, `{ acknowledge: true }` to stop.
 */
export function retryDirectiveFor(
  error: unknown,
  deliveryCount: number,
  maxDeliveries: number,
): { readonly afterSeconds: number } | { readonly acknowledge: true } {
  if (RedeliveryRequestedError.is(error)) return { afterSeconds: error.afterSeconds };
  // An unexpected error escaped the processing service (for example the database was
  // unreachable while claiming). Back off, and stop once the delivery budget is spent:
  // the document stays recoverable from the dashboard.
  if (!hasDeliveriesLeft(deliveryCount, maxDeliveries)) return { acknowledge: true };
  return { afterSeconds: retryDelaySeconds(deliveryCount) };
}
