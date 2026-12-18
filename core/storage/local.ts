import { DocumentProcessingError } from "../shared/errors";
import {
  parseDocumentPathname,
  readStreamHead,
  readStreamWithLimit,
  type DocumentStorage,
  type StoredObjectInfo,
  type StoredObjectStream,
} from "./types";

/**
 * DEVELOPMENT FALLBACK — not Vercel Blob.
 *
 * Stores uploads on the local filesystem so the pipeline can run on a laptop without a
 * Blob store. `readEnv()` selects it only when no Blob credentials exist outside Vercel;
 * deployments always use `VercelBlobStorage`. Pathnames are validated against the same
 * pattern as Blob uploads, which also prevents path traversal.
 */
export class LocalFileStorage implements DocumentStorage {
  readonly driver = "local" as const;

  constructor(private readonly rootDirectory: string) {}

  async write(pathname: string, bytes: Uint8Array): Promise<StoredObjectInfo> {
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    const filePath = await this.resolve(pathname);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, bytes, { flag: "wx" });
    return { pathname, sizeBytes: bytes.byteLength, contentType: "application/pdf", uploadedAt: new Date() };
  }

  async stat(pathname: string): Promise<StoredObjectInfo | null> {
    const { stat } = await import("node:fs/promises");
    try {
      const info = await stat(await this.resolve(pathname));
      return {
        pathname,
        sizeBytes: info.size,
        contentType: "application/pdf",
        uploadedAt: info.mtime,
      };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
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
    const info = await this.stat(pathname);
    if (info === null) return null;
    const { createReadStream } = await import("node:fs");
    const { Readable } = await import("node:stream");
    const nodeStream = createReadStream(await this.resolve(pathname));
    return {
      stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>,
      sizeBytes: info.sizeBytes,
      contentType: info.contentType,
    };
  }

  async delete(pathname: string): Promise<void> {
    const { rm } = await import("node:fs/promises");
    await rm(await this.resolve(pathname), { force: true });
  }

  private async resolve(pathname: string): Promise<string> {
    if (parseDocumentPathname(pathname) === null) {
      throw new DocumentProcessingError("DOCUMENT_NOT_FOUND", "Invalid document pathname.", {
        retryable: false,
      });
    }
    const { resolve } = await import("node:path");
    return resolve(this.rootDirectory, pathname);
  }
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
