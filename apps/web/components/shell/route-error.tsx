"use client";

import { AlertCircleIcon, RotateCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Error boundary content. Details stay in server logs; the browser gets a recoverable message. */
export function RouteError({ title, reset }: { readonly title: string; readonly reset: () => void }) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-4 px-6 py-24 text-center" role="alert">
      <span className="flex size-10 items-center justify-center rounded-full border bg-card text-danger">
        <AlertCircleIcon aria-hidden="true" className="size-5" />
      </span>
      <div className="space-y-1">
        <h1 className="font-semibold text-lg tracking-tight">{title}</h1>
        <p className="text-muted-foreground text-sm">
          Something went wrong while loading this page. The error was logged on the server. Check the platform status
          panel for unconfigured integrations, then try again.
        </p>
      </div>
      <Button onClick={reset} variant="outline">
        <RotateCwIcon />
        Try again
      </Button>
    </div>
  );
}
