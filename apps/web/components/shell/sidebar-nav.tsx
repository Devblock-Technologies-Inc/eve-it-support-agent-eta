"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { NAV_ITEMS } from "./nav-items";

export function SidebarNav({ onNavigate }: { readonly onNavigate?: () => void }) {
  const pathname = usePathname();
  return (
    <ul className="flex flex-col gap-1">
      {NAV_ITEMS.map((item) => {
        const active = item.isActive(pathname);
        const Icon = item.icon;
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group flex items-start gap-3 rounded-lg px-3 py-2.5 outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                active ? "bg-card shadow-[0_0_0_1px_var(--border),0_1px_2px_rgb(0_0_0/0.04)]" : "hover:bg-accent/70",
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn("mt-0.5 size-4 shrink-0", active ? "text-foreground" : "text-muted-foreground group-hover:text-foreground")}
              />
              <span className="min-w-0">
                <span className={cn("block font-medium text-sm", !active && "text-foreground/85")}>{item.label}</span>
                <span className="block truncate text-muted-foreground text-xs">{item.description}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
