"use client";

import { RouteError } from "@/components/shell/route-error";

export default function ObservabilityError({ reset }: { readonly error: Error; readonly reset: () => void }) {
  return <RouteError title="The observability dashboard couldn't load" reset={reset} />;
}
