import { defineAgent } from "eve";
import { gatewayReportingTags } from "../../../../../core/telemetry/gateway-tags";

export default defineAgent({
  description:
    "Analyze database performance incidents, SQL Server " +
    "issues, connection pools, locking and query latency.",

  model: "openai/gpt-5.4-mini",

  modelOptions: {
    gatewayAgentTag: true,
    providerOptions: {
      gateway: { tags: gatewayReportingTags("it-support") },
    },
  },
});
