import { Pool } from "pg";
import { wrapPool, type Database } from "../../core/db/client";

export interface TestDatabase {
  readonly db: Database;
  readonly pool: Pool;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export function connectTestDatabase(): TestDatabase {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 10 });
  return {
    db: wrapPool(pool),
    pool,
    async reset() {
      await pool.query(
        "truncate documents, document_events, agent_sessions, agent_turns, model_calls, capability_calls restart identity cascade",
      );
    },
    async close() {
      await pool.end();
    },
  };
}
