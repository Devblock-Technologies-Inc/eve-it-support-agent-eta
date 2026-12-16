import { defineTool } from "eve/tools";

export default defineTool({
  description: "Retrieve simulated operational status for an IT system.",

  inputSchema: {
    type: "object",
    properties: {
      system: {
        type: "string",
        description: "Name of the IT system to inspect"
      }
    },
    required: ["system"],
    additionalProperties: false
  },

  async execute(input, ctx) {
    return {
      system: input.system,
      simulated: true,
      status: "degraded",
      cpuPercent: 87,
      memoryPercent: 72,
      averageLatencyMs: 1250,
      activeConnections: 195
    };
  }
});