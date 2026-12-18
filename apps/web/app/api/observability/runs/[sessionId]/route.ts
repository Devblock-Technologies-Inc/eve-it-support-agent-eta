import { getRunDetail } from "@core/observability/service";
import { authorize, errorResponse, json, toErrorResponse } from "@/server/http";

/** The recorded execution of one agent run: turns, model calls, tool/skill/subagent calls. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
): Promise<Response> {
  const principal = authorize(request);
  if (principal instanceof Response) return principal;
  const { sessionId } = await params;
  if (!/^[\w.:-]{1,200}$/.test(sessionId)) return errorResponse(404, "NOT_FOUND", "Run not found.");
  try {
    const detail = await getRunDetail(sessionId);
    return detail === null ? errorResponse(404, "NOT_FOUND", "Run not found.") : json(detail);
  } catch (error) {
    return toErrorResponse(error, "observability.run_detail");
  }
}
