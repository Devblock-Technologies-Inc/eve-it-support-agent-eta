"use client";

import {
  ArrowUpRightIcon,
  BotIcon,
  BrainIcon,
  HistoryIcon,
  ListChecksIcon,
  WorkflowIcon,
  WrenchIcon,
} from "lucide-react";

const EXAMPLES = [
  {
    capability: "Reasoning",
    icon: BrainIcon,
    prompt: "What are the four incident severity levels?",
  },
  {
    capability: "Tool call",
    icon: WrenchIcon,
    prompt: "Retrieve the operational status of our SQL Server.",
  },
  {
    capability: "Skill",
    icon: ListChecksIcon,
    prompt: "Classify an incident affecting 200 production users.",
  },
  {
    capability: "Subagent",
    icon: BotIcon,
    prompt: "Delegate analysis of SQL Server blocking and high CPU to the database specialist.",
  },
  {
    capability: "Multi-step orchestration",
    icon: WorkflowIcon,
    prompt:
      "Retrieve SQL Server status, classify the incident, delegate diagnosis and provide an escalation recommendation.",
  },
] as const;

export const FOLLOW_UPS = [
  "Summarize the incident we discussed and the severity you assigned.",
  "Delegate the diagnosis to the database specialist.",
  "Who should we escalate to, and how urgently?",
] as const;

export function ExamplePrompts({
  onSelect,
  disabled = false,
}: {
  readonly onSelect: (prompt: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <section aria-labelledby="example-prompts-title" className="space-y-3">
      <h2 id="example-prompts-title" className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        Try a scenario
      </h2>
      <ul className="grid gap-2.5 sm:grid-cols-2">
        {EXAMPLES.map((example) => {
          const Icon = example.icon;
          return (
            <li key={example.capability}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onSelect(example.prompt)}
                className="group flex h-full w-full flex-col gap-2 rounded-xl border bg-card p-3.5 text-left shadow-xs outline-none transition-colors hover:border-foreground/20 hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
              >
                <span className="flex items-center justify-between gap-2 text-muted-foreground text-xs">
                  <span className="flex items-center gap-1.5">
                    <Icon aria-hidden="true" className="size-3.5" />
                    {example.capability}
                  </span>
                  <ArrowUpRightIcon
                    aria-hidden="true"
                    className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                  />
                </span>
                <span className="text-sm leading-snug">{example.prompt}</span>
              </button>
            </li>
          );
        })}
        <li className="flex h-full flex-col gap-2 rounded-xl border border-dashed p-3.5">
          <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
            <HistoryIcon aria-hidden="true" className="size-3.5" />
            Session memory
          </span>
          <span className="text-muted-foreground text-sm leading-snug">
            Start a conversation, refresh the page, then ask about the earlier incident. eve restores the durable
            session.
          </span>
        </li>
      </ul>
    </section>
  );
}

/** Follow-up suggestions inside a conversation, including the session-memory check. */
export function FollowUpSuggestions({
  onSelect,
  disabled = false,
}: {
  readonly onSelect: (prompt: string) => void;
  readonly disabled?: boolean;
}) {
  return (
    <div className="mb-2 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]" aria-label="Suggested follow-ups">
      {FOLLOW_UPS.map((prompt) => (
        <button
          key={prompt}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(prompt)}
          className="shrink-0 rounded-full border bg-card px-3 py-1.5 text-muted-foreground text-xs outline-none transition-colors hover:border-foreground/20 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
        >
          {prompt}
        </button>
      ))}
    </div>
  );
}
