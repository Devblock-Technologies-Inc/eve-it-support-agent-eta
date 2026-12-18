import { createTelemetryInstrumentation } from "../../../../core/telemetry/eve-instrumentation";

/** Persists metadata-only telemetry for the Observability dashboard. See the factory for details. */
export default createTelemetryInstrumentation({
  feature: "document-summary",
  agentName: "document-summarizer",
});
