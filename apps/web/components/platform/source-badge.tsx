import { DatabaseIcon, FlaskConicalIcon, SparklesIcon, TriangleIcon } from "lucide-react";
import type { MetricSource } from "@core/observability/types";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const SOURCES: Record<MetricSource, { label: string; icon: React.ReactNode; description: string }> = {
  application: {
    label: "App telemetry",
    icon: <DatabaseIcon />,
    description: "Captured by this application (eve instrumentation and pipeline records) and stored in Postgres.",
  },
  "ai-gateway": {
    label: "AI Gateway",
    icon: <SparklesIcon />,
    description: "Reported by Vercel AI Gateway's Custom Reporting API.",
  },
  "vercel-api": {
    label: "Vercel API",
    icon: <TriangleIcon />,
    description: "Read from the documented Vercel REST API.",
  },
  demo: {
    label: "Demo data",
    icon: <FlaskConicalIcon />,
    description: "Synthetic, seeded data for demonstrations. Not real usage.",
  },
};

/** Provenance label shown next to every metric group. */
export function SourceBadge({ source, provenance }: { readonly source: MetricSource; readonly provenance?: string }) {
  const entry = SOURCES[source];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant={source === "demo" ? "demo" : "outline"} tabIndex={0} className="cursor-default">
          {entry.icon}
          {entry.label}
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{provenance ?? entry.description}</TooltipContent>
    </Tooltip>
  );
}
