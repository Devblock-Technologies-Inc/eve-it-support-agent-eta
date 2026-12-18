import { createTelemetryInstrumentation } from "../../../../core/telemetry/eve-instrumentation";

/**
 * Persists metadata-only telemetry (sessions, turns, model usage and cost, tool, skill, and
 * subagent calls) for the Observability dashboard. Agent Runs export is unaffected.
 */
export default createTelemetryInstrumentation({
  feature: "it-support",
  agentName: "it-support",
});
