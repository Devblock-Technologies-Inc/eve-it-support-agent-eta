import { z } from "zod";

/**
 * Typed, validated view of the process environment.
 *
 * Everything here is server-only. Nothing in this module may be imported by a Client
 * Component: it reads credentials. Values are resolved lazily (per call) so tests and
 * scripts can supply their own environment objects.
 */

export type DeploymentEnvironment = "development" | "preview" | "production";
export type StorageDriver = "vercel-blob" | "local";
export type QueueDriver = "vercel-queues" | "local";
export type BlobCredential = "read-write-token" | "oidc" | "none";

const optionalString = z
  .string()
  .trim()
  .transform((value) => (value.length === 0 ? undefined : value))
  .optional();

const positiveInt = (fallback: number) =>
  z.coerce.number().int().positive().optional().transform((value) => value ?? fallback);

const RawEnvSchema = z.object({
  NODE_ENV: optionalString,
  VERCEL: optionalString,
  VERCEL_ENV: optionalString,
  VERCEL_URL: optionalString,
  VERCEL_PROJECT_PRODUCTION_URL: optionalString,
  VERCEL_REGION: optionalString,
  VERCEL_DEPLOYMENT_ID: optionalString,
  VERCEL_OIDC_TOKEN: optionalString,
  VERCEL_AUTOMATION_BYPASS_SECRET: optionalString,
  PORT: optionalString,

  DATABASE_URL: optionalString,
  POSTGRES_URL: optionalString,

  BLOB_READ_WRITE_TOKEN: optionalString,
  BLOB_STORE_ID: optionalString,
  DOCUMENT_STORAGE_DRIVER: z.enum(["vercel-blob", "local"]).optional(),
  LOCAL_STORAGE_DIR: optionalString,

  DOCUMENT_QUEUE_DRIVER: z.enum(["vercel-queues", "local"]).optional(),
  VERCEL_QUEUE_BASE_URL: optionalString,

  DOCUMENT_MAX_BYTES: positiveInt(20 * 1024 * 1024),
  DOCUMENT_MAX_PAGES: positiveInt(150),
  DOCUMENT_MAX_PROMPT_CHARACTERS: positiveInt(60_000),

  EVE_BASE_URL: optionalString,
  AI_GATEWAY_API_KEY: optionalString,

  VERCEL_API_TOKEN: optionalString,
  VERCEL_TEAM_ID: optionalString,
  VERCEL_TEAM_SLUG: optionalString,
  VERCEL_PROJECT_ID: optionalString,
  VERCEL_PROJECT_NAME: optionalString,

  APP_ACCESS_KEY: optionalString,
});

export interface AppEnv {
  readonly runtime: {
    readonly isVercel: boolean;
    readonly environment: DeploymentEnvironment;
    readonly isProductionBuild: boolean;
    readonly region?: string;
    readonly deploymentUrl?: string;
    readonly productionUrl?: string;
    readonly deploymentId?: string;
    readonly hasOidcToken: boolean;
    readonly automationBypassSecret?: string;
  };
  readonly databaseUrl?: string;
  readonly storage: {
    readonly driver: StorageDriver;
    /** True when the driver was chosen because Vercel Blob is not configured. */
    readonly isFallback: boolean;
    readonly blobCredential: BlobCredential;
    readonly localDirectory: string;
  };
  readonly queue: {
    readonly driver: QueueDriver;
    readonly isFallback: boolean;
    readonly hasLocalBroker: boolean;
  };
  readonly documents: {
    readonly maxBytes: number;
    readonly maxPages: number;
    readonly maxPromptCharacters: number;
  };
  readonly eve: { readonly baseUrl: string };
  readonly aiGateway: { readonly apiKey?: string };
  readonly vercelApi: {
    readonly token?: string;
    readonly teamId?: string;
    readonly teamSlug?: string;
    readonly projectId?: string;
    readonly projectName?: string;
  };
  readonly access: { readonly accessKey?: string };
}

type EnvSource = Readonly<Record<string, string | undefined>>;

export function readEnv(source: EnvSource = process.env): AppEnv {
  const raw = RawEnvSchema.parse(source);
  const environment = resolveEnvironment(raw.VERCEL_ENV);
  // A real Vercel deployment. `vercel dev` also sets VERCEL=1, but with VERCEL_ENV=development,
  // and must keep the local development fallbacks.
  const isVercel = raw.VERCEL === "1" && environment !== "development";
  const isProductionBuild = raw.NODE_ENV === "production";

  const blobCredential: BlobCredential = raw.BLOB_READ_WRITE_TOKEN
    ? "read-write-token"
    : raw.BLOB_STORE_ID && (raw.VERCEL_OIDC_TOKEN || isVercel)
      ? "oidc"
      : "none";

  // Vercel Blob whenever it is configured; the local filesystem only as an explicit or
  // development fallback. Production on Vercel never silently falls back.
  const storageDriver: StorageDriver =
    raw.DOCUMENT_STORAGE_DRIVER ??
    (blobCredential !== "none" || isVercel ? "vercel-blob" : "local");

  // Locally, queue triggers on service-hosted functions can't be registered (`vercel dev`
  // reports DEV_QUEUE_FUNCTION_UNSUPPORTED), so even when the CLI's local broker is running
  // nothing would consume from it. Local development therefore delivers through the
  // in-process dispatcher; set DOCUMENT_QUEUE_DRIVER=vercel-queues to override.
  const hasLocalBroker = raw.VERCEL_QUEUE_BASE_URL !== undefined;
  const queueDriver: QueueDriver = raw.DOCUMENT_QUEUE_DRIVER ?? (isVercel ? "vercel-queues" : "local");

  return {
    runtime: {
      isVercel,
      environment,
      isProductionBuild,
      region: raw.VERCEL_REGION,
      deploymentUrl: raw.VERCEL_URL,
      productionUrl: raw.VERCEL_PROJECT_PRODUCTION_URL,
      deploymentId: raw.VERCEL_DEPLOYMENT_ID,
      hasOidcToken: raw.VERCEL_OIDC_TOKEN !== undefined || isVercel,
      automationBypassSecret: raw.VERCEL_AUTOMATION_BYPASS_SECRET,
    },
    databaseUrl: raw.DATABASE_URL ?? raw.POSTGRES_URL,
    storage: {
      driver: storageDriver,
      isFallback: storageDriver === "local",
      blobCredential,
      localDirectory: raw.LOCAL_STORAGE_DIR ?? ".data/uploads",
    },
    queue: {
      driver: queueDriver,
      isFallback: queueDriver === "local",
      hasLocalBroker,
    },
    documents: {
      maxBytes: raw.DOCUMENT_MAX_BYTES,
      maxPages: raw.DOCUMENT_MAX_PAGES,
      maxPromptCharacters: raw.DOCUMENT_MAX_PROMPT_CHARACTERS,
    },
    eve: {
      // On Vercel, the deployment URL. Under `vercel dev`, VERCEL_URL is the local router
      // (for example localhost:3000), which serves plain HTTP and routes /eve/* to the agents.
      baseUrl: trimTrailingSlash(
        raw.EVE_BASE_URL ??
          (raw.VERCEL_URL
            ? `${isVercel ? "https" : "http"}://${raw.VERCEL_URL}`
            : `http://localhost:${raw.PORT ?? "3000"}`),
      ),
    },
    aiGateway: { apiKey: raw.AI_GATEWAY_API_KEY },
    vercelApi: {
      token: raw.VERCEL_API_TOKEN,
      teamId: raw.VERCEL_TEAM_ID,
      teamSlug: raw.VERCEL_TEAM_SLUG,
      projectId: raw.VERCEL_PROJECT_ID,
      projectName: raw.VERCEL_PROJECT_NAME,
    },
    access: { accessKey: raw.APP_ACCESS_KEY },
  };
}

function resolveEnvironment(value: string | undefined): DeploymentEnvironment {
  return value === "production" || value === "preview" ? value : "development";
}

function trimTrailingSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}
