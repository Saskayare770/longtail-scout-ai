import type { Client, InStatement } from "@libsql/client";
import { alertSchemaStatements, readAlertSchemaInputs, type AlertSchemaInputs } from "@/lib/alerts/schema";
import { TOKEN_FACT_STATEMENTS } from "@/lib/data/facts/schema";
import { WHALE_STATEMENTS } from "@/lib/data/whales/schema";
import { TELEMETRY_STATEMENTS } from "@/lib/telemetry/schema";

/**
 * Schema, applied idempotently. Times are epoch milliseconds. Secrets are
 * never stored in plain form: sessions are kept by the SHA-256 of their
 * token, login codes by a keyed hash, sign-in limit keys by a keyed hash of
 * the (normalised) email or of the visitor's network.
 *
 * Versioned: `schema_meta.version` records the last SCHEMA_VERSION applied.
 * Opening a database that is current costs one read; otherwise the columns
 * of the tables that gained columns are read (one round trip) and every
 * statement runs in one write batch. Bump SCHEMA_VERSION whenever a statement
 * here or in a feature module's schema (alerts, telemetry, token facts, whales)
 * changes. Version 2 (2026-12-12): token_facts. Version 3 (2026-12-15):
 * whale_tokens and whale_trades. Version 4 (2026-12-15): whale_budget.
 * Version 5 (2026-12-15): whale traders, holders, wallets and lookups.
 * Version 6 (2026-12-15): whale alert kinds (alert_events rebuilt with the
 * wider kind CHECK) and whale_alert_state.
 * Version 7 (2026-12-16): whale_watch (tokens followed for whale alerts).
 * Version 8 (2026-12-16): whale_realtime (wallets watched in real time).
 *
 * Cleanups (expired codes, sessions, nonces, old counters, telemetry
 * retention) never run here: see src/lib/db/cleanup.ts, called by the
 * scheduled alert run.
 */
export const SCHEMA_VERSION = 8;

const CORE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    wallet TEXT UNIQUE,
    name TEXT,
    avatar BLOB,
    avatar_type TEXT,
    avatar_updated_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS email_codes (
    email TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS email_codes_expires ON email_codes(expires_at)`,
  `CREATE TABLE IF NOT EXISTS wallet_nonces (
    nonce TEXT PRIMARY KEY,
    address TEXT NOT NULL,
    message TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS wallet_nonces_expires ON wallet_nonces(expires_at)`,
  `CREATE TABLE IF NOT EXISTS user_data (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind)
  )`,
  // Sign-in limits shared by every server instance (src/lib/auth/counters.ts): one row per
  // code sent ("send"), code sent from a network ("send_net"), wrong code ("wrong") or account
  // created ("signup"). `key` is a keyed hash of the normalised email or of the visitor's network
  // ("net:…"), or "all". Rows older than a day are deleted by the cleanup.
  `CREATE TABLE IF NOT EXISTS auth_events (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS auth_events_key ON auth_events(kind, key, at)`,
  `CREATE INDEX IF NOT EXISTS auth_events_kind_at ON auth_events(kind, at)`,
  `CREATE TABLE IF NOT EXISTS schema_meta (
    name TEXT PRIMARY KEY,
    value INTEGER NOT NULL
  )`,
];

/** The schema version stored in the database; 0 when it was never versioned (or is empty). */
export async function storedSchemaVersion(client: Client): Promise<number> {
  try {
    const result = await client.execute("SELECT value FROM schema_meta WHERE name = 'version'");
    const value = Number((result.rows[0] as unknown as { value: unknown } | undefined)?.value ?? 0);
    return Number.isFinite(value) ? value : 0;
  } catch (error) {
    if (/no such table/i.test(error instanceof Error ? error.message : String(error))) return 0;
    throw error;
  }
}

/** Every DDL statement plus the version stamp, given what the alert schema reads first (columns, alert_events' DDL). */
export function schemaStatements(alerts: AlertSchemaInputs): InStatement[] {
  return [
    ...CORE_STATEMENTS,
    ...alertSchemaStatements(alerts),
    ...TELEMETRY_STATEMENTS,
    ...TOKEN_FACT_STATEMENTS,
    ...WHALE_STATEMENTS,
    {
      sql: "INSERT INTO schema_meta (name, value) VALUES ('version', ?) ON CONFLICT(name) DO UPDATE SET value = MAX(value, excluded.value)",
      args: [SCHEMA_VERSION],
    },
  ];
}

async function applySchema(client: Client): Promise<void> {
  await client.batch(schemaStatements(await readAlertSchemaInputs(client)), "write");
}

/**
 * Brings the schema up to SCHEMA_VERSION. Returns false when it already was
 * (one read), true when the migration batch ran.
 */
export async function migrate(client: Client): Promise<boolean> {
  // Per connection, and only meaningful for a local file (remote HTTP requests keep no connection state).
  if (client.protocol === "file") await client.execute("PRAGMA foreign_keys = ON");
  if ((await storedSchemaVersion(client)) >= SCHEMA_VERSION) return false;
  try {
    await applySchema(client);
  } catch (error) {
    // A parallel cold start may have migrated first (e.g. its ALTER TABLE won the race and ours failed).
    if ((await storedSchemaVersion(client).catch(() => 0)) >= SCHEMA_VERSION) return false;
    // Otherwise read the columns again and try once more; a second failure is real.
    try {
      await applySchema(client);
    } catch {
      throw error;
    }
  }
  return true;
}
