import { describe, expect, it } from "vitest";
import {
  boundTextForModel,
  extractPdfText,
  hasEofMarker,
  inspectPdfHeader,
  normalizeExtractedText,
  validatePdfBytes,
} from "../../core/documents/pdf";
import { DocumentProcessingError } from "../../core/shared/errors";
import { createTextPdf, INCIDENT_REPORT_PAGES } from "../fixtures/pdf";

const bytes = (text: string) => new Uint8Array(Buffer.from(text, "latin1"));

function expectCode(run: () => unknown, code: string) {
  try {
    run();
  } catch (error) {
    expect(DocumentProcessingError.is(error)).toBe(true);
    expect((error as DocumentProcessingError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}`);
}

describe("PDF signature validation", () => {
  it("finds the header and version", () => {
    expect(inspectPdfHeader(bytes("%PDF-1.7\n..."))).toEqual({ version: "1.7", offset: 0 });
  });

  it("tolerates leading bytes before the header, as PDF readers do", () => {
    expect(inspectPdfHeader(bytes("\n\n  %PDF-2.0\n"))?.version).toBe("2.0");
  });

  it("rejects files whose content is not a PDF regardless of name", () => {
    expect(inspectPdfHeader(bytes("<html><body>not a pdf</body></html>"))).toBeNull();
    expect(inspectPdfHeader(bytes("PK\u0003\u0004 zip archive"))).toBeNull();
  });

  it("detects the end-of-file marker", () => {
    expect(hasEofMarker(bytes("%PDF-1.4 ... %%EOF\n"))).toBe(true);
    expect(hasEofMarker(bytes("%PDF-1.4 ... truncated"))).toBe(false);
  });

  it("classifies empty, oversized, non-PDF and truncated files as non-retryable", () => {
    expectCode(() => validatePdfBytes(new Uint8Array(), 1024), "FILE_EMPTY");
    expectCode(() => validatePdfBytes(new Uint8Array(2048).fill(32), 1024), "FILE_TOO_LARGE");
    expectCode(() => validatePdfBytes(bytes("plain text file"), 1024), "NOT_A_PDF");
    expectCode(() => validatePdfBytes(bytes("%PDF-1.4\n1 0 obj"), 1024), "PDF_TRUNCATED");
  });

  it("accepts a well-formed generated PDF", () => {
    const pdf = createTextPdf(INCIDENT_REPORT_PAGES);
    expect(validatePdfBytes(pdf, 1024 * 1024).version).toBe("1.4");
  });
});

describe("PDF text extraction", () => {
  it("extracts text from every page with page markers", async () => {
    const result = await extractPdfText(createTextPdf(INCIDENT_REPORT_PAGES), { maxPages: 10 });
    expect(result.pageCount).toBe(2);
    expect(result.pagesRead).toBe(2);
    expect(result.text).toContain("[Page 1]");
    expect(result.text).toContain("ERP Database Slowdown");
    expect(result.text).toContain("missing index on the invoices table");
  });

  it("reads at most maxPages", async () => {
    const pages = Array.from({ length: 4 }, (_, index) => [`Section ${index + 1} describes a procedure in detail.`]);
    const result = await extractPdfText(createTextPdf(pages), { maxPages: 2 });
    expect(result.pageCount).toBe(4);
    expect(result.pagesRead).toBe(2);
    expect(result.text).not.toContain("Section 3");
  });

  it("rejects a PDF without extractable text", async () => {
    await expect(extractPdfText(createTextPdf([[]]), { maxPages: 5 })).rejects.toMatchObject({
      code: "NO_EXTRACTABLE_TEXT",
      retryable: false,
    });
  });

  it("rejects bytes that only look like a PDF", async () => {
    await expect(extractPdfText(bytes("%PDF-1.4\ngarbage that is not a pdf\n%%EOF"), { maxPages: 5 })).rejects.toMatchObject({
      code: "PDF_UNREADABLE",
      retryable: false,
    });
  });
});

describe("text normalization and bounding", () => {
  it("removes control characters and collapses whitespace", () => {
    expect(normalizeExtractedText("a\u0000b\u0007   c\t\td\r\n\n\n\n e  ")).toBe("a b c d\n\ne");
  });

  it("keeps short text unchanged", () => {
    expect(boundTextForModel("short text", 100)).toEqual({ text: "short text", truncated: false, omittedCharacters: 0 });
  });

  it("keeps the beginning and end of long text and marks the omission", () => {
    const sentences = Array.from({ length: 400 }, (_, index) => `Sentence number ${index} explains a detail.`).join(" ");
    const bounded = boundTextForModel(sentences, 2_000);
    expect(bounded.truncated).toBe(true);
    expect(bounded.text.length).toBeLessThan(2_200);
    expect(bounded.text).toContain("Sentence number 0 ");
    expect(bounded.text).toContain("Sentence number 399");
    expect(bounded.text).toMatch(/characters omitted for length/);
    expect(bounded.omittedCharacters).toBeGreaterThan(0);
  });
});
