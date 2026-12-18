import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  ACCESS_COOKIE_NAME,
  DEFAULT_WORKSPACE_ID,
  constantTimeEquals,
  type Principal,
} from "@core/auth/principal";
import { readEnv } from "@core/config/env";

/** The page-level equivalent of `authorize()` for Server Components. */
export async function getPagePrincipal(): Promise<Principal | null> {
  const accessKey = readEnv().access.accessKey;
  if (accessKey === undefined) {
    return { id: "public-demo", workspaceId: DEFAULT_WORKSPACE_ID, mode: "public-demo" };
  }
  const presented = (await cookies()).get(ACCESS_COOKIE_NAME)?.value;
  if (presented === undefined || !constantTimeEquals(presented, accessKey)) return null;
  return { id: "access-key-holder", workspaceId: DEFAULT_WORKSPACE_ID, mode: "access-key" };
}

export async function requirePageAccess(): Promise<Principal> {
  const principal = await getPagePrincipal();
  if (principal === null) redirect("/access");
  return principal;
}
