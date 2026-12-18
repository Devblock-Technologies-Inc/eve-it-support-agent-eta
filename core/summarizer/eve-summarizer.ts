import { DocumentProcessingError, describeError } from "../shared/errors";
import { buildSummarizationMessage, type SummarizationRequest } from "./prompt";
import { DocumentSummarySchema, normalizeSummary, type DocumentSummary } from "./schema";

export const DOCUMENT_SUMMARIZER_AGENT = "document-summarizer";

export interface SummarizerUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Provider-reported cost through AI Gateway; `null` when the provider reported none. */
  readonly costUsd: number | null;
}

export interface SummarizerResult {
  readonly summary: ReturnType<typeof normalizeSummary>;
  readonly agentSessionId: string;
  readonly modelId: string | null;
  readonly usage: SummarizerUsage | null;
  readonly durationMs: number;
}

export interface DocumentSummarizer {
  summarize(
    request: SummarizationRequest,
    options?: { readonly signal?: AbortSignal },
  ): Promise<SummarizerResult>;
}

export interface EveSummarizerOptions {
  /** Origin that serves the eve routes, e.g. `https://my-app.vercel.app`. */
  readonly baseUrl: string;
  /** Sign requests with the deployment's Vercel OIDC token (deployed environments). */
  readonly useOidc: boolean;
  readonly automationBypassSecret?: string;
  readonly timeoutMs?: number;
}

/**
 * Calls the `document-summarizer` eve agent over its HTTP API, one session per document.
 *
 * The agent is a separately addressable workspace member mounted at
 * `/eve/document-summarizer/v1`, reachable only with Vercel OIDC (or `localDev()` on a
 * development server). The turn requests a JSON-Schema-constrained result, so eve keeps the
 * model working until it returns a valid `DocumentSummary`.
 */
export class EveDocumentSummarizer implements DocumentSummarizer {
  constructor(private readonly options: EveSummarizerOptions) {}

  async summarize(
    request: SummarizationRequest,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<SummarizerResult> {
    const startedAt = Date.now();
    const [{ Client }, events] = await Promise.all([import("eve/client"), import("eve/events")]);

    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 180_000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;

    const client = new Client({
      baseUrl: `${this.options.baseUrl}/eve/${DOCUMENT_SUMMARIZER_AGENT}`,
      auth: this.options.useOidc
        ? {
            vercelOidc: {
              token: async () => (await import("@vercel/oidc")).getVercelOidcToken(),
            },
          }
        : undefined,
      headers: this.options.automationBypassSecret
        ? { "x-vercel-protection-bypass": this.options.automationBypassSecret }
        : undefined,
    });

    let created: Awaited<ReturnType<typeof client.sessions.create<DocumentSummary>>>;
    try {
      created = await client.sessions.create<DocumentSummary>({
        message: buildSummarizationMessage(request),
        outputSchema: DocumentSummarySchema,
        signal,
      });
    } catch (error) {
      throw transportError(error, timeout);
    }

    const { session, delivery } = created;
    let result: Awaited<ReturnType<typeof delivery.result>>;
    try {
      result = await delivery.result({ signal });
    } catch (error) {
      throw transportError(error, timeout);
    }

    if (result.status === "awaiting-input") {
      // The agent's per-session usage limit (agents/document-summarizer/agent/agent.ts)
      // parks the turn on a budget prompt. Nobody approves pipeline turns: stop for good.
      void session.end({ reason: "Document exceeded its processing budget" }).catch(() => undefined);
      throw new DocumentProcessingError(
        "SUMMARIZER_FAILED",
        "The document exceeded the summarizer's per-document token budget.",
        { retryable: false },
      );
    }
    if (result.status !== "completed") {
      throw new DocumentProcessingError(
        "SUMMARIZER_FAILED",
        `The document agent's turn ended as "${result.status}"${
          result.error ? `: ${result.error.code} ${result.error.message}` : ""
        }.`,
        { retryable: true },
      );
    }

    const parsed = DocumentSummarySchema.safeParse(result.data);
    if (!parsed.success) {
      throw new DocumentProcessingError(
        "SUMMARIZER_INVALID_OUTPUT",
        "The document agent returned output that does not match the summary schema.",
        { retryable: true },
      );
    }

    // Usage is best effort: a missing snapshot never fails a completed summary.
    let usage: SummarizerUsage | null = null;
    let modelId: string | null = null;
    try {
      const snapshot = await session.snapshot({ signal });
      const view = events.foldEvents(events.emptySessionView(), snapshot.events);
      const total = events.usage(view).total;
      usage = {
        inputTokens: total.inputTokens,
        outputTokens: total.outputTokens,
        costUsd: total.costUsd ?? null,
      };
      const lastRun = events.runs(view).at(-1);
      modelId = lastRun?.responseModelId ?? lastRun?.modelId ?? null;
    } catch (error) {
      console.warn("[summarizer] usage snapshot unavailable:", describeError(error));
    }

    // Retire the one-shot session. Outside development, eve's default trace policy then
    // deletes the transcript (and the document text in it) from workflow storage.
    void session.end({ reason: "Document summary persisted by the processing pipeline" }).catch(() => undefined);

    return {
      summary: normalizeSummary(parsed.data),
      agentSessionId: session.id,
      modelId,
      usage,
      durationMs: Date.now() - startedAt,
    };
  }
}

function transportError(error: unknown, timeout: AbortSignal): DocumentProcessingError {
  if (timeout.aborted) {
    return new DocumentProcessingError("SUMMARIZER_TIMEOUT", "The document agent did not answer in time.", {
      retryable: true,
      cause: error,
    });
  }
  return new DocumentProcessingError(
    "SUMMARIZER_UNAVAILABLE",
    `The document agent could not be reached: ${describeError(error)}`,
    { retryable: true, cause: error },
  );
}
