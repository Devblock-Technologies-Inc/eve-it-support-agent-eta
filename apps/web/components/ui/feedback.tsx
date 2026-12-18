import { AlertCircleIcon, InboxIcon, PlugZapIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className }: { readonly className?: string }) {
  return <div aria-hidden="true" className={cn("motion-safe:animate-pulse rounded-md bg-muted", className)} />;
}

export function EmptyState({
  title,
  description,
  icon,
  action,
  className,
}: {
  readonly title: string;
  readonly description?: ReactNode;
  readonly icon?: ReactNode;
  readonly action?: ReactNode;
  readonly className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-2 px-6 py-10 text-center", className)}>
      <div className="flex size-9 items-center justify-center rounded-full border bg-background text-muted-foreground [&_svg]:size-4">
        {icon ?? <InboxIcon />}
      </div>
      <p className="font-medium text-sm">{title}</p>
      {description ? <div className="max-w-sm text-muted-foreground text-sm">{description}</div> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** Shown when a data source is unconfigured, unavailable on the plan, or erroring. */
export function SourceNotice({
  status,
  message,
  className,
}: {
  readonly status: "unconfigured" | "unavailable" | "error" | "empty";
  readonly message?: string;
  readonly className?: string;
}) {
  const icon = status === "error" ? <AlertCircleIcon /> : status === "empty" ? <InboxIcon /> : <PlugZapIcon />;
  const title =
    status === "error"
      ? "Couldn't load this data"
      : status === "unavailable"
        ? "Not available on this plan"
        : status === "empty"
          ? "No data in this range"
          : "Not configured";
  return (
    <div
      role={status === "error" ? "alert" : undefined}
      className={cn(
        "flex items-start gap-3 rounded-lg border border-dashed px-4 py-3 text-sm [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground",
        status === "error" && "border-danger/40 [&>svg]:text-danger",
        className,
      )}
    >
      {icon}
      <div className="min-w-0">
        <p className="font-medium">{title}</p>
        {message ? <p className="mt-0.5 text-muted-foreground">{message}</p> : null}
      </div>
    </div>
  );
}
