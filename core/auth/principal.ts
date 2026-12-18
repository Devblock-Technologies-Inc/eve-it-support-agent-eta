import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Server-side authorization boundary for application routes.
 *
 * Every document and observability operation runs for a `Principal`, and every query is
 * scoped to `principal.workspaceId`. Two modes ship:
 *
 * - `access-key`: set `APP_ACCESS_KEY` and callers must present it (httpOnly cookie set by
 *   /access, or the `x-app-access-key` header). Use this for deployed demos, ideally
 *   together with Vercel Deployment Protection.
 * - `public-demo`: without `APP_ACCESS_KEY`, everyone shares the demo workspace. This
 *   mirrors the existing eve channel, which is configured with `none()` for a public demo.
 *
 * Replace `resolvePrincipal` with your identity provider (Auth.js, Clerk, Sign in with
 * Vercel…) to get per-user workspaces; nothing else changes.
 */
export interface Principal {
  readonly id: string;
  readonly workspaceId: string;
  readonly mode: "public-demo" | "access-key";
}

export const ACCESS_COOKIE_NAME = "app_access";
export const ACCESS_HEADER_NAME = "x-app-access-key";
export const DEFAULT_WORKSPACE_ID = "default";

export type AuthorizationMode = Principal["mode"];

export function authorizationMode(accessKey: string | undefined): AuthorizationMode {
  return accessKey === undefined ? "public-demo" : "access-key";
}

/** Resolves the caller, or `null` when the request must be rejected with 401. */
export function resolvePrincipal(request: Request, accessKey: string | undefined): Principal | null {
  if (accessKey === undefined) {
    return { id: "public-demo", workspaceId: DEFAULT_WORKSPACE_ID, mode: "public-demo" };
  }
  const presented =
    request.headers.get(ACCESS_HEADER_NAME) ?? readCookie(request.headers.get("cookie"), ACCESS_COOKIE_NAME);
  if (presented === null || !constantTimeEquals(presented, accessKey)) return null;
  return { id: "access-key-holder", workspaceId: DEFAULT_WORKSPACE_ID, mode: "access-key" };
}

/** Compares secrets without leaking their length or content through timing. */
export function constantTimeEquals(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function readCookie(header: string | null, name: string): string | null {
  if (header === null) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() === name) {
      try {
        return decodeURIComponent(part.slice(separator + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}
