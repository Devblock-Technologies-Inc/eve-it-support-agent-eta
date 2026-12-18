import type { AppFeature } from "./rows";

export const PROJECT_TAG = "project:it-support-agent";

/**
 * AI Gateway Custom Reporting tags attached to every gateway-routed model call
 * (`providerOptions.gateway.tags`). eve's `gatewayAgentTag` appends `agent:<name>`.
 *
 * Limits: at most 10 tags per request, each 1–64 characters. Each unique tag is billed
 * as a Custom Reporting write, so the set is deliberately small.
 *
 * `agent.ts` is evaluated when eve builds the agent, so the environment tag reflects the
 * deployment's build environment (production or preview on Vercel).
 */
export function gatewayReportingTags(
  feature: AppFeature,
  environment: string = process.env.VERCEL_ENV ?? "development",
): string[] {
  return [PROJECT_TAG, `feature:${feature}`, `env:${environment}`];
}
