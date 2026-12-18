import type { Pool } from "pg";

/**
 * Ordered, append-only schema migrations. Never edit an applied migration: add a new one.
 *
 * `runMigrations` takes a session-level advisory lock so concurrent cold starts (web
 * functions, queue consumers, agent services) apply each migration exactly once.
 */
export const MIGRATIONS: readonly { readonly id: string; readonly sql: string }[] = [
  {
    id: "001_documents",
    sql: `
      create table documents (
        id uuid primary key,
        workspace_id text not null,
        sequence bigint generated always as identity,
        file_name text not null,
        size_bytes bigint not null check (size_bytes > 0),
        content_type text not null,
        storage_driver text not null,
        blob_pathname text not null unique,
        status text not null check (status in ('uploaded','queued','processing','retrying','completed','failed')),
        generation integer not null default 1,
        idempotency_key text not null,
        queue_transport text,
        queue_message_id text,
        delivery_count integer not null default 0,
        attempt_count integer not null default 0,
        lease_owner text,
        lease_expires_at timestamptz,
        page_count integer,
        extracted_characters integer,
        text_truncated boolean,
        summary text,
        summary_details jsonb,
        model_id text,
        input_tokens integer,
        output_tokens integer,
        cost_usd numeric(14, 8),
        agent_session_id text,
        error_code text,
        error_message text,
        error_retryable boolean,
        uploaded_at timestamptz not null,
        submitted_at timestamptz not null default now(),
        queued_at timestamptz,
        first_processing_started_at timestamptz,
        processing_started_at timestamptz,
        completed_at timestamptz,
        failed_at timestamptz,
        updated_at timestamptz not null default now()
      );
      create unique index documents_sequence_key on documents (sequence);
      create unique index documents_idempotency_key on documents (idempotency_key);
      create index documents_workspace_sequence_idx on documents (workspace_id, sequence desc);
      create index documents_status_idx on documents (status);

      create table document_events (
        id bigint generated always as identity primary key,
        document_id uuid not null references documents (id) on delete cascade,
        type text not null,
        occurred_at timestamptz not null default now(),
        generation integer,
        delivery_count integer,
        message text,
        data jsonb
      );
      create index document_events_document_idx on document_events (document_id, id);
      create index document_events_type_time_idx on document_events (type, occurred_at);
    `,
  },
  {
    id: "002_agent_telemetry",
    sql: `
      create table agent_sessions (
        session_id text primary key,
        root_session_id text not null,
        agent_name text not null,
        feature text not null,
        parent_session_id text,
        parent_call_id text,
        channel_kind text,
        title text,
        started_at timestamptz not null,
        ended_at timestamptz,
        outcome text,
        error_code text,
        environment text not null
      );
      create index agent_sessions_started_idx on agent_sessions (started_at desc);
      create index agent_sessions_root_idx on agent_sessions (root_session_id);

      create table agent_turns (
        session_id text not null,
        turn_id text not null,
        root_session_id text not null,
        agent_name text not null,
        feature text not null,
        is_subagent boolean not null default false,
        sequence integer,
        started_at timestamptz not null,
        settled_at timestamptz,
        duration_ms integer,
        outcome text,
        error_code text,
        environment text not null,
        primary key (session_id, turn_id)
      );
      create index agent_turns_started_idx on agent_turns (started_at desc);

      create table model_calls (
        idempotency_key text primary key,
        session_id text not null,
        root_session_id text,
        turn_id text,
        feature text not null,
        model_id text,
        provider text,
        response_model_id text,
        gateway_provider text,
        generation_id text,
        started_at timestamptz,
        settled_at timestamptz,
        duration_ms integer,
        outcome text,
        finish_reason text,
        error_type text,
        input_tokens integer,
        output_tokens integer,
        cache_read_tokens integer,
        cache_write_tokens integer,
        cost_usd numeric(14, 8),
        market_cost_usd numeric(14, 8),
        cost_source text,
        environment text not null
      );
      create index model_calls_settled_idx on model_calls (settled_at desc);
      create index model_calls_session_idx on model_calls (session_id);

      create table capability_calls (
        idempotency_key text primary key,
        call_id text not null,
        session_id text not null,
        root_session_id text,
        turn_id text,
        feature text not null,
        kind text not null,
        name text not null,
        is_remote boolean not null default false,
        framework_tool boolean,
        requested_at timestamptz,
        settled_at timestamptz,
        duration_ms integer,
        outcome text,
        error_code text,
        input_tokens integer,
        output_tokens integer,
        environment text not null
      );
      create index capability_calls_requested_idx on capability_calls (requested_at desc);
      create index capability_calls_session_idx on capability_calls (session_id);
    `,
  },
];

const MIGRATION_LOCK_KEY = "it-support-agent:schema-migrations";

/**
 * Applies pending migrations. Safe behind transaction-mode connection poolers (Neon's
 * pooled DATABASE_URL, PgBouncer): everything runs in ONE transaction on one connection,
 * serialized by a transaction-scoped advisory lock that Postgres releases at commit or
 * rollback. (A session-level lock could stay held on a pooled backend and block later
 * cold starts.) DDL is transactional in Postgres, so a failed migration leaves nothing
 * half-applied.
 */
export async function runMigrations(pool: Pool): Promise<readonly string[]> {
  // Fast path for every cold start once the schema is current: one read, no lock.
  if (await allMigrationsApplied(pool)) return [];

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [MIGRATION_LOCK_KEY]);
    await client.query(
      "create table if not exists schema_migrations (id text primary key, applied_at timestamptz not null default now())",
    );
    // Re-read under the lock: another instance may have just applied them.
    const done = new Set(
      (await client.query<{ id: string }>("select id from schema_migrations")).rows.map((row) => row.id),
    );
    const applied: string[] = [];
    for (const migration of MIGRATIONS) {
      if (done.has(migration.id)) continue;
      await client.query(migration.sql);
      await client.query("insert into schema_migrations (id) values ($1)", [migration.id]);
      applied.push(migration.id);
    }
    await client.query("commit");
    return applied;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function allMigrationsApplied(pool: Pool): Promise<boolean> {
  try {
    const result = await pool.query<{ id: string }>("select id from schema_migrations");
    const done = new Set(result.rows.map((row) => row.id));
    return MIGRATIONS.every((migration) => done.has(migration.id));
  } catch {
    // Fresh database (no table yet): take the locked path, which creates it.
    return false;
  }
}
