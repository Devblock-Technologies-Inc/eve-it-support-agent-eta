import { z } from "zod";
import { getDocumentServices } from "@core/documents/composition";
import { toDocumentDto, toDocumentEventDto, type DocumentDetailDto } from "@core/documents/dto";
import { getDocumentDetail } from "@core/documents/service";
import { authorize, errorResponse, json, toErrorResponse } from "@/server/http";

const IdSchema = z.uuid();

export async function GET(
  request: Request,
  { params }: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const principal = authorize(request);
  if (principal instanceof Response) return principal;
  const { documentId } = await params;
  if (!IdSchema.safeParse(documentId).success) return errorResponse(404, "NOT_FOUND", "Document not found.");
  try {
    const services = await getDocumentServices();
    const { record, events } = await getDocumentDetail(services.repository, principal, documentId);
    const body: DocumentDetailDto = { document: toDocumentDto(record), events: events.map(toDocumentEventDto) };
    return json(body);
  } catch (error) {
    return toErrorResponse(error, "documents.detail");
  }
}
