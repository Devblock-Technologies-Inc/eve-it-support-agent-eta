import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { readEnv } from "@core/config/env";
import { BrandMark } from "@/components/shell/brand";
import { getPagePrincipal } from "@/server/access";
import { AccessForm } from "./access-form";

export const metadata: Metadata = { title: "Access" };

export default async function AccessPage() {
  await connection();
  if (readEnv().access.accessKey === undefined || (await getPagePrincipal()) !== null) redirect("/");
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border bg-card p-8 shadow-sm">
        <div className="space-y-3">
          <BrandMark className="size-9" />
          <div className="space-y-1">
            <h1 className="font-semibold text-xl tracking-tight">IT Ops Console</h1>
            <p className="text-muted-foreground text-sm">
              This deployment requires an access key. Ask the person who shared the demo for it.
            </p>
          </div>
        </div>
        <AccessForm />
      </div>
    </main>
  );
}
