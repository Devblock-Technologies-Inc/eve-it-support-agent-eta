import { describe, expect, it } from "vitest";
import { readEnv } from "../../core/config/env";
import { getPlatformStatus } from "../../core/config/platform-status";
import getSystemStatus from "../../agents/it-support/agent/tools/get_system_status";
import { findSimulatedSystem } from "../../agents/it-support/agent/lib/system-inventory";

describe("environment resolution", () => {
  it("falls back to local storage and the in-process dispatcher only in local development", () => {
    const env = readEnv({});
    expect(env.storage).toMatchObject({ driver: "local", isFallback: true, blobCredential: "none" });
    expect(env.queue).toMatchObject({ driver: "local", isFallback: true });
    expect(env.eve.baseUrl).toBe("http://localhost:3000");
  });

  it("uses Vercel Blob and Vercel Queues on Vercel, never a fallback", () => {
    const env = readEnv({ VERCEL: "1", VERCEL_ENV: "preview", VERCEL_URL: "app-git-main.vercel.app", BLOB_STORE_ID: "store_1" });
    expect(env.storage).toMatchObject({ driver: "vercel-blob", isFallback: false, blobCredential: "oidc" });
    expect(env.queue.driver).toBe("vercel-queues");
    expect(env.runtime.environment).toBe("preview");
    expect(env.eve.baseUrl).toBe("https://app-git-main.vercel.app");
  });

  it("treats `vercel dev` (VERCEL=1, VERCEL_ENV=development) as local development", () => {
    const env = readEnv({ VERCEL: "1", VERCEL_ENV: "development", VERCEL_URL: "localhost:3000" });
    expect(env.runtime.isVercel).toBe(false);
    expect(env.eve.baseUrl).toBe("http://localhost:3000");
    expect(env.storage.driver).toBe("local");
    expect(env.queue.driver).toBe("local");
  });

  it("uses Vercel Blob locally when credentials were pulled, but keeps the in-process queue dispatcher", () => {
    // `vercel dev` can't register service-hosted queue triggers, so its local broker has no consumer.
    const env = readEnv({ BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x", VERCEL_QUEUE_BASE_URL: "http://127.0.0.1:4111" });
    expect(env.storage).toMatchObject({ driver: "vercel-blob", blobCredential: "read-write-token" });
    expect(env.queue).toMatchObject({ driver: "local", hasLocalBroker: true });
    expect(readEnv({ DOCUMENT_QUEUE_DRIVER: "vercel-queues" }).queue.driver).toBe("vercel-queues");
  });

  it("validates numeric limits", () => {
    expect(readEnv({ DOCUMENT_MAX_BYTES: "1048576" }).documents.maxBytes).toBe(1_048_576);
    expect(() => readEnv({ DOCUMENT_MAX_BYTES: "-1" })).toThrow();
  });

  it("reports integration status without exposing secrets", () => {
    const status = getPlatformStatus(readEnv({ DATABASE_URL: "postgres://user:password@db/app", APP_ACCESS_KEY: "k" }));
    expect(status.authMode).toBe("access-key");
    expect(status.integrations.find((item) => item.id === "postgres")?.state).toBe("live");
    expect(JSON.stringify(status)).not.toContain("password");
  });
});

describe("get_system_status tool (simulated monitoring)", () => {
  const run = (system: string) => getSystemStatus.execute({ system }, {} as never);

  it("keeps the original SQL Server values used by the regression scenario", async () => {
    const result = await run("our SQL Server");
    expect(result).toMatchObject({
      system: "SQL Server",
      found: true,
      simulated: true,
      status: "degraded",
      cpuPercent: 87,
      memoryPercent: 72,
      averageLatencyMs: 1250,
      activeConnections: 195,
    });
  });

  it("resolves aliases and phrasing", () => {
    expect(findSimulatedSystem("MSSQL")?.name).toBe("SQL Server");
    expect(findSimulatedSystem("the vpn")?.name).toBe("VPN Gateway");
    expect(findSimulatedSystem("AD")?.name).toBe("Active Directory");
    expect(findSimulatedSystem("load balancer")).toBeUndefined();
  });

  it("asks for clarification data instead of inventing a status for unknown systems", async () => {
    const result = await run("Mainframe");
    expect(result).toMatchObject({ found: false, simulated: true });
    expect("monitoredSystems" in result && result.monitoredSystems).toContain("SQL Server");
  });
});
