import type { Pool, PoolClient, QueryResultRow } from "pg";
import { readEnv } from "../config/env";
import { ConfigurationError } from "../shared/errors";
import { runMigrations } from "./migrations";

/**
 * Postgres access shared by the web app (route handlers, queue consumer) and the eve
 * agent services (telemetry instrumentation).
 *
 * - One lazily created pool per process. `pg` is imported inside the function so the
 *   agent bundles stay small and processes without a database never load it.
 * - On Vercel, `attachDatabasePool` lets Fluid compute release idle connections before an
 *   instance is suspended, so concurrent invocations share a small pool safely.
 * - Migrations run once per process, serialized across processes by an advisory lock.
 */

export interface Queryable {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<readonly Row[]>;
}

export interface Database extends Queryable {
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
}

let databasePromise: Promise<Database> | undefined;

export function isDatabaseConfigured(): boolean {
  return readEnv().databaseUrl !== undefined;
}

/** Returns the shared database, creating the pool and applying migrations on first use. */
export function getDatabase(): Promise<Database> {
  databasePromise ??= createDatabase().catch((error: unknown) => {
    // Let the next caller retry instead of caching a failed connection forever.
    databasePromise = undefined;
    throw error;
  });
  return databasePromise;
}

async function createDatabase(): Promise<Database> {
  const env = readEnv();
  if (env.databaseUrl === undefined) {
    throw new ConfigurationError(
      "DATABASE_NOT_CONFIGURED",
      "DATABASE_URL is not set. Connect a Postgres database (for example Neon from the Vercel Marketplace) or run `docker compose up -d db` locally.",
    );
  }

  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: env.databaseUrl,
    max: 5,
    idleTimeoutMillis: 5_000,
    connectionTimeoutMillis: 5_000,
    application_name: "it-support-agent",
  });
  pool.on("error", (error) => {
    console.warn("[db] idle client error:", error.message);
  });

  if (env.runtime.isVercel) {
    const { attachDatabasePool } = await import("@vercel/functions");
    attachDatabasePool(pool);
  }

  await runMigrations(pool);
  return wrapPool(pool);
}

export function wrapPool(pool: Pool): Database {
  return {
    async query<Row extends QueryResultRow>(sql: string, params: readonly unknown[] = []) {
      const result = await pool.query<Row>(sql, params as unknown[]);
      return result.rows;
    },
    async transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const value = await work(wrapClient(client));
        await client.query("commit");
        return value;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
  };
}

function wrapClient(client: PoolClient): Queryable {
  return {
    async query<Row extends QueryResultRow>(sql: string, params: readonly unknown[] = []) {
      const result = await client.query<Row>(sql, params as unknown[]);
      return result.rows;
    },
  };
}

/** Test hook: forget the cached pool so a test can point at another database. */
export function resetDatabaseForTests(): void {
  databasePromise = undefined;
}
