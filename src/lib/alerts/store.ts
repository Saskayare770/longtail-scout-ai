import { randomUUID } from "node:crypto";
import type { Client, InStatement } from "@libsql/client";
import { sha256Hex } from "@/lib/auth/crypto";
import { alertDirection, ALERT_KINDS, stateKey, type AlertDirection, type AlertKind, type AlertState, type FiredAlert, type StateChange } from "@/lib/alerts/rules";
import type { AlertEventKind } from "@/lib/alerts/schema";
import type { PushSubscriptionInput } from "@/lib/alerts/subscription";

/**
 * Data access for alerts. Every function takes the database client, so tests
 * run against an in-memory SQLite (same pattern as src/lib/auth/store.ts).
 */

export const MAX_SUBSCRIPTIONS_PER_USER = 10;
export const MAX_EVENTS_PER_USER = 100;
/** Permanent push-service refusals (4xx other than 404/410/429) after which a subscription is dropped. */
export const MAX_PUSH_FAILURES = 5;

// ---------------------------------------------------------------- push subscriptions

export interface StoredSubscription {
  id: string;
  userId: string;
  /** sessions.id (SHA-256 of the session token) of the sign-in that registered the device. */
  sessionId: string | null;
  /** VAPID public key the device subscribed with. */
  vapidKey: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  label: string | null;
  createdAt: number;
  lastOkAt: number | null;
  failures: number;
}

/** Who a device is registered for: the account, the session that registered it and the server key it subscribed with. */
export interface SubscriptionOwner {
  userId: string;
  /** sessions.id of the caller's current session (SHA-256 of the cookie token). */
  sessionId: string;
  /** The VAPID public key in use when the browser registered. */
  vapidKey: string;
}

export function subscriptionId(endpoint: string): string {
  return sha256Hex(endpoint);
}

/**
 * Registers (or refreshes) a device for the caller's current session. The
 * same endpoint registered by another account (or session) moves there.
 * Re-registering keeps the failure count unless the account, the browser's
 * keys or the server key changed. Nothing is stored when the session is no
 * longer valid (signed out meanwhile): returns false then. Keeps the user's
 * most recently registered or working MAX_SUBSCRIPTIONS_PER_USER devices.
 */
export async function saveSubscription(
  client: Client,
  owner: SubscriptionOwner,
  subscription: PushSubscriptionInput,
  label: string | null,
  now = Date.now(),
): Promise<boolean> {
  const { userId, sessionId, vapidKey } = owner;
  const [saved] = await client.batch(
    [
      {
        sql: `INSERT INTO push_subscriptions (id, user_id, session_id, vapid_key, endpoint, p256dh, auth, label, created_at, last_ok_at, failures)
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 0
              WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND expires_at > ?)
              ON CONFLICT(id) DO UPDATE SET
                created_at = CASE WHEN push_subscriptions.user_id = excluded.user_id THEN push_subscriptions.created_at ELSE excluded.created_at END,
                last_ok_at = CASE WHEN push_subscriptions.user_id = excluded.user_id THEN push_subscriptions.last_ok_at ELSE NULL END,
                label = CASE WHEN excluded.label IS NOT NULL OR push_subscriptions.user_id != excluded.user_id THEN excluded.label ELSE push_subscriptions.label END,
                failures = CASE
                  WHEN push_subscriptions.user_id = excluded.user_id
                    AND push_subscriptions.p256dh = excluded.p256dh
                    AND push_subscriptions.auth = excluded.auth
                    AND push_subscriptions.vapid_key IS excluded.vapid_key
                  THEN push_subscriptions.failures ELSE 0 END,
                user_id = excluded.user_id,
                session_id = excluded.session_id,
                vapid_key = excluded.vapid_key,
                endpoint = excluded.endpoint,
                p256dh = excluded.p256dh,
                auth = excluded.auth`,
        args: [
          subscriptionId(subscription.endpoint),
          userId,
          sessionId,
          vapidKey,
          subscription.endpoint,
          subscription.p256dh,
          subscription.auth,
          label,
          now,
          sessionId,
          userId,
          now,
        ],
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
  return saved.rowsAffected > 0;
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  session_id: string | null;
  vapid_key: string | null;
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
    sql: `SELECT id, user_id, session_id, vapid_key, endpoint, p256dh, auth, label, created_at, last_ok_at, failures
          FROM push_subscriptions WHERE user_id = ? ORDER BY created_at, rowid`,
    args: [userId],
  });
  return (result.rows as unknown as SubscriptionRow[]).map((row) => ({
    id: String(row.id),
    userId: String(row.user_id),
    sessionId: row.session_id === null ? null : String(row.session_id),
    vapidKey: row.vapid_key === null ? null : String(row.vapid_key),
    endpoint: String(row.endpoint),
    p256dh: String(row.p256dh),
    auth: String(row.auth),
    label: row.label === null ? null : String(row.label),
    createdAt: Number(row.created_at),
    lastOkAt: row.last_ok_at === null ? null : Number(row.last_ok_at),
    failures: Number(row.failures),
  }));
}

/**
 * Deletes the user's devices that must never be sent to: not bound to a
 * session, bound to a session that ended or expired, or subscribed with
 * another server key than `vapidKey` (the push service would refuse them).
 * Returns how many were removed.
 */
export async function pruneUndeliverable(client: Client, userId: string, vapidKey: string, now = Date.now()): Promise<number> {
  const result = await client.execute({
    sql: `DELETE FROM push_subscriptions WHERE user_id = ? AND (
            session_id IS NULL OR vapid_key IS NULL OR vapid_key != ?
            OR NOT EXISTS (
              SELECT 1 FROM sessions s
              WHERE s.id = push_subscriptions.session_id AND s.user_id = push_subscriptions.user_id AND s.expires_at > ?
            )
          )`,
    args: [userId, vapidKey, now],
  });
  return result.rowsAffected;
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

// Ending sessions removes their devices in the same transaction: see deleteSession, deleteOtherSessions,
// deleteAllSessions, userForSession (expired) and deleteUser in src/lib/auth/store.ts.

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
  kind: AlertEventKind;
  title: string;
  body: string;
  url: string;
  price: number | null;
  threshold: number | null;
  /** "up" (price_above, upward move, whale buy) or "down" (price_below, downward move, whale sell). */
  direction: AlertDirection;
  /** ISO time. */
  createdAt: string;
  read: boolean;
}

/** Stored direction, or (rows written before the column existed, all price alerts) derived from the kind and, for moves, the title's sign. */
function directionOf(kind: AlertEventKind, stored: unknown, title: string): AlertDirection {
  if (stored === "up" || stored === "down") return stored;
  if (kind === "price_above" || kind === "price_below") return alertDirection(kind, null);
  return /moved\s*[-−]/.test(title) ? "down" : "up";
}

/** What an alert event row is written from: a price alert (FiredAlert) or a whale alert. */
export type EventInput = Pick<FiredAlert, "tokenId" | "title" | "body" | "url" | "direction"> & { kind: AlertEventKind; price: number | null; threshold: number | null };

/** Inserts the account's new events and prunes its list to MAX_EVENTS_PER_USER (one write batch with whatever else the caller adds). */
export function alertEventStatements(userId: string, fired: readonly EventInput[], now: number): InStatement[] {
  return eventStatements(userId, fired, now);
}

function eventStatements(userId: string, fired: readonly EventInput[], now: number): InStatement[] {
  if (fired.length === 0) return [];
  return [
    ...fired.map((alert) => ({
      sql: `INSERT INTO alert_events (id, user_id, token_id, kind, title, body, url, price, threshold, direction, created_at, read_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      args: [randomUUID(), userId, alert.tokenId, alert.kind, alert.title, alert.body, alert.url, alert.price, alert.threshold, alert.direction, now],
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
    sql: `SELECT id, token_id, kind, title, body, url, price, threshold, direction, created_at, read_at FROM alert_events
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
    direction: string | null;
    created_at: number;
    read_at: number | null;
  };
  return (result.rows as unknown as Row[]).map((row) => {
    const kind = row.kind as AlertEventKind;
    const title = String(row.title);
    return {
      id: String(row.id),
      tokenId: String(row.token_id),
      kind,
      title,
      body: String(row.body),
      url: String(row.url),
      price: row.price === null ? null : Number(row.price),
      threshold: row.threshold === null ? null : Number(row.threshold),
      direction: directionOf(kind, row.direction, title),
      createdAt: new Date(Number(row.created_at)).toISOString(),
      read: row.read_at !== null,
    };
  });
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

/** Every account's saved arming state in one query: userId → (stateKey → state). Unknown kinds are skipped. */
export async function loadAllAlertState(client: Client): Promise<Map<string, Map<string, AlertState>>> {
  const result = await client.execute("SELECT user_id, token_id, kind, armed, last_fired_at, threshold FROM alert_state");
  const out = new Map<string, Map<string, AlertState>>();
  type Row = { user_id: string; token_id: string; kind: string; armed: number; last_fired_at: number | null; threshold: number | null };
  for (const row of result.rows as unknown as Row[]) {
    const userId = String(row.user_id);
    let state = out.get(userId);
    if (!state) {
      state = new Map();
      out.set(userId, state);
    }
    if (!(ALERT_KINDS as readonly string[]).includes(String(row.kind))) continue;
    state.set(stateKey(String(row.token_id), row.kind as AlertKind), {
      armed: Number(row.armed) === 1,
      lastFiredAt: row.last_fired_at === null ? null : Number(row.last_fired_at),
      threshold: row.threshold === null ? null : Number(row.threshold),
    });
  }
  return out;
}

const DELETE_CHUNK = 200;

/** Forgets all arming state of these accounts (alerts off, or nothing left to check), so the next alert starts armed. */
export async function deleteAlertStateForUsers(client: Client, userIds: readonly string[]): Promise<void> {
  const statements: InStatement[] = [];
  for (let index = 0; index < userIds.length; index += DELETE_CHUNK) {
    const chunk = userIds.slice(index, index + DELETE_CHUNK);
    statements.push({ sql: `DELETE FROM alert_state WHERE user_id IN (${chunk.map(() => "?").join(", ")})`, args: [...chunk] });
  }
  if (statements.length > 0) await client.batch(statements, "write");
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

/**
 * Every existing account with a synced watchlist, with its preferences
 * (corrupt JSON reads as missing). Joined with `users`, so data left behind
 * by a deleted account (a save that raced the deletion) never gets alerts.
 */
export async function loadAlertUsers(client: Client): Promise<AlertUserData[]> {
  const result = await client.execute(
    `SELECT w.user_id AS user_id, w.json AS watchlist, p.json AS preferences
     FROM user_data w
     JOIN users u ON u.id = w.user_id
     LEFT JOIN user_data p ON p.user_id = w.user_id AND p.kind = 'preferences'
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

/** Stores (or replaces) a small server-side value. */
export async function putAppSecret(client: Client, name: string, value: string): Promise<void> {
  await client.execute({
    sql: "INSERT INTO app_secrets (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
    args: [name, value],
  });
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

/**
 * Frees the lease, keeping the next run (in any process) from starting before
 * `startedAt + spacingMs` — the worker passes the interval minus a small slack.
 */
export async function releaseRunLease(client: Client, startedAt: number, spacingMs: number): Promise<void> {
  await client.execute({ sql: "UPDATE app_secrets SET value = ? WHERE name = ?", args: [String(startedAt + spacingMs), LEASE_NAME] });
}
