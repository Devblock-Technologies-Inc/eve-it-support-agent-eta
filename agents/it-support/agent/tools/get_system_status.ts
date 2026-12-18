import { defineTool } from "eve/tools";
import { z } from "zod";
import {
  SIMULATED_DATA_SOURCE,
  SIMULATED_SYSTEMS,
  findSimulatedSystem,
} from "../lib/system-inventory";

export default defineTool({
  description:
    "Retrieve the simulated operational status of an IT system: health, CPU, memory, latency, " +
    "connections, system-specific diagnostics, and recent alerts. Results are simulated demo " +
    "data and must be reported as simulated, never as live telemetry.",

  inputSchema: z.object({
    system: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Name of the IT system to inspect, for example 'SQL Server' or 'VPN Gateway'"),
  }),

  async execute({ system }) {
    const match = findSimulatedSystem(system);
    if (match === undefined) {
      return {
        system,
        found: false as const,
        simulated: true as const,
        dataSource: SIMULATED_DATA_SOURCE,
        message: "No monitored system matches this name. Ask the user which system is affected.",
        monitoredSystems: SIMULATED_SYSTEMS.map((candidate) => candidate.name),
      };
    }

    return {
      system: match.name,
      requestedName: system,
      found: true as const,
      simulated: true as const,
      dataSource: SIMULATED_DATA_SOURCE,
      observedAt: new Date().toISOString(),
      environment: match.environment,
      category: match.category,
      owner: match.owner,
      status: match.status,
      cpuPercent: match.cpuPercent,
      memoryPercent: match.memoryPercent,
      averageLatencyMs: match.averageLatencyMs,
      activeConnections: match.activeConnections,
      details: match.details,
      recentAlerts: match.recentAlerts,
    };
  },
});
