import "server-only";
import { readEnv } from "@core/config/env";
import { resolvePrincipal, type Principal } from "@core/auth/principal";
import { ConfigurationError, InputValidationError, NotFoundError, describeError } from "@core/shared/errors";
import { log } from "@core/shared/logger";
import type { ApiErrorDto } from "@core/documents/dto";

/** JSON error with a stable code. Never includes stack traces or internal details. */
export function errorResponse(status: number, code: string, message: string): Response {
  const body: ApiErrorDto = { error: { code, message } };
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Resolves the caller or returns the 401 response to send. */
export function authorize(request: Request): Principal | Response {
  const principal = resolvePrincipal(request, readEnv().access.accessKey);
  return principal ?? errorResponse(401, "UNAUTHORIZED", "Enter the access key to use this application.");
}

/** Maps domain errors to HTTP responses; unexpected errors are logged and hidden. */
export function toErrorResponse(error: unknown, context: string): Response {
  if (InputValidationError.is(error)) return errorResponse(error.status, error.code, error.message);
  if (NotFoundError.is(error)) return errorResponse(404, "NOT_FOUND", error.message || "Not found.");
  if (ConfigurationError.is(error)) return errorResponse(503, error.code, error.message);
  log("error", `${context}.unexpected_error`, { error: describeError(error) });
  return errorResponse(500, "INTERNAL_ERROR", "Something went wrong. The error was logged.");
}

export function json<T>(body: T, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("cache-control", "no-store");
  return Response.json(body, { ...init, headers });
}
