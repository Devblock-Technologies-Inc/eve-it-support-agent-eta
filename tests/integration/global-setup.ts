import { Pool } from "pg";
import { runMigrations } from "../../core/db/migrations";

/**
 * Integration tests run against a real Postgres database named by TEST_DATABASE_URL.
 * The database is reset before the run, so its name must end in `_test`.
 *
 *   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:54329/it_support_agent_test npm run test:integration
 */
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL;
  if (url === undefined || url.trim() === "") {
    throw new Error(
      "TEST_DATABASE_URL is not set. Start Postgres (`npm run db:up`), create a database whose name ends in _test, and set TEST_DATABASE_URL.",
    );
  }
  const name = new URL(url).pathname.replace(/^\//, "");
  if (!name.endsWith("_test")) {
    throw new Error(`Refusing to reset database "${name}": integration tests only run against databases named *_test.`);
  }

  const pool = new Pool({ connectionString: url, max: 2 });
  try {
    await pool.query("drop schema public cascade; create schema public;");
    await runMigrations(pool);
    // A second run must be a no-op (idempotent, lock-protected migrations).
    const reapplied = await runMigrations(pool);
    if (reapplied.length > 0) throw new Error(`Migrations re-applied: ${reapplied.join(", ")}`);
  } finally {
    await pool.end();
  }
}
