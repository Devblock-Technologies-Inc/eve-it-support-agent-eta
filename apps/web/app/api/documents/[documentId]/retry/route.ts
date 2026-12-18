import { z } from "zod";
import { getDocumentServices } from "@core/documents/composition";
import { toDocumentDto } from "@core/documents/dto";
import { requestDocumentRecovery } from "@core/documents/service";
import { authorize, errorResponse, json, toErrorResponse } from "@/server/http";

/** Manual recovery: reprocess a failed, unpublished, or stalled document as a new generation. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const principal = authorize(request);
  if (principal instanceof Response) return principal;
  const { documentId } = await params;
  if (!z.uuid().safeParse(documentId).success) return errorResponse(404, "NOT_FOUND", "Document not found.");
  try {
    const record = await requestDocumentRecovery(await getDocumentServices(), principal, documentId);
    return json(toDocumentDto(record), { status: 202 });
  } catch (error) {
    return toErrorResponse(error, "documents.retry");
  }
}
