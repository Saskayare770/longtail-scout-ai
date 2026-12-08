import type { Client } from "@libsql/client";

/**
 * Alert tables, applied idempotently from src/lib/db/schema.ts migrate().
 * Times are epoch milliseconds.
 *
 * - push_subscriptions: one row per browser push endpoint (id = SHA-256 of
 *   the endpoint, so the same device can only be registered once and moves
 *   to whoever registered it last).
 * - alert_events: the in-app alert list (at most MAX_EVENTS_PER_USER kept).
 * - alert_state: per user/token/kind arming, so a crossing fires once and
 *   re-arms only after the price moves back (see rules.ts). `threshold` is
 *   the value the state was armed for; a changed threshold starts fresh.
 * - app_secrets: small server-side key/value store (generated VAPID keys,
 *   the alert-run lease). Never exposed by any route except the VAPID
 *   public key.
 */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
    read_at INTEGER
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

/** Alert tables (push subscriptions, alert events, alert state, app secrets). Called from src/lib/db/schema.ts migrate(). */
export async function migrateAlerts(client: Client): Promise<void> {
  for (const sql of STATEMENTS) await client.execute(sql);
}
