import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * KPI tile: a sentence-case label, a proportional-figure value, and an optional hint.
 * Values never wear a data color; state is conveyed by an icon + label where needed.
 */
export function Stat({
  label,
  value,
  hint,
  icon,
  className,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly hint?: ReactNode;
  readonly icon?: ReactNode;
  readonly className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 rounded-xl border bg-card px-4 py-3.5", className)}>
      <div className="flex items-center gap-1.5 text-muted-foreground text-xs [&_svg]:size-3.5">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="truncate font-semibold text-2xl tracking-tight">{value}</div>
      {hint ? <div className="truncate text-muted-foreground text-xs">{hint}</div> : null}
    </div>
  );
}

export function StatGrid({ className, children }: { readonly className?: string; readonly children: ReactNode }) {
  return (
    <div className={cn("grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6", className)}>{children}</div>
  );
}
