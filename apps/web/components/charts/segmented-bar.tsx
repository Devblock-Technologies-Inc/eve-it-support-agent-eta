import { cn } from "@/lib/utils";
import { formatPercent } from "@/lib/format";

export interface SegmentedBarPart {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
  /** Use dark label ink on light fills such as yellow and warning. */
  readonly darkLabel?: boolean;
}

/**
 * One whole split into at most six parts. Each block prints its share inside when it fits;
 * the legend names every part in block order with its value.
 */
export function SegmentedBar({
  parts,
  formatValue,
  ariaLabel,
  className,
}: {
  readonly parts: readonly SegmentedBarPart[];
  readonly formatValue: (value: number) => string;
  readonly ariaLabel: string;
  readonly className?: string;
}) {
  const total = parts.reduce((sum, part) => sum + Math.max(0, part.value), 0);
  const visible = parts.filter((part) => part.value > 0);
  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div
        role="img"
        aria-label={`${ariaLabel}: ${parts
          .map((part) => `${part.label} ${formatValue(part.value)} (${formatPercent(total === 0 ? 0 : part.value / total, 0)})`)
          .join(", ")}`}
        className="flex h-7 w-full gap-0.5 overflow-hidden rounded-[4px]"
      >
        {total === 0 ? (
          <div className="h-full w-full rounded-[4px] bg-muted" />
        ) : (
          visible.map((part) => {
            const share = part.value / total;
            return (
              <div
                key={part.id}
                title={`${part.label}: ${formatValue(part.value)} (${formatPercent(share, 0)})`}
                className="flex h-full min-w-1 items-center rounded-[4px] px-2"
                style={{ width: `${share * 100}%`, background: part.color }}
              >
                {share >= 0.12 ? (
                  <span className={cn("font-medium text-[11px] tabular", part.darkLabel ? "text-[#0b0b0b]" : "text-white")}>
                    {formatPercent(share, 0)}
                  </span>
                ) : null}
              </div>
            );
          })
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {parts.map((part) => (
          <li key={part.id} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-[3px]" style={{ background: part.color }} />
            <span className="text-muted-foreground">{part.label}</span>
            <span className="font-medium tabular">{formatValue(part.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
