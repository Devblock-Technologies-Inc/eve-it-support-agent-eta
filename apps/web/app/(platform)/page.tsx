import type { Metadata } from "next";
import { AgentChat } from "@/app/_components/agent-chat";

export const metadata: Metadata = { title: "IT Support" };

export default function Page() {
  return <AgentChat />;
}
