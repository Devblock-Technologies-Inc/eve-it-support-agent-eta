import type { ReactNode } from "react";
import { getPlatformStatus } from "@core/config/platform-status";
import { Brand } from "./brand";
import { MobileNav } from "./mobile-nav";
import { PlatformStatusPanel } from "./platform-status";
import { SidebarNav } from "./sidebar-nav";

export function AppShell({ children }: { readonly children: ReactNode }) {
  const status = getPlatformStatus();
  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:shadow-md"
      >
        Skip to content
      </a>
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col gap-6 border-sidebar-border border-r bg-sidebar p-4 lg:flex">
        <div className="px-1 pt-1">
          <Brand />
        </div>
        <nav aria-label="Primary">
          <SidebarNav />
        </nav>
        <div className="mt-auto">
          <PlatformStatusPanel status={status} />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileNav brand={<Brand />} status={<PlatformStatusPanel status={status} />} />
        <main id="main" className="flex min-w-0 flex-1 flex-col">
          {children}
        </main>
      </div>
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly actions?: ReactNode;
  readonly eyebrow?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 space-y-1">
        {eyebrow ? <div className="text-muted-foreground text-xs">{eyebrow}</div> : null}
        <h1 className="font-semibold text-2xl tracking-tight">{title}</h1>
        {description ? <p className="max-w-2xl text-muted-foreground text-sm">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
