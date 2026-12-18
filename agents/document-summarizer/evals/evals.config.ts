import { defineEvalConfig } from "eve/evals";

/**
 * Behavioral evals for the document-summarizer agent. They send the same message the
 * pipeline builds (core/summarizer/prompt.ts) and request the same output schema, so they
 * exercise the exact production contract. Requires AI Gateway credentials.
 */
export default defineEvalConfig({
  timeoutMs: 120_000,
  maxConcurrency: 2,
});
