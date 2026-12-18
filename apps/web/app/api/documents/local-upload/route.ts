import { readEnv } from "@core/config/env";
import { inspectPdfHeader } from "@core/documents/pdf";
import { LocalFileStorage } from "@core/storage/local";
import { parseDocumentPathname } from "@core/storage/types";
import { authorize, errorResponse, json, toErrorResponse } from "@/server/http";

/**
 * DEVELOPMENT FALLBACK — used only when Vercel Blob is not configured outside Vercel.
 * Accepts the PDF as the raw request body and writes it to local storage. Deployed
 * environments always upload directly to private Vercel Blob instead (see ../upload).
 */
export async function POST(request: Request): Promise<Response> {
  const env = readEnv();
  if (env.storage.driver !== "local" || env.runtime.isVercel) {
    return errorResponse(404, "NOT_AVAILABLE", "Local uploads are only available in development without Vercel Blob.");
  }
  const principal = authorize(request);
  if (principal instanceof Response) return principal;

  const pathname = new URL(request.url).searchParams.get("pathname") ?? "";
  const parsed = parseDocumentPathname(pathname);
  if (parsed === null || parsed.workspaceId !== principal.workspaceId) {
    return errorResponse(400, "INVALID_PATHNAME", "The upload pathname is not valid for this workspace.");
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > env.documents.maxBytes) {
    return errorResponse(413, "FILE_TOO_LARGE", "The file exceeds the upload limit.");
  }

  try {
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength === 0) return errorResponse(422, "FILE_EMPTY", "The file is empty.");
    if (bytes.byteLength > env.documents.maxBytes) {
      return errorResponse(413, "FILE_TOO_LARGE", "The file exceeds the upload limit.");
    }
    if (inspectPdfHeader(bytes) === null) {
      return errorResponse(415, "NOT_A_PDF", "The file content is not a PDF.");
    }
    const stored = await new LocalFileStorage(env.storage.localDirectory).write(pathname, bytes);
    return json({ pathname: stored.pathname, sizeBytes: stored.sizeBytes }, { status: 201 });
  } catch (error) {
    return toErrorResponse(error, "documents.local_upload");
  }
}
