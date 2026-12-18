/**
 * Builds small, valid PDF files in memory for tests: one Helvetica text object per page,
 * with a correct cross-reference table so PDF.js parses them without repairs.
 */
export function createTextPdf(pages: readonly (readonly string[])[]): Uint8Array {
  const objects: string[] = [];
  const pageCount = pages.length;
  const fontObject = 3 + pageCount * 2;
  const pageObjectIds = pages.map((_, index) => 3 + index * 2);

  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageCount} >>`;
  pages.forEach((lines, index) => {
    const pageId = 3 + index * 2;
    const contentId = pageId + 1;
    const content = [
      "BT",
      "/F1 12 Tf",
      "72 720 Td",
      "16 TL",
      ...lines.map((line) => `(${escapePdfText(line)}) Tj T*`),
      "ET",
    ].join("\n");
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 ${fontObject} 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`;
  });
  objects[fontObject] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";

  let body = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n";
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(body, "latin1");
    body += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    body += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(body, "latin1"));
}

function escapePdfText(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export const INCIDENT_REPORT_PAGES: readonly (readonly string[])[] = [
  [
    "Incident Postmortem: ERP Database Slowdown",
    "Date: 2026-11-04. Severity: P2. Duration: 47 minutes.",
    "Summary: Between 14:05 and 14:52 UTC, ERP users experienced timeouts.",
    "The SQL Server instance SQLPROD01 reached 87 percent CPU.",
  ],
  [
    "Root cause: a missing index on the invoices table caused a blocking chain.",
    "Resolution: the index was added and the blocking session was terminated.",
    "Action items: add index monitoring and review query plans weekly.",
  ],
];
