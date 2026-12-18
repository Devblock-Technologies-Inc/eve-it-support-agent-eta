import { defineEvalConfig } from "eve/evals";

/**
 * Regression suite for the IT support agent. These evals call the real model through
 * AI Gateway, so they need credentials: `vercel link && vercel env pull` (OIDC) or
 * AI_GATEWAY_API_KEY. Run with `npm run eval:it-support`, or against a deployment with
 * `npx eve eval --agent it-support --url https://<deployment>/eve/it-support`.
 */
export default defineEvalConfig({
  timeoutMs: 240_000,
  maxConcurrency: 2,
});
