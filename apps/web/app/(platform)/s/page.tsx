import type { Metadata } from "next";
import { AgentChat } from "@/app/_components/agent-chat";

export const metadata: Metadata = { title: "New conversation" };

export default function NewSessionPage() {
  return <AgentChat sessionless />;
}
