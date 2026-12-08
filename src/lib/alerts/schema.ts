import type { Client } from "@libsql/client";
import { tableColumns } from "@/lib/db/columns";

/**
 * Alert tables, applied idempotently from src/lib/db/schema.ts migrate().
 * Times are epoch milliseconds.
 *
 * - push_subscriptions: one row per browser push endpoint (id = SHA-256 of
 *   the endpoint, so the same device can only be registered once and moves
 *   to whoever registered it last). Each row belongs to the session that
 *   registered it (`session_id` = sessions.id, the token's SHA-256) and is
 *   deleted with that session; `vapid_key` is the server public key the
 *   browser subscribed with (rows for another key are never sent to).
 * - alert_events: the in-app alert list (at most MAX_EVENTS_PER_USER kept).
 *   `direction` is "up" or "down".
 * - alert_state: per user/token/kind arming, so a crossing fires once and
 *   re-arms only after the price moves back (see rules.ts). `threshold` is
 *   the value the state was armed for; a changed threshold starts fresh.
 * - app_secrets: small server-side key/value store (generated VAPID keys,
 *   the push topic key, the alert-run lease and cursor). Never exposed by
 *   any route except the VAPID public key.
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id TEXT,
    vapid_key TEXT,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    label TEXT,
    created_at INTEGER NOT NULL,
    last_ok_at INTEGER,
    failures INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id)`,
  `CREATE TABLE IF NOT EXISTS alert_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('price_above', 'price_below', 'move_24h')),
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    url TEXT NOT NULL,
    price REAL,
    threshold REAL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    direction TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS alert_events_user ON alert_events(user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS alert_state (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    armed INTEGER NOT NULL DEFAULT 1,
    last_fired_at INTEGER,
    threshold REAL,
    PRIMARY KEY (user_id, token_id, kind)
  )`,
  `CREATE TABLE IF NOT EXISTS app_secrets (
    name TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
];

/** Columns added after the first release, per table (name → SQL type). Table and column names are constants. */
const ADDED_COLUMNS: ReadonlyArray<[table: string, column: string, type: string]> = [
  ["push_subscriptions", "session_id", "TEXT"],
  ["push_subscriptions", "vapid_key", "TEXT"],
  ["alert_events", "direction", "TEXT"],
];

/** Indexes on added columns: created after the columns exist. */
const LATE_STATEMENTS = ["CREATE INDEX IF NOT EXISTS push_subscriptions_session ON push_subscriptions(session_id)"];

/** Tables whose columns must be read (PRAGMA table_info) before alertSchemaStatements can be built. */
export const ALERT_INSPECTED_TABLES: readonly string[] = [...new Set(ADDED_COLUMNS.map(([table]) => table))];

/**
 * DDL for the alert tables, given the columns the inspected tables already
 * have (a missing table is an empty set: CREATE TABLE gives it every column).
 * Run in one batch from src/lib/db/schema.ts migrate().
 *
 * Devices registered before subscriptions were bound to a session are no
 * longer deleted here (that was a full scan on every open): the scheduled
 * cleanup (src/lib/db/cleanup.ts) removes them, and pushToUser never sends
 * to them.
 */
export function alertSchemaStatements(columns: ReadonlyMap<string, ReadonlySet<string>>): string[] {
  const out = [...STATEMENTS];
  for (const [table, column, type] of ADDED_COLUMNS) {
    const existing = columns.get(table);
    if (!existing || existing.size === 0 || existing.has(column)) continue;
    out.push(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  return [...out, ...LATE_STATEMENTS];
}

/** Alert tables on their own (tests, tools): reads the columns once, then one batch. Idempotent. */
export async function migrateAlerts(client: Client): Promise<void> {
  await client.batch(alertSchemaStatements(await tableColumns(client, ALERT_INSPECTED_TABLES)), "write");
}
