import { ActivityIcon, FileTextIcon, HeadsetIcon, type LucideIcon } from "lucide-react";

export interface NavItem {
  readonly href: string;
  readonly label: string;
  readonly description: string;
  readonly icon: LucideIcon;
  readonly isActive: (pathname: string) => boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    href: "/",
    label: "IT Support",
    description: "Conversational triage agent",
    icon: HeadsetIcon,
    isActive: (pathname) => pathname === "/" || pathname === "/s" || pathname.startsWith("/s/"),
  },
  {
    href: "/observability",
    label: "Observability",
    description: "Agents, models, tools, and platform",
    icon: ActivityIcon,
    isActive: (pathname) => pathname.startsWith("/observability"),
  },
  {
    href: "/documents",
    label: "Document Processing",
    description: "PDF summaries on Blob and Queues",
    icon: FileTextIcon,
    isActive: (pathname) => pathname.startsWith("/documents"),
  },
];
