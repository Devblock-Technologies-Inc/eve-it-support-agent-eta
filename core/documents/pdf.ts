import { DocumentProcessingError } from "../shared/errors";

/**
 * PDF validation and text extraction. Deterministic application code: the model never
 * sees bytes, only validated, normalized, size-bounded text.
 *
 * File names, browser MIME types, and Blob content types are all client-declared, so the
 * signature check below is the authority on "is this a PDF".
 */

const HEADER_SEARCH_BYTES = 1024;
const TRAILER_SEARCH_BYTES = 2048;
const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const EOF_MARKER = [0x25, 0x25, 0x45, 0x4f, 0x46]; // %%EOF

export interface PdfHeaderInfo {
  readonly version: string;
  readonly offset: number;
}

/**
 * Finds the `%PDF-x.y` header. The PDF specification allows the header anywhere in the
 * first 1024 bytes, and readers tolerate leading junk, so we do too.
 */
export function inspectPdfHeader(bytes: Uint8Array): PdfHeaderInfo | null {
  const limit = Math.min(bytes.length, HEADER_SEARCH_BYTES) - PDF_HEADER.length;
  for (let offset = 0; offset <= limit; offset += 1) {
    if (PDF_HEADER.every((byte, index) => bytes[offset + index] === byte)) {
      const versionBytes = bytes.slice(offset + 5, offset + 8);
      const version = new TextDecoder("latin1").decode(versionBytes);
      if (/^\d\.\d$/.test(version)) return { version, offset };
    }
  }
  return null;
}

export function hasEofMarker(bytes: Uint8Array): boolean {
  const start = Math.max(0, bytes.length - TRAILER_SEARCH_BYTES);
  for (let offset = bytes.length - EOF_MARKER.length; offset >= start; offset -= 1) {
    if (EOF_MARKER.every((byte, index) => bytes[offset + index] === byte)) return true;
  }
  return false;
}

/** Validates the complete file. Throws a non-retryable error for anything that isn't a usable PDF. */
export function validatePdfBytes(bytes: Uint8Array, maxBytes: number): PdfHeaderInfo {
  if (bytes.length === 0) {
    throw new DocumentProcessingError("FILE_EMPTY", "The file is empty.", { retryable: false });
  }
  if (bytes.length > maxBytes) {
    throw new DocumentProcessingError(
      "FILE_TOO_LARGE",
      `The file is ${formatMegabytes(bytes.length)}; the limit is ${formatMegabytes(maxBytes)}.`,
      { retryable: false },
    );
  }
  const header = inspectPdfHeader(bytes);
  if (header === null) {
    throw new DocumentProcessingError(
      "NOT_A_PDF",
      "The file does not start with a PDF signature (%PDF-).",
      { retryable: false },
    );
  }
  if (!hasEofMarker(bytes)) {
    throw new DocumentProcessingError(
      "PDF_TRUNCATED",
      "The PDF has no end-of-file marker; it may be truncated or corrupted.",
      { retryable: false },
    );
  }
  return header;
}

export interface ExtractedPdfText {
  readonly pageCount: number;
  readonly pagesRead: number;
  readonly text: string;
  readonly characters: number;
}

/**
 * Extracts text with unpdf (a serverless build of PDF.js). Reads at most `maxPages`.
 * Encrypted and unparseable files become non-retryable errors.
 */
export async function extractPdfText(
  bytes: Uint8Array,
  options: { readonly maxPages: number },
): Promise<ExtractedPdfText> {
  const { extractText, getDocumentProxy } = await import("unpdf");

  let document: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    // PDF.js may transfer the buffer it is given; pass a copy so callers keep theirs.
    // Text extraction only: nothing is rendered, so no font program is ever evaluated.
    document = await getDocumentProxy(new Uint8Array(bytes));
  } catch (error) {
    throw classifyPdfError(error);
  }

  try {
    const pageCount = document.numPages;
    const pagesRead = Math.min(pageCount, options.maxPages);
    const pages = Array.from({ length: pagesRead }, (_, index) => index + 1);
    const { text } = await extractText(document, { mergePages: false, pages });
    const normalized = normalizeExtractedText(
      text.map((pageText, index) => `[Page ${index + 1}]\n${pageText}`).join("\n\n"),
    );
    const meaningful = normalized.replace(/\[Page \d+\]/g, "").replace(/\s+/g, "");
    if (meaningful.length < 20) {
      throw new DocumentProcessingError(
        "NO_EXTRACTABLE_TEXT",
        "No extractable text was found. The PDF may contain only scanned images, which require OCR.",
        { retryable: false },
      );
    }
    return { pageCount, pagesRead, text: normalized, characters: normalized.length };
  } catch (error) {
    if (DocumentProcessingError.is(error)) throw error;
    throw classifyPdfError(error);
  } finally {
    await document.loadingTask.destroy().catch(() => undefined);
  }
}

function classifyPdfError(error: unknown): DocumentProcessingError {
  const name = error instanceof Error ? error.name : "";
  if (name === "PasswordException") {
    return new DocumentProcessingError(
      "PDF_ENCRYPTED",
      "The PDF is password-protected. Remove the password and upload it again.",
      { retryable: false, cause: error },
    );
  }
  return new DocumentProcessingError(
    "PDF_UNREADABLE",
    "The PDF could not be parsed. It may be corrupted or use unsupported features.",
    { retryable: false, cause: error },
  );
}

/** Removes control characters, collapses whitespace, and limits blank lines. */
export function normalizeExtractedText(text: string): string {
  return (
    text
      // Keep tabs and newlines; drop other C0/C1 controls and unpaired surrogates.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, " ")
      .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t\u00A0]+/g, " ")
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

export interface BoundedText {
  readonly text: string;
  readonly truncated: boolean;
  readonly omittedCharacters: number;
}

/**
 * Bounds the text sent to the model. Keeps the beginning and the end (where conclusions
 * and totals usually live) and marks the omission explicitly so the summary can say so.
 */
export function boundTextForModel(text: string, maxCharacters: number): BoundedText {
  if (text.length <= maxCharacters) return { text, truncated: false, omittedCharacters: 0 };
  const headLength = Math.floor(maxCharacters * 0.8);
  const tailLength = maxCharacters - headLength;
  const head = cutAtBoundary(text.slice(0, headLength), "end");
  const tail = cutAtBoundary(text.slice(text.length - tailLength), "start");
  const omitted = text.length - head.length - tail.length;
  return {
    text: `${head}\n\n[… ${omitted.toLocaleString("en-US")} characters omitted for length …]\n\n${tail}`,
    truncated: true,
    omittedCharacters: omitted,
  };
}

function cutAtBoundary(segment: string, keep: "start" | "end"): string {
  const boundary = /[.!?]\s|\n/g;
  if (keep === "end") {
    let last = -1;
    for (const match of segment.matchAll(boundary)) last = match.index + match[0].length;
    return last > segment.length * 0.6 ? segment.slice(0, last).trimEnd() : segment.trimEnd();
  }
  const first = boundary.exec(segment);
  return first !== null && first.index < segment.length * 0.4
    ? segment.slice(first.index + first[0].length).trimStart()
    : segment.trimStart();
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
