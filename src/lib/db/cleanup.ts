import type { Client } from "@libsql/client";
import { AUTH_EVENT_KINDS, AUTH_EVENT_RETENTION_MS } from "@/lib/auth/counters";
import { staleFactsCleanup } from "@/lib/data/facts/store";
import { staleBudgetCleanup } from "@/lib/data/whales/budget";
import { staleWhaleCleanup } from "@/lib/data/whales/store";
import { staleWalletCleanup } from "@/lib/data/whales/wallets";
import { db } from "@/lib/db/client";
import { dayKey, ERROR_RETENTION_MS, VIEW_RETENTION_DAYS } from "@/lib/telemetry/store";

/**
 * Retention that keeps the privacy promises true without full scans on the
 * request path. Run by the scheduled alert run (GET /api/cron/alerts, and the
 * in-process timer of a long-running server):
 *
 * - sign-in codes past their 10 minutes, wallet nonces past their 5;
 * - sessions past their (sliding) 30-day expiry, with the alert devices
 *   registered through them, and devices never bound to a session;
 * - sign-in limit events older than a day (src/lib/auth/counters.ts);
 * - telemetry: errors not seen for 30 days, view counts older than 180 days;
 * - token facts of coins that left the tracked list 30 days ago;
 * - whale trades older than 7 days, whale tokens not picked for 7 days once
 *   none of their trades is left, and whale credit counts older than 7 days;
 *   top-trader and top-holder lists not read for 7 days, wallet ages read
 *   over 30 days ago and wallet lookups over a day old;
 * - whale alert state (when an accumulation alert last fired) older than 7 days.
 *
 * Every delete is bounded (CLEANUP_LIMIT rows per table per run, picked
 * through an index) and all of them go in one write batch: one round trip,
 * and no row is written when there is nothing to delete.
 */

export const CLEANUP_LIMIT = 500;
const CLEANUP_DEADLINE_MS = 5_000;
const DAY_MS = 86_400_000;

export interface CleanupCounts {
  codes: number;
  sessions: number;
  devices: number;
  nonces: number;
  authEvents: number;
  errors: number;
  views: number;
  tokenFacts: number;
  whaleTrades: number;
  whaleTokens: number;
  whaleBudget: number;
  whaleWallets: number;
  whaleAlertState: number;
}

export async function runCleanup(client: Client, now = Date.now(), limit = CLEANUP_LIMIT): Promise<CleanupCounts> {
  const kinds = AUTH_EVENT_KINDS.map(() => "?").join(", ");
  const [codes, sessionDevices, sessions, unboundDevices, nonces, authEvents, errors, views, tokenFacts, whaleTrades, whaleTokens, whaleBudget, whaleAlertState, ...whaleWallets] = await client.batch(
    [
      {
        sql: "DELETE FROM email_codes WHERE email IN (SELECT email FROM email_codes WHERE expires_at <= ? ORDER BY expires_at LIMIT ?)",
        args: [now, limit],
      },
      // The same (ordered) set of expired sessions in both statements: devices first, then their sessions.
      {
        sql: `DELETE FROM push_subscriptions WHERE session_id IN (
                SELECT id FROM sessions WHERE expires_at <= ? ORDER BY expires_at, id LIMIT ?
              )`,
        args: [now, limit],
      },
      {
        sql: "DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE expires_at <= ? ORDER BY expires_at, id LIMIT ?)",
        args: [now, limit],
      },
      // Registered before devices were bound to a session: they can never be tied to a sign-in.
      {
        sql: "DELETE FROM push_subscriptions WHERE id IN (SELECT id FROM push_subscriptions WHERE session_id IS NULL LIMIT ?)",
        args: [limit],
      },
      {
        sql: "DELETE FROM wallet_nonces WHERE nonce IN (SELECT nonce FROM wallet_nonces WHERE expires_at <= ? ORDER BY expires_at LIMIT ?)",
        args: [now, limit],
      },
      {
        sql: `DELETE FROM auth_events WHERE id IN (
                SELECT id FROM auth_events WHERE kind IN (${kinds}) AND at <= ? LIMIT ?
              )`,
        args: [...AUTH_EVENT_KINDS, now - AUTH_EVENT_RETENTION_MS, limit],
      },
      {
        sql: `DELETE FROM telemetry_errors WHERE fingerprint IN (
                SELECT fingerprint FROM telemetry_errors WHERE last_seen < ? ORDER BY last_seen LIMIT ?
              )`,
        args: [now - ERROR_RETENTION_MS, limit],
      },
      {
        sql: "DELETE FROM telemetry_views WHERE rowid IN (SELECT rowid FROM telemetry_views WHERE day < ? ORDER BY day LIMIT ?)",
        args: [dayKey(now - VIEW_RETENTION_DAYS * DAY_MS), limit],
      },
      staleFactsCleanup(now, limit),
      // Trades first, so a token whose last trades go now can go in a later run.
      ...staleWhaleCleanup(now, limit),
      staleBudgetCleanup(now, limit),
      {
        sql: "DELETE FROM whale_alert_state WHERE rowid IN (SELECT rowid FROM whale_alert_state WHERE last_fired_at < ? ORDER BY last_fired_at LIMIT ?)",
        args: [now - 7 * DAY_MS, limit],
      },
      ...staleWalletCleanup(now, limit),
    ],
    "write",
  );
  return {
    codes: codes.rowsAffected,
    sessions: sessions.rowsAffected,
    devices: sessionDevices.rowsAffected + unboundDevices.rowsAffected,
    nonces: nonces.rowsAffected,
    authEvents: authEvents.rowsAffected,
    errors: errors.rowsAffected,
    views: views.rowsAffected,
    tokenFacts: tokenFacts.rowsAffected,
    whaleTrades: whaleTrades.rowsAffected,
    whaleTokens: whaleTokens.rowsAffected,
    whaleBudget: whaleBudget.rowsAffected,
    whaleWallets: whaleWallets.reduce((sum, result) => sum + result.rowsAffected, 0),
    whaleAlertState: whaleAlertState.rowsAffected,
  };
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`cleanup took longer than ${ms} ms`)), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  promise.catch(() => undefined);
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/** runCleanup on the app database, within CLEANUP_DEADLINE_MS. Never throws; null when it could not run. */
export async function runScheduledCleanup(now = Date.now(), client?: Client): Promise<CleanupCounts | null> {
  try {
    const counts = await withDeadline(
      (async () => runCleanup(client ?? (await db()), now))(),
      CLEANUP_DEADLINE_MS,
    );
    const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
    if (total > 0) console.info("[cleanup] removed expired rows:", JSON.stringify(counts));
    return counts;
  } catch (error) {
    console.warn("[cleanup] skipped:", error instanceof Error ? error.message : String(error));
    return null;
  }
}
