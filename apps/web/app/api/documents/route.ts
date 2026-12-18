import { z } from "zod";
import { getDocumentServices } from "@core/documents/composition";
import { toDocumentDto, toPipelineMetricsDto, type DocumentsOverviewDto } from "@core/documents/dto";
import { getDocumentsOverview, registerUploadedDocument } from "@core/documents/service";
import { queueSettingsDto } from "@core/observability/service";
import { authorize, errorResponse, json, toErrorResponse } from "@/server/http";

const RegisterBodySchema = z.object({
  pathname: z.string().min(1).max(512),
  fileName: z.string().min(1).max(255),
});

/** Document history and pipeline metrics for the caller's workspace (polled by the UI). */
export async function GET(request: Request): Promise<Response> {
  const principal = authorize(request);
  if (principal instanceof Response) return principal;
  try {
    const services = await getDocumentServices();
    const { documents, metrics } = await getDocumentsOverview(services.repository, principal, { limit: 50 });
    const now = new Date();
    const body: DocumentsOverviewDto = {
      documents: documents.map((document) => toDocumentDto(document, now)),
      metrics: toPipelineMetricsDto(metrics),
      queue: queueSettingsDto(),
      generatedAt: now.toISOString(),
    };
    return json(body);
  } catch (error) {
    return toErrorResponse(error, "documents.list");
  }
}

/**
 * Registers a PDF the browser uploaded directly to storage and publishes it to the
 * processing queue. The server re-verifies the stored file's size and PDF signature.
 */
export async function POST(request: Request): Promise<Response> {
  const principal = authorize(request);
  if (principal instanceof Response) return principal;
  const parsed = RegisterBodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorResponse(400, "INVALID_BODY", "Expected { pathname, fileName }.");
  try {
    const services = await getDocumentServices();
    const record = await registerUploadedDocument(services, principal, parsed.data);
    return json(toDocumentDto(record), { status: 201 });
  } catch (error) {
    return toErrorResponse(error, "documents.register");
  }
}
