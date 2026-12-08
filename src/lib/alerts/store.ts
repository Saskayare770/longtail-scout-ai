import { randomUUID } from "node:crypto";
import type { Client, InStatement } from "@libsql/client";
import { sha256Hex } from "@/lib/auth/crypto";
import { ALERT_KINDS, stateKey, type AlertKind, type AlertState, type FiredAlert, type StateChange } from "@/lib/alerts/rules";
import type { PushSubscriptionInput } from "@/lib/alerts/subscription";

/**
 * Data access for alerts. Every function takes the database client, so tests
 * run against an in-memory SQLite (same pattern as src/lib/auth/store.ts).
 */

export const MAX_SUBSCRIPTIONS_PER_USER = 10;
export const MAX_EVENTS_PER_USER = 100;
/** Failed sends (other than 404/410) after which a subscription is dropped. */
export const MAX_PUSH_FAILURES = 5;

// ---------------------------------------------------------------- push subscriptions

export interface StoredSubscription {
  id: string;
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
  createdAt: number;
  lastOkAt: number | null;
  failures: number;
}

export function subscriptionId(endpoint: string): string {
  return sha256Hex(endpoint);
}

/**
 * Registers (or refreshes) a device. The same endpoint registered by another
 * account moves to that account. Keeps the user's most recently registered
 * or working MAX_SUBSCRIPTIONS_PER_USER devices.
 */
export async function saveSubscription(
  client: Client,
  userId: string,
  subscription: PushSubscriptionInput,
  label: string | null,
  now = Date.now(),
): Promise<void> {
  await client.batch(
    [
      {
        sql: `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, label, created_at, last_ok_at, failures)
              VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0)
              ON CONFLICT(id) DO UPDATE SET
                created_at = CASE WHEN push_subscriptions.user_id = excluded.user_id THEN push_subscriptions.created_at ELSE excluded.created_at END,
                last_ok_at = CASE WHEN push_subscriptions.user_id = excluded.user_id THEN push_subscriptions.last_ok_at ELSE NULL END,
                label = CASE WHEN excluded.label IS NOT NULL OR push_subscriptions.user_id != excluded.user_id THEN excluded.label ELSE push_subscriptions.label END,
                user_id = excluded.user_id,
                endpoint = excluded.endpoint,
                p256dh = excluded.p256dh,
                auth = excluded.auth,
                failures = 0`,
        args: [subscriptionId(subscription.endpoint), userId, subscription.endpoint, subscription.p256dh, subscription.auth, label, now],
      },
      {
        sql: `DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (
                SELECT id FROM push_subscriptions WHERE user_id = ?
                ORDER BY MAX(created_at, COALESCE(last_ok_at, 0)) DESC, rowid DESC LIMIT ?
              )`,
        args: [userId, userId, MAX_SUBSCRIPTIONS_PER_USER],
      },
    ],
    "write",
  );
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
  created_at: number;
  last_ok_at: number | null;
  failures: number;
}

export async function listSubscriptions(client: Client, userId: string): Promise<StoredSubscription[]> {
  const result = await client.execute({
    sql: "SELECT id, user_id, endpoint, p256dh, auth, label, created_at, last_ok_at, failures FROM push_subscriptions WHERE user_id = ? ORDER BY created_at, rowid",
    args: [userId],
  });
  return (result.rows as unknown as SubscriptionRow[]).map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    endpoint: String(row.endpoint),
    p256dh: String(row.p256dh),
    auth: String(row.auth),
    label: row.label === null ? null : String(row.label),
    createdAt: Number(row.created_at),
    lastOkAt: row.last_ok_at === null ? null : Number(row.last_ok_at),
    failures: Number(row.failures),
  }));
}

/** Removes one of the caller's own devices (another account's row with the same endpoint is left alone). */
export async function deleteSubscription(client: Client, userId: string, endpoint: string): Promise<boolean> {
  const result = await client.execute({
    sql: "DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?",
    args: [subscriptionId(endpoint), userId],
  });
  return result.rowsAffected > 0;
}

export async function deleteSubscriptionById(client: Client, id: string): Promise<void> {
  await client.execute({ sql: "DELETE FROM push_subscriptions WHERE id = ?", args: [id] });
}

export async function deleteUserSubscriptions(client: Client, userId: string): Promise<number> {
  const result = await client.execute({ sql: "DELETE FROM push_subscriptions WHERE user_id = ?", args: [userId] });
  return result.rowsAffected;
}

/** "Sign out everywhere": removes every device of the user who owns this session token. Run before the sessions are deleted. */
export async function deleteSubscriptionsForSession(client: Client, token: string): Promise<number> {
  const result = await client.execute({
    sql: "DELETE FROM push_subscriptions WHERE user_id = (SELECT user_id FROM sessions WHERE id = ?)",
    args: [sha256Hex(token)],
  });
  return result.rowsAffected;
}

export async function markPushDelivered(client: Client, id: string, now = Date.now()): Promise<void> {
  await client.execute({ sql: "UPDATE push_subscriptions SET last_ok_at = ?, failures = 0 WHERE id = ?", args: [now, id] });
}

/** Counts a failed send; the subscription is dropped at MAX_PUSH_FAILURES. Returns true when it was dropped. */
export async function recordPushFailure(client: Client, id: string): Promise<boolean> {
  const result = await client.execute({
    sql: "UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ? RETURNING failures",
    args: [id],
  });
  const row = result.rows[0] as unknown as { failures: number } | undefined;
  if (row && Number(row.failures) >= MAX_PUSH_FAILURES) {
    await deleteSubscriptionById(client, id);
    return true;
  }
  return false;
}

// ---------------------------------------------------------------- alert events

export interface AlertEvent {
  id: string;
  tokenId: string;
  kind: AlertKind;
  title: string;
  body: string;
  url: string;
  price: number | null;
  threshold: number | null;
  /** ISO time. */
  createdAt: string;
  read: boolean;
}

function eventStatements(userId: string, fired: readonly FiredAlert[], now: number): InStatement[] {
  if (fired.length === 0) return [];
  return [
    ...fired.map((alert) => ({
      sql: `INSERT INTO alert_events (id, user_id, token_id, kind, title, body, url, price, threshold, created_at, read_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      args: [randomUUID(), userId, alert.tokenId, alert.kind, alert.title, alert.body, alert.url, alert.price, alert.threshold, now],
    })),
    {
      sql: `DELETE FROM alert_events WHERE user_id = ? AND id NOT IN (
              SELECT id FROM alert_events WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
            )`,
      args: [userId, userId, MAX_EVENTS_PER_USER],
    },
  ];
}

export async function listAlertEvents(client: Client, userId: string, limit: number): Promise<AlertEvent[]> {
  const result = await client.execute({
    sql: `SELECT id, token_id, kind, title, body, url, price, threshold, created_at, read_at FROM alert_events
          WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    args: [userId, Math.max(1, Math.min(MAX_EVENTS_PER_USER, Math.floor(limit)))],
  });
  type Row = {
    id: string;
    token_id: string;
    kind: string;
    title: string;
    body: string;
    url: string;
    price: number | null;
    threshold: number | null;
    created_at: number;
    read_at: number | null;
  };
  return (result.rows as unknown as Row[]).map((row) => ({
    id: String(row.id),
    tokenId: String(row.token_id),
    kind: row.kind as AlertKind,
    title: String(row.title),
    body: String(row.body),
    url: String(row.url),
    price: row.price === null ? null : Number(row.price),
    threshold: row.threshold === null ? null : Number(row.threshold),
    createdAt: new Date(Number(row.created_at)).toISOString(),
    read: row.read_at !== null,
  }));
}

export async function countUnread(client: Client, userId: string): Promise<number> {
  const result = await client.execute({
    sql: "SELECT COUNT(*) AS unread FROM alert_events WHERE user_id = ? AND read_at IS NULL",
    args: [userId],
  });
  return Number((result.rows[0] as unknown as { unread: number } | undefined)?.unread ?? 0);
}

/** Marks the caller's events read (the given ids, or all); returns the remaining unread count. */
export async function markAlertsRead(client: Client, userId: string, which: readonly string[] | "all", now = Date.now()): Promise<number> {
  if (which === "all") {
    await client.execute({ sql: "UPDATE alert_events SET read_at = ? WHERE user_id = ? AND read_at IS NULL", args: [now, userId] });
  } else if (which.length > 0) {
    await client.execute({
      sql: `UPDATE alert_events SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND id IN (${which.map(() => "?").join(", ")})`,
      args: [now, userId, ...which],
    });
  }
  return countUnread(client, userId);
}

// ---------------------------------------------------------------- alert state

export async function loadAlertState(client: Client, userId: string): Promise<Map<string, AlertState>> {
  const result = await client.execute({
    sql: "SELECT token_id, kind, armed, last_fired_at, threshold FROM alert_state WHERE user_id = ?",
    args: [userId],
  });
  const out = new Map<string, AlertState>();
  type Row = { token_id: string; kind: string; armed: number; last_fired_at: number | null; threshold: number | null };
  for (const row of result.rows as unknown as Row[]) {
    if (!(ALERT_KINDS as readonly string[]).includes(String(row.kind))) continue;
    out.set(stateKey(String(row.token_id), row.kind as AlertKind), {
      armed: Number(row.armed) === 1,
      lastFiredAt: row.last_fired_at === null ? null : Number(row.last_fired_at),
      threshold: row.threshold === null ? null : Number(row.threshold),
    });
  }
  return out;
}

function stateStatements(userId: string, changes: readonly StateChange[]): InStatement[] {
  return changes.map((change) =>
    change.state === null
      ? { sql: "DELETE FROM alert_state WHERE user_id = ? AND token_id = ? AND kind = ?", args: [userId, change.tokenId, change.kind] }
      : {
          sql: `INSERT INTO alert_state (user_id, token_id, kind, armed, last_fired_at, threshold) VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id, token_id, kind) DO UPDATE SET
                  armed = excluded.armed, last_fired_at = excluded.last_fired_at, threshold = excluded.threshold`,
          args: [userId, change.tokenId, change.kind, change.state.armed ? 1 : 0, change.state.lastFiredAt, change.state.threshold],
        },
  );
}

/**
 * Writes one user's evaluation in a single transaction: state changes, new
 * events (pruned to MAX_EVENTS_PER_USER) and removal of state for tokens no
 * longer on the watchlist. Either all of it lands or none (so a crash can
 * never record an event without disarming its rule, or the reverse).
 */
export async function saveEvaluation(
  client: Client,
  userId: string,
  result: { fired: readonly FiredAlert[]; changes: readonly StateChange[] },
  staleTokenIds: readonly string[],
  now = Date.now(),
): Promise<void> {
  const statements: InStatement[] = [
    ...stateStatements(userId, result.changes),
    ...eventStatements(userId, result.fired, now),
    ...staleTokenIds.map((tokenId) => ({ sql: "DELETE FROM alert_state WHERE user_id = ? AND token_id = ?", args: [userId, tokenId] })),
  ];
  if (statements.length > 0) await client.batch(statements, "write");
}

// ---------------------------------------------------------------- who has alerts

export interface AlertUserData {
  userId: string;
  watchlist: unknown;
  preferences: unknown;
}

/** Every account with a synced watchlist, with its preferences (corrupt JSON reads as missing). */
export async function loadAlertUsers(client: Client): Promise<AlertUserData[]> {
  const result = await client.execute(
    `SELECT w.user_id AS user_id, w.json AS watchlist, p.json AS preferences
     FROM user_data w LEFT JOIN user_data p ON p.user_id = w.user_id AND p.kind = 'preferences'
     WHERE w.kind = 'watchlist' ORDER BY w.user_id`,
  );
  const parse = (value: unknown): unknown => {
    if (typeof value !== "string") return null;
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  };
  return (result.rows as unknown as Array<{ user_id: string; watchlist: string; preferences: string | null }>).map((row) => ({
    userId: String(row.user_id),
    watchlist: parse(row.watchlist),
    preferences: parse(row.preferences),
  }));
}

// ---------------------------------------------------------------- app secrets and the run lease

export async function getAppSecret(client: Client, name: string): Promise<string | null> {
  const result = await client.execute({ sql: "SELECT value FROM app_secrets WHERE name = ?", args: [name] });
  const row = result.rows[0] as unknown as { value: string } | undefined;
  return row ? String(row.value) : null;
}

/** Stores the value unless one exists already; returns whichever value is stored (first writer wins). */
export async function putAppSecretOnce(client: Client, name: string, value: string): Promise<string> {
  await client.execute({ sql: "INSERT INTO app_secrets (name, value) VALUES (?, ?) ON CONFLICT(name) DO NOTHING", args: [name, value] });
  return (await getAppSecret(client, name)) ?? value;
}

const LEASE_NAME = "alerts_run_lease";

/**
 * Takes the alert-run lease (one run at a time across processes sharing the
 * database) when it is free at `now`; holds it until `now + holdMs`.
 */
export async function acquireRunLease(client: Client, now: number, holdMs: number): Promise<boolean> {
  const result = await client.execute({
    sql: `INSERT INTO app_secrets (name, value) VALUES (?, ?)
          ON CONFLICT(name) DO UPDATE SET value = excluded.value WHERE CAST(app_secrets.value AS INTEGER) <= ?`,
    args: [LEASE_NAME, String(now + holdMs), now],
  });
  return result.rowsAffected === 1;
}

/** Frees the lease, keeping the next run at least `spacingMs` after this one started. */
export async function releaseRunLease(client: Client, startedAt: number, spacingMs: number): Promise<void> {
  await client.execute({ sql: "UPDATE app_secrets SET value = ? WHERE name = ?", args: [String(startedAt + spacingMs), LEASE_NAME] });
}
