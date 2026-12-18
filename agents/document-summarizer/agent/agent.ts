import { defineAgent } from "eve";
import { gatewayReportingTags } from "../../../core/telemetry/gateway-tags";

/**
 * A deliberately narrow agent: it receives text the pipeline already extracted and
 * validated, and returns one schema-validated summary.
 *
 * - `defaultTools: false` and no tools/, skills/, connections/, or subagents/: document
 *   text is untrusted, and a prompt injection has nothing to act on.
 * - `tool: false` removes the built-in `agent` copy tool.
 * - `limits.sessionUsage` caps what a single document can spend.
 * - Its eve channel accepts only Vercel OIDC (server code) and local development.
 */
export default defineAgent({
  description:
    "Summarizes text extracted from a user-uploaded PDF into one faithful paragraph with structured metadata.",
  model: "openai/gpt-5.4-mini",
  reasoning: "low",
  defaultTools: false,
  tool: false,
  modelOptions: {
    gatewayAgentTag: true,
    providerOptions: {
      gateway: { tags: gatewayReportingTags("document-summary") },
    },
  },
  limits: {
    sessionUsage: ({ window }) =>
      window.inputTokens - window.cacheReadTokens >= 120_000 ||
      window.outputTokens >= 8_000 ||
      (window.costUsd ?? 0) >= 0.5,
    sessionTimeoutMs: 60 * 60 * 1_000,
  },
  build: { externalDependencies: ["pg"] },
});
