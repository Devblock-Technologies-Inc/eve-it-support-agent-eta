import { Pool } from "pg";
import { MIGRATIONS, runMigrations } from "../core/db/migrations";

/**
 * Applies pending schema migrations to DATABASE_URL (or POSTGRES_URL).
 *
 *   npm run db:migrate
 *
 * The application also applies migrations on first database use, guarded by an advisory
 * lock, so this script is for explicit, auditable rollouts (for example before promoting a
 * deployment) and for local setup.
 */
async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL ?? process.env.POSTGRES_URL;
  if (connectionString === undefined || connectionString.trim() === "") {
    console.error("DATABASE_URL is not set. Run `npm run db:up` and export DATABASE_URL, or `vercel env pull`.");
    process.exitCode = 1;
    return;
  }
  const pool = new Pool({ connectionString, max: 1 });
  try {
    const applied = await runMigrations(pool);
    console.log(
      applied.length === 0
        ? `Schema is up to date (${MIGRATIONS.length} migrations).`
        : `Applied ${applied.length} migration(s): ${applied.join(", ")}`,
    );
  } finally {
    await pool.end();
  }
}

await main();
