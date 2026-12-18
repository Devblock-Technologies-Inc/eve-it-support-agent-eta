"use client";

import { useCallback, useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/utils";

export interface ChartSeries {
  readonly key: string;
  readonly label: string;
  /** A chart palette token, e.g. `var(--chart-1)`. Assigned in fixed order, never by rank. */
  readonly color: string;
}

export interface ChartPoint {
  readonly t: string;
  readonly values: Readonly<Record<string, number>>;
}

const MARGIN = { top: 10, right: 8, bottom: 24, left: 48 };

/**
 * A "nice" linear scale: a 1, 2, or 5 × 10^n step giving about `intervals` gridlines, with
 * a max that is a whole number of steps. Count data never gets fractional ticks.
 */
export function niceScale(rawMax: number, options: { readonly integer: boolean; readonly intervals?: number }) {
  const intervals = options.intervals ?? 3;
  if (!(rawMax > 0) || !Number.isFinite(rawMax)) return { max: 1, step: options.integer ? 1 : 0.5 };
  const rough = rawMax / intervals;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalized = rough / magnitude;
  let step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * magnitude;
  if (options.integer) step = Math.max(1, Math.round(step));
  return { max: Math.ceil(rawMax / step) * step, step };
}

function roundedTopBar(x: number, y: number, width: number, height: number, radius: number): string {
  const r = Math.min(radius, width / 2, height);
  return [
    `M${x},${y + height}`,
    `L${x},${y + r}`,
    `Q${x},${y} ${x + r},${y}`,
    `L${x + width - r},${y}`,
    `Q${x + width},${y} ${x + width},${y + r}`,
    `L${x + width},${y + height}`,
    "Z",
  ].join(" ");
}

/**
 * Time series as stacked columns or lines, measured to its container. Hover or arrow keys
 * move a crosshair that snaps to the nearest bucket and lists every series.
 */
export function TimeSeriesChart({
  data,
  series,
  variant,
  height = 180,
  formatValue,
  formatAxisTime,
  formatTooltipTime,
  ariaLabel,
  integerValues = true,
}: {
  readonly data: readonly ChartPoint[];
  readonly series: readonly ChartSeries[];
  readonly variant: "stacked-bars" | "lines";
  readonly height?: number;
  readonly formatValue: (value: number) => string;
  readonly formatAxisTime: (iso: string) => string;
  readonly formatTooltipTime: (iso: string) => string;
  readonly ariaLabel: string;
  /** Values are counts (runs, tokens, documents): ticks stay whole numbers. */
  readonly integerValues?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  const descriptionId = useId();

  const measure = useCallback((element: HTMLDivElement | null) => {
    if (element === null) return;
    setWidth(element.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry !== undefined) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const count = data.length;
  const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const innerHeight = height - MARGIN.top - MARGIN.bottom;
  const band = count > 0 ? innerWidth / count : 0;
  const totals = data.map((point) =>
    variant === "stacked-bars"
      ? series.reduce((sum, item) => sum + (point.values[item.key] ?? 0), 0)
      : Math.max(0, ...series.map((item) => point.values[item.key] ?? 0)),
  );
  const { max, step } = niceScale(Math.max(0, ...totals), { integer: integerValues });
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, index) => index * step);
  const y = (value: number) => MARGIN.top + innerHeight - (value / max) * innerHeight;
  const xCenter = (index: number) => MARGIN.left + band * index + band / 2;
  const barWidth = Math.max(2, Math.min(24, band * 0.62));
  const labelStep = Math.max(1, Math.ceil(count / Math.max(2, Math.floor(innerWidth / 72))));

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (band === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const index = Math.floor((event.clientX - bounds.left - MARGIN.left) / band);
    setActive(Math.min(count - 1, Math.max(0, index)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (count === 0) return;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      setActive((current) => Math.min(count - 1, Math.max(0, (current ?? count - 1) + delta)));
    } else if (event.key === "Home") {
      setActive(0);
    } else if (event.key === "End") {
      setActive(count - 1);
    } else if (event.key === "Escape") {
      setActive(null);
    }
  };

  const activePoint = active === null ? undefined : data[active];
  const tooltipLeft = active === null ? 0 : Math.min(Math.max(xCenter(active), 90), Math.max(90, width - 90));

  return (
    <div
      ref={measure}
      className="relative w-full rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      style={{ height }}
      tabIndex={0}
      role="group"
      aria-label={ariaLabel}
      aria-describedby={descriptionId}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((current) => current ?? (count > 0 ? count - 1 : null))}
      onBlur={() => setActive(null)}
    >
      <p id={descriptionId} className="sr-only">
        Use the left and right arrow keys to read each time bucket. A table view is also available.
      </p>
      {width > 0 && count > 0 ? (
        <svg
          width={width}
          height={height}
          className="block select-none"
          onPointerMove={onPointerMove}
          onPointerLeave={() => setActive(null)}
          aria-hidden="true"
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y(tick)}
                y2={y(tick)}
                stroke={tick === 0 ? "var(--chart-axis)" : "var(--chart-grid)"}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text
                x={MARGIN.left - 8}
                y={y(tick)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-muted-foreground text-[11px] tabular"
              >
                {formatValue(tick)}
              </text>
            </g>
          ))}

          {data.map((point, index) =>
            index % labelStep === 0 ? (
              <text
                key={point.t}
                x={xCenter(index)}
                y={height - 6}
                textAnchor="middle"
                className="fill-muted-foreground text-[11px] tabular"
              >
                {formatAxisTime(point.t)}
              </text>
            ) : null,
          )}

          {active !== null ? (
            <line
              x1={xCenter(active)}
              x2={xCenter(active)}
              y1={MARGIN.top}
              y2={MARGIN.top + innerHeight}
              stroke="var(--chart-axis)"
              strokeWidth={1}
              shapeRendering="crispEdges"
            />
          ) : null}

          {variant === "stacked-bars"
            ? data.map((point, index) => {
                const segments = series
                  .map((item) => ({ item, value: point.values[item.key] ?? 0 }))
                  .filter((segment) => segment.value > 0);
                let accumulated = 0;
                return (
                  <g key={point.t} opacity={active === null || active === index ? 1 : 0.55}>
                    {segments.map((segment, segmentIndex) => {
                      const bottom = y(accumulated);
                      accumulated += segment.value;
                      const top = y(accumulated);
                      const isTop = segmentIndex === segments.length - 1;
                      // 2px surface gap between touching segments.
                      const gapTop = isTop ? 0 : 1;
                      const gapBottom = segmentIndex === 0 ? 0 : 1;
                      const segmentHeight = Math.max(0, bottom - top - gapTop - gapBottom);
                      const x = xCenter(index) - barWidth / 2;
                      return isTop ? (
                        <path
                          key={segment.item.key}
                          d={roundedTopBar(x, top, barWidth, segmentHeight, 4)}
                          fill={segment.item.color}
                        />
                      ) : (
                        <rect
                          key={segment.item.key}
                          x={x}
                          y={top + gapTop}
                          width={barWidth}
                          height={segmentHeight}
                          fill={segment.item.color}
                        />
                      );
                    })}
                  </g>
                );
              })
            : series.map((item) => {
                const points = data.map((point, index) => [xCenter(index), y(point.values[item.key] ?? 0)] as const);
                const line = points.map(([x, yValue], index) => `${index === 0 ? "M" : "L"}${x},${yValue}`).join(" ");
                const first = points[0];
                const last = points.at(-1);
                const area =
                  series.length === 1 && first !== undefined && last !== undefined
                    ? `${line} L${last[0]},${y(0)} L${first[0]},${y(0)} Z`
                    : null;
                return (
                  <g key={item.key}>
                    {area !== null ? <path d={area} fill={item.color} opacity={0.1} /> : null}
                    <path d={line} fill="none" stroke={item.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                    {active !== null && points[active] !== undefined ? (
                      <circle
                        cx={points[active][0]}
                        cy={points[active][1]}
                        r={4}
                        fill={item.color}
                        stroke="var(--card)"
                        strokeWidth={2}
                      />
                    ) : null}
                  </g>
                );
              })}
        </svg>
      ) : null}

      {activePoint !== undefined ? (
        <div
          className="pointer-events-none absolute top-0 z-10 min-w-36 -translate-x-1/2 rounded-lg border bg-popover px-3 py-2 text-xs shadow-md"
          style={{ left: tooltipLeft }}
        >
          <p className="mb-1.5 text-muted-foreground">{formatTooltipTime(activePoint.t)}</p>
          <ul className="space-y-1">
            {series.map((item) => (
              <li key={item.key} className="flex items-center gap-2">
                <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ background: item.color }} />
                <span className="font-semibold text-foreground tabular">{formatValue(activePoint.values[item.key] ?? 0)}</span>
                <span className="text-muted-foreground">{item.label}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function ChartLegend({
  items,
  kind,
  className,
}: {
  readonly items: readonly { readonly label: string; readonly color: string; readonly value?: string }[];
  readonly kind: "line" | "rect";
  readonly className?: string;
}) {
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground text-xs", className)}>
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={kind === "line" ? "h-0.5 w-3 rounded-full" : "size-2.5 rounded-[3px]"}
            style={{ background: item.color }}
          />
          <span>{item.label}</span>
          {item.value ? <span className="font-medium text-foreground tabular">{item.value}</span> : null}
        </li>
      ))}
    </ul>
  );
}
