"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export interface PollingState<T> {
  readonly data: T;
  readonly error: string | null;
  readonly isRefreshing: boolean;
  readonly lastUpdated: number;
  readonly refresh: () => Promise<void>;
}

/**
 * Polls a JSON endpoint. Keeps the previous data while refetching (no skeleton flash),
 * pauses while the tab is hidden, refreshes when it becomes visible again, and lets the
 * caller adapt the interval to the data (fast while work is in flight, slow when idle).
 */
export function usePolling<T>(
  url: string,
  options: {
    readonly initialData: T;
    readonly intervalMs: number | ((data: T) => number);
    readonly enabled?: boolean;
  },
): PollingState<T> {
  const [data, setData] = useState<T>(options.initialData);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(() => Date.now());
  const dataRef = useRef(data);
  const inFlight = useRef<AbortController | null>(null);
  const enabled = options.enabled ?? true;
  const intervalOption = options.intervalMs;

  const refresh = useCallback(async () => {
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setIsRefreshing(true);
    try {
      const response = await fetch(url, { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? `Request failed (${response.status})`);
      }
      const next = (await response.json()) as T;
      dataRef.current = next;
      setData(next);
      setError(null);
      setLastUpdated(Date.now());
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : "Request failed");
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setIsRefreshing(false);
      }
    }
  }, [url]);

  // A new URL (filters changed) fetches immediately.
  const firstUrl = useRef(url);
  useEffect(() => {
    if (firstUrl.current === url) return;
    firstUrl.current = url;
    void refresh();
  }, [url, refresh]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      const interval = typeof intervalOption === "function" ? intervalOption(dataRef.current) : intervalOption;
      timer = setTimeout(async () => {
        if (document.visibilityState === "visible") await refresh();
        schedule();
      }, interval);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, intervalOption, refresh]);

  useEffect(() => () => inFlight.current?.abort(), []);

  return { data, error, isRefreshing, lastUpdated, refresh };
}
