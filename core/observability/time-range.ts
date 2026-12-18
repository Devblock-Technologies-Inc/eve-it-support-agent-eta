export const TIME_RANGE_KEYS = ["1h", "24h", "7d", "30d"] as const;
export type TimeRangeKey = (typeof TIME_RANGE_KEYS)[number];

export interface TimeRange {
  readonly key: TimeRangeKey;
  readonly label: string;
  readonly start: Date;
  readonly end: Date;
  readonly bucketMs: number;
  readonly bucketLabel: string;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const DEFINITIONS: Record<TimeRangeKey, { label: string; durationMs: number; bucketMs: number; bucketLabel: string }> = {
  "1h": { label: "Last hour", durationMs: HOUR, bucketMs: 5 * MINUTE, bucketLabel: "5 min" },
  "24h": { label: "Last 24 hours", durationMs: DAY, bucketMs: HOUR, bucketLabel: "1 hour" },
  "7d": { label: "Last 7 days", durationMs: 7 * DAY, bucketMs: 6 * HOUR, bucketLabel: "6 hours" },
  "30d": { label: "Last 30 days", durationMs: 30 * DAY, bucketMs: DAY, bucketLabel: "1 day" },
};

export function isTimeRangeKey(value: unknown): value is TimeRangeKey {
  return typeof value === "string" && (TIME_RANGE_KEYS as readonly string[]).includes(value);
}

export function parseTimeRangeKey(value: unknown, fallback: TimeRangeKey = "24h"): TimeRangeKey {
  return isTimeRangeKey(value) ? value : fallback;
}

/** A range whose start is aligned to its bucket size, so buckets are stable across refreshes. */
export function resolveTimeRange(key: TimeRangeKey, now: Date = new Date()): TimeRange {
  const definition = DEFINITIONS[key];
  const alignedEnd = Math.floor(now.getTime() / definition.bucketMs) * definition.bucketMs + definition.bucketMs;
  const start = new Date(alignedEnd - definition.durationMs);
  return {
    key,
    label: definition.label,
    start,
    end: now,
    bucketMs: definition.bucketMs,
    bucketLabel: definition.bucketLabel,
  };
}

/** Every bucket start in the range, oldest first. */
export function bucketStarts(range: Pick<TimeRange, "start" | "end" | "bucketMs">): Date[] {
  const starts: Date[] = [];
  for (let time = range.start.getTime(); time <= range.end.getTime(); time += range.bucketMs) {
    starts.push(new Date(time));
  }
  return starts;
}

/** Index of the bucket a timestamp falls into, or -1 outside the range. */
export function bucketIndex(range: Pick<TimeRange, "start" | "end" | "bucketMs">, at: Date): number {
  const offset = at.getTime() - range.start.getTime();
  if (offset < 0 || at.getTime() > range.end.getTime()) return -1;
  return Math.floor(offset / range.bucketMs);
}

/** Fills a series from sparse `(bucket, values)` rows; missing buckets become zeros. */
export function fillSeries<K extends string>(
  range: Pick<TimeRange, "start" | "end" | "bucketMs">,
  keys: readonly K[],
  rows: readonly { readonly bucket: Date; readonly values: Partial<Record<K, number>> }[],
): { readonly t: string; readonly values: Record<K, number> }[] {
  const starts = bucketStarts(range);
  const series = starts.map((start) => ({
    t: start.toISOString(),
    values: Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>,
  }));
  for (const row of rows) {
    const index = bucketIndex(range, row.bucket);
    const target = series[index];
    if (target === undefined) continue;
    for (const key of keys) target.values[key] += row.values[key] ?? 0;
  }
  return series;
}
