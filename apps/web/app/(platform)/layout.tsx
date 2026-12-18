import { connection } from "next/server";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { requirePageAccess } from "@/server/access";

export default async function PlatformLayout({ children }: { readonly children: ReactNode }) {
  // Render per request: access control and the platform status panel read runtime
  // configuration, which must never be baked into prerendered HTML at build time.
  await connection();
  await requirePageAccess();
  return <AppShell>{children}</AppShell>;
}
