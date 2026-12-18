/**
 * Typed application errors.
 *
 * Every error that crosses a boundary (HTTP response, queue retry directive, persisted
 * document record) carries a stable machine-readable `code`. Messages are written for
 * operators and never include secrets or document contents.
 */

export type DocumentErrorCode =
  | "INVALID_MESSAGE"
  | "DOCUMENT_NOT_FOUND"
  | "FILE_EMPTY"
  | "FILE_TOO_LARGE"
  | "NOT_A_PDF"
  | "PDF_TRUNCATED"
  | "PDF_ENCRYPTED"
  | "PDF_UNREADABLE"
  | "NO_EXTRACTABLE_TEXT"
  | "STORAGE_UNAVAILABLE"
  | "SUMMARIZER_UNAVAILABLE"
  | "SUMMARIZER_FAILED"
  | "SUMMARIZER_INVALID_OUTPUT"
  | "SUMMARIZER_TIMEOUT"
  | "QUEUE_PUBLISH_FAILED"
  | "LEASE_LOST"
  | "DATABASE_ERROR"
  | "UNEXPECTED";

/** A failure while validating, extracting, or summarizing a document. */
export class DocumentProcessingError extends Error {
  override readonly name = "DocumentProcessingError";
  readonly code: DocumentErrorCode;
  /** Whether another delivery of the same message can reasonably succeed. */
  readonly retryable: boolean;

  constructor(
    code: DocumentErrorCode,
    message: string,
    options: { readonly retryable: boolean; readonly cause?: unknown },
  ) {
    super(message, { cause: options.cause });
    this.code = code;
    this.retryable = options.retryable;
  }

  static is(value: unknown): value is DocumentProcessingError {
    return value instanceof Error && value.name === "DocumentProcessingError" && "code" in value;
  }
}

/** Invalid client input. Maps to HTTP 400/413/415/422. */
export class InputValidationError extends Error {
  override readonly name = "InputValidationError";
  readonly code: string;
  readonly status: 400 | 413 | 415 | 422;

  constructor(code: string, message: string, status: 400 | 413 | 415 | 422 = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }

  static is(value: unknown): value is InputValidationError {
    return value instanceof Error && value.name === "InputValidationError";
  }
}

/** A required integration (database, storage, queue…) is not configured. Maps to HTTP 503. */
export class ConfigurationError extends Error {
  override readonly name = "ConfigurationError";
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }

  static is(value: unknown): value is ConfigurationError {
    return value instanceof Error && value.name === "ConfigurationError";
  }
}

export class NotFoundError extends Error {
  override readonly name = "NotFoundError";
  readonly code = "NOT_FOUND";

  static is(value: unknown): value is NotFoundError {
    return value instanceof Error && value.name === "NotFoundError";
  }
}

/** A short, log-safe description of any thrown value. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return error.message || error.name;
  if (typeof error === "string") return error;
  return "Unknown error";
}
