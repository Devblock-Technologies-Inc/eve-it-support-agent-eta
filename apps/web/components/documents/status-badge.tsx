import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ClockIcon,
  Loader2Icon,
  RotateCwIcon,
  UploadIcon,
  XCircleIcon,
} from "lucide-react";
import type { DocumentStatus } from "@core/documents/model";
import { Badge } from "@/components/ui/badge";

const STATUS: Record<
  DocumentStatus | "stalled",
  { label: string; variant: "neutral" | "info" | "warning" | "success" | "danger"; icon: React.ReactNode }
> = {
  uploaded: { label: "Uploaded", variant: "neutral", icon: <UploadIcon /> },
  queued: { label: "Queued", variant: "neutral", icon: <ClockIcon /> },
  processing: { label: "Processing", variant: "info", icon: <Loader2Icon className="motion-safe:animate-spin" /> },
  retrying: { label: "Retrying", variant: "warning", icon: <RotateCwIcon /> },
  completed: { label: "Completed", variant: "success", icon: <CheckCircle2Icon /> },
  failed: { label: "Failed", variant: "danger", icon: <XCircleIcon /> },
  stalled: { label: "Stalled", variant: "warning", icon: <AlertTriangleIcon /> },
};

export function DocumentStatusBadge({ status, stalled = false }: { readonly status: DocumentStatus; readonly stalled?: boolean }) {
  const entry = STATUS[stalled ? "stalled" : status];
  return (
    <Badge variant={entry.variant}>
      {entry.icon}
      {entry.label}
    </Badge>
  );
}

export function documentStatusLabel(status: DocumentStatus): string {
  return STATUS[status].label;
}
