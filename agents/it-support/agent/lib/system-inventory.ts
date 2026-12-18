/**
 * SIMULATED monitoring inventory for the IT support demo.
 *
 * These are fixed, representative values — not live telemetry. Every result the tool
 * returns carries `simulated: true` and a `dataSource` statement, and the agent's
 * instructions forbid presenting it as live data. Values are deterministic so evals and
 * live demos are reproducible.
 */

export type SystemHealth = "healthy" | "degraded" | "outage";

export interface SimulatedAlert {
  readonly severity: "critical" | "warning" | "info";
  readonly message: string;
  readonly minutesAgo: number;
}

export interface SimulatedSystem {
  readonly id: string;
  readonly name: string;
  readonly aliases: readonly string[];
  readonly category: "database" | "application" | "identity" | "network" | "messaging" | "infrastructure";
  readonly environment: "production";
  readonly owner: string;
  readonly status: SystemHealth;
  readonly cpuPercent: number;
  readonly memoryPercent: number;
  readonly averageLatencyMs: number;
  readonly activeConnections: number;
  readonly details: Readonly<Record<string, string | number | boolean | readonly string[]>>;
  readonly recentAlerts: readonly SimulatedAlert[];
}

export const SIMULATED_SYSTEMS: readonly SimulatedSystem[] = [
  {
    id: "sql-server-prod",
    name: "SQL Server",
    aliases: ["sql server", "sqlserver", "mssql", "sql", "database", "sqlprod01", "erp database"],
    category: "database",
    environment: "production",
    owner: "Database Operations",
    // Original tool values, preserved for the regression scenario.
    status: "degraded",
    cpuPercent: 87,
    memoryPercent: 72,
    averageLatencyMs: 1250,
    activeConnections: 195,
    details: {
      instance: "SQLPROD01\\ERP",
      version: "SQL Server 2022 Enterprise (16.x)",
      blockedSessions: 14,
      longestBlockingChainSeconds: 182,
      headBlockerSessionId: 87,
      topWaitTypes: ["LCK_M_X", "CXPACKET", "PAGEIOLATCH_SH"],
      deadlocksLastHour: 3,
      connectionPoolUtilizationPercent: 94,
      availabilityGroupState: "SYNCHRONIZED",
      lastFullBackupHoursAgo: 9,
    },
    recentAlerts: [
      { severity: "critical", message: "CPU above 85% for 20 minutes", minutesAgo: 18 },
      { severity: "warning", message: "Blocking chain longer than 120 seconds", minutesAgo: 6 },
      { severity: "warning", message: "Average query latency above 1000 ms", minutesAgo: 4 },
    ],
  },
  {
    id: "erp-app",
    name: "ERP Application",
    aliases: ["erp", "erp application", "sap", "finance app"],
    category: "application",
    environment: "production",
    owner: "Business Applications",
    status: "degraded",
    cpuPercent: 41,
    memoryPercent: 63,
    averageLatencyMs: 2300,
    activeConnections: 640,
    details: {
      dependentOn: ["SQL Server"],
      timeoutErrorsLast15Minutes: 212,
      p95PageLoadMs: 5400,
      affectedUsersEstimate: 200,
    },
    recentAlerts: [{ severity: "warning", message: "p95 page load above 5 seconds", minutesAgo: 9 }],
  },
  {
    id: "exchange",
    name: "Exchange Online",
    aliases: ["exchange", "email", "mail", "outlook", "exchange online"],
    category: "messaging",
    environment: "production",
    owner: "Collaboration Services",
    status: "healthy",
    cpuPercent: 22,
    memoryPercent: 48,
    averageLatencyMs: 180,
    activeConnections: 3120,
    details: { mailQueueLength: 4, deliveryDelaySeconds: 2 },
    recentAlerts: [],
  },
  {
    id: "active-directory",
    name: "Active Directory",
    aliases: ["active directory", "ad", "domain controller", "ldap", "entra", "identity", "sso"],
    category: "identity",
    environment: "production",
    owner: "Identity & Access Management",
    status: "healthy",
    cpuPercent: 18,
    memoryPercent: 39,
    averageLatencyMs: 35,
    activeConnections: 860,
    details: { replicationHealthy: true, failedSignInsLastHour: 37, domainControllersOnline: "4/4" },
    recentAlerts: [{ severity: "info", message: "Scheduled certificate renewal in 12 days", minutesAgo: 240 }],
  },
  {
    id: "vpn-gateway",
    name: "VPN Gateway",
    aliases: ["vpn", "vpn gateway", "remote access", "globalprotect", "anyconnect"],
    category: "network",
    environment: "production",
    owner: "Network Engineering",
    status: "healthy",
    cpuPercent: 54,
    memoryPercent: 51,
    averageLatencyMs: 48,
    activeConnections: 1420,
    details: { tunnelCapacityPercent: 71, packetLossPercent: 0.1 },
    recentAlerts: [],
  },
  {
    id: "file-server",
    name: "File Server",
    aliases: ["file server", "file share", "nas", "shared drive", "smb"],
    category: "infrastructure",
    environment: "production",
    owner: "Infrastructure Operations",
    status: "healthy",
    cpuPercent: 12,
    memoryPercent: 44,
    averageLatencyMs: 22,
    activeConnections: 305,
    details: { volumeUtilizationPercent: 78, snapshotsHealthy: true },
    recentAlerts: [{ severity: "info", message: "Volume utilization above 75%", minutesAgo: 1440 }],
  },
];

export const SIMULATED_DATA_SOURCE =
  "Simulated monitoring snapshot for demonstration purposes (not live telemetry).";

function normalize(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Finds a system by name or alias; tolerant of phrasing such as "our SQL Server". */
export function findSimulatedSystem(query: string): SimulatedSystem | undefined {
  const needle = normalize(query);
  if (needle.length === 0) return undefined;
  const exact = SIMULATED_SYSTEMS.find(
    (system) => normalize(system.name) === needle || system.aliases.some((alias) => normalize(alias) === needle),
  );
  if (exact !== undefined) return exact;
  // Longest alias first, so "erp database" resolves to SQL Server before "erp".
  const candidates = SIMULATED_SYSTEMS.flatMap((system) =>
    [system.name, ...system.aliases].map((alias) => ({ system, alias: normalize(alias) })),
  )
    // Short aliases such as "ad" only match exactly; substring matches need 3+ characters.
    .filter(({ alias }) => alias.length >= 3 && needle.includes(alias))
    .sort((a, b) => b.alias.length - a.alias.length);
  return candidates[0]?.system;
}
