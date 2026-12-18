import { DocumentProcessingError } from "../shared/errors";
import {
  readStreamHead,
  readStreamWithLimit,
  type DocumentStorage,
  type StoredObjectInfo,
  type StoredObjectStream,
} from "./types";

/**
 * Private Vercel Blob storage. Privacy is a store-level setting (create the store with
 * access "private"); every call still passes `access: "private"` explicitly.
 *
 * Credentials resolve inside the SDK: a read-write token (`BLOB_READ_WRITE_TOKEN`) or the
 * deployment's OIDC token with `BLOB_STORE_ID`. Nothing here returns a public URL.
 */
export class VercelBlobStorage implements DocumentStorage {
  readonly driver = "vercel-blob" as const;

  async stat(pathname: string): Promise<StoredObjectInfo | null> {
    const { head, BlobNotFoundError } = await import("@vercel/blob");
    try {
      const result = await head(pathname);
      return {
        pathname: result.pathname,
        sizeBytes: result.size,
        contentType: result.contentType,
        uploadedAt: result.uploadedAt,
      };
    } catch (error) {
      if (error instanceof BlobNotFoundError) return null;
      throw unavailable(error);
    }
  }

  async readHead(pathname: string, byteCount: number): Promise<Uint8Array> {
    const opened = await this.open(pathname);
    if (opened === null) return new Uint8Array();
    return readStreamHead(opened.stream, byteCount);
  }

  async read(pathname: string, options: { readonly maxBytes: number }): Promise<Uint8Array> {
    const opened = await this.open(pathname);
    if (opened === null) {
      throw new DocumentProcessingError("DOCUMENT_NOT_FOUND", "The stored PDF no longer exists.", {
        retryable: false,
      });
    }
    return readStreamWithLimit(
      opened.stream,
      options.maxBytes,
      () =>
        new DocumentProcessingError("FILE_TOO_LARGE", "The stored PDF exceeds the size limit.", {
          retryable: false,
        }),
    );
  }

  async open(pathname: string): Promise<StoredObjectStream | null> {
    const { get } = await import("@vercel/blob");
    try {
      const result = await get(pathname, { access: "private", useCache: false });
      if (result === null || result.statusCode !== 200) return null;
      return {
        stream: result.stream,
        sizeBytes: result.blob.size,
        contentType: result.blob.contentType,
      };
    } catch (error) {
      throw unavailable(error);
    }
  }

  async delete(pathname: string): Promise<void> {
    const { del } = await import("@vercel/blob");
    await del(pathname);
  }
}

function unavailable(error: unknown): DocumentProcessingError {
  return new DocumentProcessingError(
    "STORAGE_UNAVAILABLE",
    "Vercel Blob could not be reached. The read will be retried.",
    { retryable: true, cause: error },
  );
}
