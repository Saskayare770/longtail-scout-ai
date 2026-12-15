import type { Client } from "@libsql/client";

/** Every kind an alert event can have: the price rules (rules.ts) and the whale rules (whale-rules.ts). Constants only. */
export const ALERT_EVENT_KINDS = ["price_above", "price_below", "move_24h", "whale_token", "whale_wallet", "whale_accumulation"] as const;
export type AlertEventKind = (typeof ALERT_EVENT_KINDS)[number];

const KIND_CHECK = `CHECK (kind IN (${ALERT_EVENT_KINDS.map((kind) => `'${kind}'`).join(", ")}))`;

/** alert_events as it is created now (also the shape a rebuild copies into). */
function alertEventsTable(name: string): string {
  return `CREATE TABLE IF NOT EXISTS ${name} (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_id TEXT NOT NULL,
    kind TEXT NOT NULL ${KIND_CHECK},
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    url TEXT NOT NULL,
    price REAL,
    threshold REAL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    direction TEXT
  )`;
}

const EVENT_COLUMNS = "id, user_id, token_id, kind, title, body, url, price, threshold, created_at, read_at, direction";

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
 *   `direction` is "up" or "down" (a whale buy is up, a sell down). Its
 *   kind CHECK lists ALERT_EVENT_KINDS; a table created before the whale
 *   kinds existed is rebuilt once (schema version 6): copied into a new
 *   table with the wider CHECK, dropped and renamed, in the migration batch.
 * - whale_alert_state: when a once-in-a-while whale alert (accumulation)
 *   last fired for an account and token, so it waits ACCUMULATION_EVERY_MS
 *   before firing again.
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
  alertEventsTable("alert_events"),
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
  `CREATE TABLE IF NOT EXISTS whale_alert_state (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    mint TEXT NOT NULL,
    kind TEXT NOT NULL,
    last_fired_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, mint, kind)
  )`,
  `CREATE INDEX IF NOT EXISTS whale_alert_state_fired ON whale_alert_state(last_fired_at)`,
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
 * Statements that rebuild alert_events with the current kind CHECK, given
 * the table's stored DDL (null: no table yet, nothing to do). Rows of a kind
 * the CHECK does not allow are not copied (the app never wrote any). Runs
 * after the added columns, so every copied column exists.
 */
function eventRebuild(eventsDdl: string | null): string[] {
  if (eventsDdl === null || ALERT_EVENT_KINDS.every((kind) => eventsDdl.includes(`'${kind}'`))) return [];
  const kinds = ALERT_EVENT_KINDS.map((kind) => `'${kind}'`).join(", ");
  return [
    "DROP TABLE IF EXISTS alert_events_rebuild",
    alertEventsTable("alert_events_rebuild"),
    `INSERT INTO alert_events_rebuild (${EVENT_COLUMNS}) SELECT ${EVENT_COLUMNS} FROM alert_events WHERE kind IN (${kinds}) ORDER BY rowid`,
    "DROP TABLE alert_events",
    "ALTER TABLE alert_events_rebuild RENAME TO alert_events",
    "CREATE INDEX IF NOT EXISTS alert_events_user ON alert_events(user_id, created_at)",
  ];
}

/** What alertSchemaStatements needs to know about the database, read in one round trip. */
export interface AlertSchemaInputs {
  columns: ReadonlyMap<string, ReadonlySet<string>>;
  /** alert_events' stored CREATE statement, or null when the table does not exist. */
  eventsDdl: string | null;
}

/** The inspected tables' columns and alert_events' DDL, in one read batch (a missing table reads as an empty set / null). */
export async function readAlertSchemaInputs(client: Client): Promise<AlertSchemaInputs> {
  const results = await client.batch(
    [...ALERT_INSPECTED_TABLES.map((table) => `PRAGMA table_info(${table})`), "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'alert_events'"],
    "deferred",
  );
  const columns = new Map<string, Set<string>>();
  ALERT_INSPECTED_TABLES.forEach((table, index) => {
    columns.set(table, new Set((results[index].rows as unknown as Array<{ name: string }>).map((row) => String(row.name))));
  });
  const row = results[ALERT_INSPECTED_TABLES.length].rows[0] as unknown as { sql: unknown } | undefined;
  return { columns, eventsDdl: row && typeof row.sql === "string" ? row.sql : null };
}

/**
 * DDL for the alert tables, given the columns the inspected tables already
 * have (a missing table is an empty set: CREATE TABLE gives it every column)
 * and alert_events' stored DDL (an old kind CHECK is rebuilt).
 * Run in one batch from src/lib/db/schema.ts migrate().
 *
 * Devices registered before subscriptions were bound to a session are no
 * longer deleted here (that was a full scan on every open): the scheduled
 * cleanup (src/lib/db/cleanup.ts) removes them, and pushToUser never sends
 * to them.
 */
export function alertSchemaStatements({ columns, eventsDdl }: AlertSchemaInputs): string[] {
  const out = [...STATEMENTS];
  for (const [table, column, type] of ADDED_COLUMNS) {
    const existing = columns.get(table);
    if (!existing || existing.size === 0 || existing.has(column)) continue;
    out.push(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
  return [...out, ...eventRebuild(eventsDdl), ...LATE_STATEMENTS];
}

/** Alert tables on their own (tests, tools): reads what it needs once, then one batch. Idempotent. */
export async function migrateAlerts(client: Client): Promise<void> {
  await client.batch(alertSchemaStatements(await readAlertSchemaInputs(client)), "write");
}
