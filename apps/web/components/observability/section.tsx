import type { ReactNode } from "react";
import type { MetricSource, Section } from "@core/observability/types";
import { SourceBadge } from "@/components/platform/source-badge";
import { SourceNotice } from "@/components/ui/feedback";

export function DashboardSection({
  id,
  title,
  description,
  source,
  provenance,
  actions,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly description: ReactNode;
  readonly source: MetricSource;
  readonly provenance?: string;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-title`} className="scroll-mt-20 space-y-4" id={id}>
      <div className="flex flex-wrap items-end justify-between gap-3 border-b pb-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={`${id}-title`} className="font-semibold text-lg tracking-tight">
              {title}
            </h2>
            <SourceBadge source={source} provenance={provenance} />
          </div>
          <p className="max-w-3xl text-muted-foreground text-sm">{description}</p>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Renders a section's notice when it has no data to show. */
export function SectionGate<T>({
  section,
  children,
}: {
  readonly section: Section<T>;
  readonly children: (data: T) => ReactNode;
}) {
  if (section.data === null || section.status === "unconfigured" || section.status === "unavailable" || section.status === "error") {
    return (
      <SourceNotice
        status={section.status === "ready" ? "empty" : section.status}
        message={section.message}
      />
    );
  }
  // An empty range shows one clear notice instead of a grid of zeros and empty charts.
  if (section.status === "empty") return <SourceNotice status="empty" message={section.message} />;
  return <>{children(section.data)}</>;
}
