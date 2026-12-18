import { z } from "zod";
import type { Principal } from "@core/auth/principal";
import { readEnv } from "@core/config/env";
import { getDocumentServices } from "@core/documents/composition";
import { registerUploadedDocument } from "@core/documents/service";
import { parseDocumentPathname } from "@core/storage/types";
import { authorize, errorResponse, json, toErrorResponse } from "@/server/http";
import { log } from "@core/shared/logger";
import { describeError } from "@core/shared/errors";

/**
 * Vercel Blob client uploads (browser → Blob, bypassing the 4.5 MB function body limit).
 *
 * - `blob.generate-client-token` (`upload()` + `handleUpload`): needs BLOB_READ_WRITE_TOKEN.
 * - `blob.generate-presigned-url` (`uploadPresigned()` + `handleUploadPresigned`): works with
 *   the deployment's OIDC token, the default for new Blob store connections.
 * - `blob.upload-completed`: Vercel Blob's webhook; the SDK verifies its signature. It
 *   registers the document as a backstop for browsers that close before registering.
 *
 * Tokens are only issued to authorized callers, only for this workspace's pathname
 * pattern, only for `application/pdf`, and only up to the configured size.
 */

const TOKEN_TTL_MS = 10 * 60 * 1000;
const TokenPayloadSchema = z.object({ workspaceId: z.string(), fileName: z.string().max(255) });

export async function POST(request: Request): Promise<Response> {
  const env = readEnv();
  if (env.storage.driver !== "vercel-blob") {
    return errorResponse(404, "BLOB_NOT_CONFIGURED", "Vercel Blob is not configured; use the local upload route.");
  }

  const body = (await request.json().catch(() => null)) as { type?: unknown } | null;
  if (body === null || typeof body.type !== "string") return errorResponse(400, "INVALID_BODY", "Invalid upload event.");

  // Upload-completed callbacks come from Vercel Blob, signed; token requests come from users.
  let principal: Principal | null = null;
  if (body.type !== "blob.upload-completed") {
    const authorized = authorize(request);
    if (authorized instanceof Response) return authorized;
    principal = authorized;
  }

  const allowedContentTypes = ["application/pdf"];
  const maximumSizeInBytes = env.documents.maxBytes;

  const validatePathname = (pathname: string, clientPayload: string | null) => {
    const parsed = parseDocumentPathname(pathname);
    if (principal === null || parsed === null || parsed.workspaceId !== principal.workspaceId) {
      throw new Error("Upload pathname rejected");
    }
    const fileName = clientPayload === null ? parsed.safeFileName : clientPayload.slice(0, 255);
    return JSON.stringify({ workspaceId: principal.workspaceId, fileName });
  };

  const onUploadCompleted = async ({ blob, tokenPayload }: { blob: { pathname: string }; tokenPayload?: string | null }) => {
    let decoded: unknown = null;
    try {
      decoded = JSON.parse(tokenPayload ?? "null");
    } catch {
      return;
    }
    const payload = TokenPayloadSchema.safeParse(decoded);
    if (!payload.success) return;
    try {
      await registerUploadedDocument(
        await getDocumentServices(),
        { id: "blob-webhook", workspaceId: payload.data.workspaceId, mode: "public-demo" },
        { pathname: blob.pathname, fileName: payload.data.fileName },
      );
    } catch (error) {
      // The browser registers too; a rejected file was already reported to the user there.
      log("warn", "documents.upload_completed.register_failed", { error: describeError(error) });
    }
  };

  try {
    const blobClient = await import("@vercel/blob/client");
    if (env.storage.blobCredential === "read-write-token") {
      const result = await blobClient.handleUpload({
        body: body as Parameters<typeof blobClient.handleUpload>[0]["body"],
        request,
        onBeforeGenerateToken: async (pathname, clientPayload) => ({
          allowedContentTypes,
          maximumSizeInBytes,
          addRandomSuffix: false,
          allowOverwrite: false,
          validUntil: Date.now() + TOKEN_TTL_MS,
          tokenPayload: validatePathname(pathname, clientPayload),
        }),
        onUploadCompleted,
      });
      return json(result);
    }

    const { issueSignedToken } = await import("@vercel/blob");
    const result = await blobClient.handleUploadPresigned({
      body: body as Parameters<typeof blobClient.handleUploadPresigned>[0]["body"],
      request,
      getSignedToken: async (pathname, clientPayload) => {
        const tokenPayload = validatePathname(pathname, clientPayload);
        const validUntil = Date.now() + TOKEN_TTL_MS;
        const token = await issueSignedToken({
          pathname,
          operations: ["put"],
          validUntil,
          allowedContentTypes,
          maximumSizeInBytes,
        });
        return {
          token,
          urlOptions: { allowedContentTypes, maximumSizeInBytes, validUntil, allowOverwrite: false, tokenPayload },
        };
      },
      onUploadCompleted,
    });
    return json(result);
  } catch (error) {
    if (error instanceof Error && error.message === "Upload pathname rejected") {
      return errorResponse(400, "INVALID_PATHNAME", "The upload pathname is not valid for this workspace.");
    }
    return toErrorResponse(error, "documents.upload_token");
  }
}
