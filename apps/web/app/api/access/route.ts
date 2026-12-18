import { z } from "zod";
import { ACCESS_COOKIE_NAME, constantTimeEquals } from "@core/auth/principal";
import { readEnv } from "@core/config/env";
import { errorResponse } from "@/server/http";

const BodySchema = z.object({ key: z.string().min(1).max(512) });

/** Exchanges the shared access key for an httpOnly cookie (deployed demos with APP_ACCESS_KEY). */
export async function POST(request: Request): Promise<Response> {
  const accessKey = readEnv().access.accessKey;
  if (accessKey === undefined) return new Response(null, { status: 204 });
  const parsed = BodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !constantTimeEquals(parsed.data.key, accessKey)) {
    return errorResponse(401, "INVALID_ACCESS_KEY", "That access key is not valid.");
  }
  const secure = new URL(request.url).protocol === "https:";
  return new Response(null, {
    status: 204,
    headers: {
      "set-cookie": `${ACCESS_COOKIE_NAME}=${encodeURIComponent(parsed.data.key)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200${secure ? "; Secure" : ""}`,
      "cache-control": "no-store",
    },
  });
}

export async function DELETE(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": `${ACCESS_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` },
  });
}
