import type { Metadata } from "next";
import { AgentChat } from "@/app/_components/agent-chat";

export const metadata: Metadata = { title: "Conversation" };

export default async function SessionPage({
  params,
}: {
  readonly params: Promise<{ readonly sessionId: string }>;
}) {
  const { sessionId } = await params;
  // Keyed so switching conversations gives each one a fresh agent hook.
  return <AgentChat key={sessionId} sessionId={sessionId} />;
}
