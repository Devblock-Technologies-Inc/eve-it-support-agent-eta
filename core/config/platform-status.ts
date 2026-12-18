import { authorizationMode, type AuthorizationMode } from "../auth/principal";
import { readEnv, type AppEnv, type DeploymentEnvironment } from "./env";

export type IntegrationState = "live" | "fallback" | "unconfigured";

export interface IntegrationStatus {
  readonly id: "ai-gateway" | "postgres" | "blob" | "queues" | "vercel-api";
  readonly label: string;
  readonly state: IntegrationState;
  readonly detail: string;
}

export interface PlatformStatus {
  readonly environment: DeploymentEnvironment;
  readonly isVercel: boolean;
  readonly region: string | null;
  readonly authMode: AuthorizationMode;
  readonly integrations: readonly IntegrationStatus[];
}

/** What is connected in this environment. Contains no secrets: safe to render. */
export function getPlatformStatus(env: AppEnv = readEnv()): PlatformStatus {
  const gatewayCredential = env.aiGateway.apiKey !== undefined || env.runtime.hasOidcToken;
  return {
    environment: env.runtime.environment,
    isVercel: env.runtime.isVercel,
    region: env.runtime.region ?? null,
    authMode: authorizationMode(env.access.accessKey),
    integrations: [
      {
        id: "ai-gateway",
        label: "AI Gateway",
        state: gatewayCredential ? "live" : "unconfigured",
        detail: gatewayCredential
          ? env.aiGateway.apiKey !== undefined
            ? "Authenticated with an API key"
            : "Authenticated with Vercel OIDC"
          : "Run `vercel link && vercel env pull` or set AI_GATEWAY_API_KEY for model calls",
      },
      {
        id: "postgres",
        label: "Postgres",
        state: env.databaseUrl !== undefined ? "live" : "unconfigured",
        detail:
          env.databaseUrl !== undefined
            ? "Document records and agent telemetry"
            : "Set DATABASE_URL (Neon via Vercel Marketplace, or `docker compose up -d db`)",
      },
      {
        id: "blob",
        label: "Vercel Blob",
        state: env.storage.driver === "vercel-blob" ? (env.storage.blobCredential === "none" ? "unconfigured" : "live") : "fallback",
        detail:
          env.storage.driver === "vercel-blob"
            ? env.storage.blobCredential === "none"
              ? "Connect a private Blob store to this project"
              : `Private store · ${env.storage.blobCredential === "oidc" ? "OIDC" : "read-write token"}`
            : "Local filesystem fallback (development only)",
      },
      {
        id: "queues",
        label: "Vercel Queues",
        state: env.queue.driver === "vercel-queues" ? "live" : "fallback",
        detail:
          env.queue.driver === "vercel-queues"
            ? env.queue.hasLocalBroker
              ? "Vercel CLI local broker"
              : "Topic document-processing · push consumer"
            : "In-process dispatcher fallback (development only)",
      },
      {
        id: "vercel-api",
        label: "Vercel REST API",
        state: env.vercelApi.token !== undefined && env.vercelApi.projectId !== undefined ? "live" : "unconfigured",
        detail:
          env.vercelApi.token !== undefined && env.vercelApi.projectId !== undefined
            ? "Deployment activity for the Observability page"
            : "Optional: VERCEL_API_TOKEN and VERCEL_PROJECT_ID for build activity",
      },
    ],
  };
}
