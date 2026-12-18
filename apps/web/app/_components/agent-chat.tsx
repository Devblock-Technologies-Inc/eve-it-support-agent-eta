"use client";

import { SessionNotActiveError, type MessagePart } from "eve/client";
import {
  activeTurn,
  activity,
  failure,
  interaction,
  interactions,
  turns,
  type Activity,
} from "eve/events";
import { useEveAgent } from "eve/react";
import {
  ActivityIcon,
  AlertCircleIcon,
  BrainIcon,
  CheckIcon,
  CopyIcon,
  PlusIcon,
  SquareIcon,
} from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import { Message, MessageContent } from "@/components/ai-elements/message";
import {
  PromptInput,
  PromptInputButton,
  type PromptInputMessage,
  PromptInputSubmit,
  PromptInputTextarea,
  usePromptInputAttachments,
} from "@/components/ai-elements/prompt-input";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Trace, TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { cn } from "@/lib/utils";
import { AgentMessage } from "./agent-message";
import { ExamplePrompts, FollowUpSuggestions } from "./example-prompts";
import { WEB_CHAT_AGENT } from "@/app/eve-agent";

export const AGENT_DISPLAY_NAME = "IT Support Agent";

export function AgentChat({
  sessionId,
  sessionless = false,
}: {
  readonly sessionId?: string;
  readonly sessionless?: boolean;
}) {
  const [cancellationError, setCancellationError] = useState<string>();
  const [endedSessionId, setEndedSessionId] = useState<string>();
  const [hasInputText, setHasInputText] = useState(false);
  const hasSubmittedMessage = useRef(false);
  const replaceSessionRoute = (nextSessionId: string) => {
    if (sessionId !== undefined) return;
    const pathname = `/s/${encodeURIComponent(nextSessionId)}`;
    if (window.location.pathname === pathname) return;
    // Framework routers (Next.js, TanStack Router) patch window.history; navigating
    // through them would remount this route and detach the active stream.
    History.prototype.replaceState.call(window.history, window.history.state, "", pathname);
  };
  const agent = useEveAgent({
    agent: WEB_CHAT_AGENT,
    prewarm: hasInputText,
    initialSession:
      sessionId === undefined
        ? undefined
        : {
            sessionId,
            streamIndex: 0,
          },
    resume: sessionId !== undefined,
    onSessionChange(session) {
      if (hasSubmittedMessage.current && session !== undefined) {
        replaceSessionRoute(session.sessionId);
      }
    },
  });

  const isBusy = agent.status === "busy";
  // A turn waiting on a person is open while the store is idle; it still takes steering and Stop.
  const turnOpen = activeTurn(agent.view) !== undefined;
  const isResuming = agent.status === "resuming";
  const isEmpty = agent.messages.length === 0;
  const lastMessage = agent.messages.at(-1);
  const isPendingAssistantShell =
    lastMessage?.role === "assistant" && lastMessage.parts.length === 0;
  const now = activity(agent.view);
  // Show what the agent is doing until its message has something to show, unless it waits on you.
  const showPendingThinking =
    isBusy &&
    now.kind !== "waiting-on-interaction" &&
    (lastMessage?.role !== "assistant" || isPendingAssistantShell);
  const failed =
    isBusy || isResuming ? undefined : failure(agent.view, turns(agent.view).at(-1)?.turnId);
  const turnFailure =
    failed?.code === "MODEL_CALL_FAILED"
      ? failed.hint !== undefined
        ? `${failed.message} ${failed.hint}`
        : "The model is temporarily unavailable. Please try again."
      : failed?.message;
  const errorMessage = cancellationError ?? agent.error?.message ?? turnFailure;
  const hasConversationContent = sessionless || !isEmpty || errorMessage !== undefined;
  const showConversationLayout = isResuming || hasConversationContent;
  const activeSessionId = sessionId ?? agent.session?.sessionId;
  // A session that ended outside eve never settles its requests, so they stay open, yet it
  // accepts no answer. Once the server says so, stop offering them.
  const sessionEnded =
    (endedSessionId !== undefined && endedSessionId === (activeSessionId ?? "")) ||
    (SessionNotActiveError.is(agent.error) && agent.error.code === "session_not_active");
  // Answers are accepted while work runs; the server's settlement closes each request.
  const canRespond = (interactionId: string) =>
    !isResuming && !sessionEnded && interaction(agent.view, interactionId)?.status === "open";
  // A tool call can ask several questions at once, and its message part holds only the latest.
  const questionsFor = (callId: string) =>
    interactions(agent.view).filter(
      (input) => input.request.kind === "question" && input.call?.callId === callId,
    );

  const requestCancellation = () => {
    setCancellationError(undefined);
    void agent.cancel().catch((error: unknown) => {
      setCancellationError(toErrorMessage(error));
    });
  };

  const handleSubmit = async (message: PromptInputMessage) => {
    const text = message.text.trim();
    if ((text.length === 0 && message.files.length === 0) || isResuming) return;

    setHasInputText(false);
    setCancellationError(undefined);
    hasSubmittedMessage.current = true;
    if (agent.session !== undefined) replaceSessionRoute(agent.session.sessionId);
    const options = turnOpen ? { turnPolicy: "steer" as const } : undefined;

    if (message.files.length === 0) {
      await agent.send(text, options);
      return;
    }

    const parts: MessagePart[] = [];
    if (text.length > 0) {
      parts.push({ text, type: "text" });
    }
    for (const file of message.files) {
      parts.push({
        data: file.url,
        filename: file.filename,
        mediaType: file.mediaType,
        type: "file",
      });
    }

    await agent.send(parts, options);
  };

  const composer = (
    <PromptInput onSubmit={handleSubmit} className="shadow-sm">
      <PromptInputTextarea
        aria-label="Message the IT Support Agent"
        disabled={isResuming}
        onChange={(event) => setHasInputText(event.currentTarget.value.trim().length > 0)}
        placeholder="Describe an incident or ask about a system…"
      />
      <ComposerAction
        hasInputText={hasInputText}
        canCancel={turnOpen}
        isResuming={isResuming}
        onCancel={requestCancellation}
      />
    </PromptInput>
  );

  const status = isResuming ? "resuming" : isBusy || turnOpen ? "working" : "ready";

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-0 flex-col lg:h-dvh">
      <ChatHeader
        canStartNewChat={activeSessionId !== undefined}
        sessionId={activeSessionId}
        status={status}
      />

      {showConversationLayout ? (
        <>
          <Conversation
            className="min-h-0 flex-1"
            initial={sessionId === undefined ? undefined : false}
            resize={activeSessionId === undefined ? "smooth" : "instant"}
            scrollRestorationKey={
              isEmpty || activeSessionId === undefined
                ? undefined
                : `eve:web-chat-scroll:${activeSessionId}`
            }
          >
            <ConversationContent className="mx-auto w-full max-w-3xl gap-7 px-4 pt-8 pb-10 sm:px-6">
              {isResuming && isEmpty ? <ResumingNotice /> : null}
              {agent.messages.map((message) =>
                showPendingThinking &&
                isPendingAssistantShell &&
                message.id === lastMessage.id ? null : (
                  <AgentMessage
                    canRespond={canRespond}
                    key={message.id}
                    message={message}
                    questionsFor={questionsFor}
                    view={agent.view}
                    onAnswers={async (answers) => {
                      setCancellationError(undefined);
                      await agent.respond(answers).catch((cause: unknown) => {
                        if (SessionNotActiveError.is(cause) && cause.code === "session_not_active") {
                          setEndedSessionId(activeSessionId ?? "");
                        }
                        setCancellationError(
                          cause instanceof Error ? cause.message : "Unable to submit the answer.",
                        );
                      });
                    }}
                  />
                ),
              )}
              {showPendingThinking ? <PendingActivity activity={now} /> : null}
              {errorMessage ? <ErrorMessage message={errorMessage} /> : null}
            </ConversationContent>
            <ConversationScrollButton />
          </Conversation>
          <div className="shrink-0 bg-gradient-to-t from-background via-background to-background/0 px-4 pt-2 pb-4 sm:px-6">
            <div className="mx-auto w-full max-w-3xl">
              {!isEmpty && !isBusy && !turnOpen && !isResuming ? (
                <FollowUpSuggestions onSelect={(prompt) => void handleSubmit({ text: prompt, files: [] })} />
              ) : null}
              {composer}
              <p className="mt-2 text-center text-[11px] text-muted-foreground">
                System status comes from simulated monitoring data. The agent never changes production systems without
                approval.
              </p>
            </div>
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6 lg:py-16">
            <EmptyStateHero />
            <div>{composer}</div>
            <ExamplePrompts
              disabled={isResuming}
              onSelect={(prompt) => void handleSubmit({ text: prompt, files: [] })}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function EmptyStateHero() {
  return (
    <div className="flex flex-col gap-4">
      <span className="flex size-11 items-center justify-center rounded-xl border bg-card shadow-xs">
        <ActivityIcon aria-hidden="true" className="size-5" />
      </span>
      <div className="space-y-2">
        <h1 className="font-semibold text-3xl tracking-tight">How can I help with your IT issue?</h1>
        <p className="max-w-2xl text-muted-foreground">
          The IT Support Agent triages incidents end to end: it checks system status with its tools, applies the
          incident triage procedure, delegates database problems to a specialist agent, and recommends escalation.
          Conversations are durable — refresh the page and pick up where you left off.
        </p>
      </div>
    </div>
  );
}

function ResumingNotice() {
  return (
    <div className="flex items-center gap-2 text-muted-foreground text-sm" role="status">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground motion-safe:animate-pulse" />
      Restoring the conversation…
    </div>
  );
}

function ComposerAction({
  hasInputText,
  canCancel,
  isResuming,
  onCancel,
}: {
  readonly hasInputText: boolean;
  readonly canCancel: boolean;
  readonly isResuming: boolean;
  readonly onCancel: () => void;
}) {
  const attachments = usePromptInputAttachments();
  const canSubmit = hasInputText || attachments.files.length > 0;

  if (!canCancel || canSubmit) {
    return <PromptInputSubmit disabled={isResuming} />;
  }

  return (
    <PromptInputButton
      aria-label="Stop"
      className="absolute right-2.5 bottom-2.5"
      onClick={onCancel}
      variant="outline"
    >
      <SquareIcon className="size-3 fill-current" />
    </PromptInputButton>
  );
}

function ErrorMessage({ message }: { readonly message: string }) {
  return (
    <Message className="max-w-full" from="assistant">
      <MessageContent>
        <div
          className="flex w-full items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-sm"
          role="alert"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div>
            <p className="font-medium">Request failed</p>
            <p className="mt-0.5 text-muted-foreground">{message}</p>
          </div>
        </div>
      </MessageContent>
    </Message>
  );
}

const STATUS_LABEL = { ready: "Ready", working: "Working", resuming: "Resuming" } as const;

function ChatHeader({
  canStartNewChat,
  sessionId,
  status,
}: {
  readonly canStartNewChat: boolean;
  readonly sessionId: string | undefined;
  readonly status: keyof typeof STATUS_LABEL;
}) {
  const [copied, setCopied] = useState(false);
  const copySessionId = () => {
    if (sessionId === undefined) return;
    void navigator.clipboard.writeText(sessionId).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b bg-background/80 px-4 backdrop-blur sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 font-medium text-sm">
            {AGENT_DISPLAY_NAME}
            <span className="inline-flex items-center gap-1.5 font-normal text-muted-foreground text-xs" role="status">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  status === "ready" ? "bg-success" : "bg-info motion-safe:animate-pulse",
                )}
              />
              {STATUS_LABEL[status]}
            </span>
          </p>
          <p className="truncate text-muted-foreground text-xs">eve agent · it-support · tools, skills, subagents</p>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        {sessionId !== undefined ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                aria-label="Copy session ID"
                className="hidden font-mono text-muted-foreground text-xs sm:inline-flex"
                onClick={copySessionId}
                size="sm"
                type="button"
                variant="ghost"
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
                {sessionId.slice(0, 10)}…
              </Button>
            </TooltipTrigger>
            <TooltipContent>Durable session ID. Reloading this page resumes the conversation.</TooltipContent>
          </Tooltip>
        ) : null}
        <Button asChild className="hidden md:inline-flex" size="sm" variant="ghost">
          <Link href="/observability">
            <ActivityIcon />
            Observability
          </Link>
        </Button>
        {canStartNewChat ? (
          <Button
            aria-label="Start a new conversation"
            // A full navigation intentionally resets the eve session store for a fresh conversation.
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination
            onClick={() => window.location.assign("/s")}
            size="sm"
            type="button"
            variant="outline"
          >
            <PlusIcon className="size-4" />
            <span className="hidden sm:inline">New conversation</span>
          </Button>
        ) : null}
      </div>
    </header>
  );
}

function PendingActivity({ activity }: { readonly activity: Activity }) {
  return (
    <Message aria-live="polite" from="assistant">
      <MessageContent>
        <Trace>
          <TraceLine status="running">
            <TraceIcon>
              <BrainIcon />
            </TraceIcon>
            <TraceTitle>{activityLabel(activity)}</TraceTitle>
          </TraceLine>
        </Trace>
      </MessageContent>
    </Message>
  );
}

function activityLabel(activity: Activity): string {
  switch (activity.kind) {
    case "calling":
      return activity.names.join(", ");
    case "waiting-on-tasks":
      return `Waiting on ${activity.tasks.map((task) => task.name).join(", ")}`;
    case "compacting":
      return "Compacting the conversation";
    default:
      return "Thinking";
  }
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unable to cancel the response.";
}
