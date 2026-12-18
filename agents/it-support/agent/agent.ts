import { defineAgent } from "eve";
import { gatewayReportingTags } from "../../../core/telemetry/gateway-tags";

export default defineAgent({
  model: "openai/gpt-6-luna-fast",
  reasoning: "high",
  modelOptions: {
    // AI Gateway Custom Reporting: project/feature/environment tags, plus `agent:it-support`.
    gatewayAgentTag: true,
    providerOptions: {
      gateway: { tags: gatewayReportingTags("it-support") },
    },
  },
  // `pg` is loaded by the telemetry instrumentation; keep it unbundled.
  build: { externalDependencies: ["pg"] },
});
