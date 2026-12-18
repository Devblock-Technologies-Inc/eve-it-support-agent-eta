"use client";

import { RouteError } from "@/components/shell/route-error";

export default function DocumentsError({ reset }: { readonly error: Error; readonly reset: () => void }) {
  return <RouteError title="Document processing couldn't load" reset={reset} />;
}
