import { z } from "zod";
import { getDocumentServices } from "@core/documents/composition";
import { authorize, errorResponse, toErrorResponse } from "@/server/http";

/**
 * Streams a stored PDF to an authorized caller. Blobs are private, so this route is the
 * only way a browser can read one; responses are never cached by shared caches.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const principal = authorize(request);
  if (principal instanceof Response) return principal;
  const { documentId } = await params;
  if (!z.uuid().safeParse(documentId).success) return errorResponse(404, "NOT_FOUND", "Document not found.");
  try {
    const services = await getDocumentServices();
    const record = await services.repository.getForWorkspace(principal.workspaceId, documentId);
    if (record === null) return errorResponse(404, "NOT_FOUND", "Document not found.");
    const stored = await services.storage.open(record.blobPathname);
    if (stored === null) return errorResponse(404, "NOT_FOUND", "The stored file no longer exists.");
    const asciiName = record.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
    return new Response(stored.stream, {
      headers: {
        "content-type": "application/pdf",
        "content-length": String(stored.sizeBytes),
        "content-disposition": `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(record.fileName)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (error) {
    return toErrorResponse(error, "documents.file");
  }
}
