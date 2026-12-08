import type { Client } from "@libsql/client";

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

async function columnsOf(client: Client, table: string): Promise<Set<string>> {
  const result = await client.execute(`PRAGMA table_info(${table})`);
  return new Set((result.rows as unknown as Array<{ name: string }>).map((row) => String(row.name)));
}

/** ALTER TABLE … ADD COLUMN only when the column is missing (a parallel migration adding it first is fine). */
async function addMissingColumns(client: Client): Promise<void> {
  for (const [table, column, type] of ADDED_COLUMNS) {
    if ((await columnsOf(client, table)).has(column)) continue;
    try {
      await client.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    } catch (error) {
      if (!(await columnsOf(client, table)).has(column)) throw error;
    }
  }
}

/** Alert tables (push subscriptions, alert events, alert state, app secrets). Called from src/lib/db/schema.ts migrate(). */
export async function migrateAlerts(client: Client): Promise<void> {
  for (const sql of STATEMENTS) await client.execute(sql);
  await addMissingColumns(client);
  await client.execute("CREATE INDEX IF NOT EXISTS push_subscriptions_session ON push_subscriptions(session_id)");
  // Devices registered before subscriptions were bound to a session cannot be tied to a sign-in:
  // drop them (the browser registers again on its next signed-in visit).
  await client.execute("DELETE FROM push_subscriptions WHERE session_id IS NULL");
}
