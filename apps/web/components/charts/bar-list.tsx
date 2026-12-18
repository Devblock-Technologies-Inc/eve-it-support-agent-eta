import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface BarListItem {
  readonly id: string;
  readonly label: ReactNode;
  readonly value: number;
  /** Secondary detail shown on hover/focus and to screen readers. */
  readonly detail?: string;
  readonly adornment?: ReactNode;
}

/**
 * Ranked horizontal bars. One series, one color (slot 1). Bars grow from a square
 * baseline to a 4px rounded data end; the value sits at the row end, never on the bar.
 */
export function BarList({
  items,
  formatValue,
  color = "var(--chart-1)",
  className,
}: {
  readonly items: readonly BarListItem[];
  readonly formatValue: (value: number) => string;
  readonly color?: string;
  readonly className?: string;
}) {
  const max = Math.max(0, ...items.map((item) => item.value));
  return (
    <ul className={cn("flex flex-col gap-3", className)}>
      {items.map((item) => {
        const share = max === 0 ? 0 : item.value / max;
        return (
          <li
            key={item.id}
            className="group rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            tabIndex={item.detail ? 0 : undefined}
            title={item.detail}
          >
            <div className="mb-1 flex items-center justify-between gap-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate">{item.label}</span>
                {item.adornment}
              </span>
              <span className="shrink-0 font-medium tabular">{formatValue(item.value)}</span>
            </div>
            <div className="h-2 w-full" aria-hidden="true">
              <div
                className="h-2 rounded-r-[4px] transition-[width,opacity] duration-300 group-hover:opacity-85"
                style={{ width: `${Math.max(item.value > 0 ? 1.5 : 0, share * 100)}%`, background: color }}
              />
            </div>
            {item.detail ? <span className="sr-only">{item.detail}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
