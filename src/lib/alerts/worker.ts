import "server-only";
import type { Client } from "@libsql/client";
import { pushToUser, type PushPayload, type PushSender } from "@/lib/alerts/push";
import { callsFor, fetchQuotes, planQuotes } from "@/lib/alerts/prices";
import {
  alertSettingsFrom,
  alertTargetsFrom,
  evaluateAlerts,
  needsQuote,
  type AlertSettings,
  type AlertTarget,
  type FiredAlert,
  type Quote,
} from "@/lib/alerts/rules";
import { acquireRunLease, loadAlertState, loadAlertUsers, releaseRunLease, saveEvaluation } from "@/lib/alerts/store";
import { CoinGeckoError, coinGeckoFromEnv, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { db } from "@/lib/db/client";

/**
 * The alert check: reads every synced watchlist with alerts enabled, prices
 * the watched tokens from live data, applies the rules (rules.ts), stores the
 * in-app events and sends Web Push notifications.
 *
 * - Runs only on live data (COINGECKO_API_KEY set). Simulated data never
 *   produces alerts.
 * - A long-running server (`next start` / `next dev`) runs it on a timer
 *   started from src/instrumentation.ts (startAlertWorker). Serverless hosts
 *   (VERCEL set) call GET /api/cron/alerts instead.
 * - Runs never overlap: one in-flight run per process, plus a lease in the
 *   database so processes sharing it take turns (and never run twice within
 *   RUN_SPACING_MS).
 * - A failed price fetch skips the whole run (no alerts from missing or
 *   partial data). Unauthorized / rate-limited errors pause further runs.
 */

export type AlertRunSkip = "not_live" | "paused" | "busy" | "database_error" | "upstream_error";

export interface AlertRunSummary {
  /** Accounts with alerts enabled and at least one token to check. */
  users: number;
  /** Tokens priced this run. */
  tokens: number;
  /** Alerts created (in-app events). */
  fired: number;
  /** Push messages delivered. */
  pushed: number;
  /** Why the run did nothing, or null when it ran. */
  skipped: AlertRunSkip | null;
}

export interface AlertRunDeps {
  client?: Client;
  /** null = not live. Defaults to coinGeckoFromEnv(). */
  coingecko?: CoinGeckoClient | null;
  send?: PushSender;
  env?: Record<string, string | undefined>;
}

const FIRST_RUN_DELAY_MS = 30_000;
const DEFAULT_INTERVAL_MINUTES = 5;
/** Longest a run may hold the lease (a crashed process frees it after this). */
const LEASE_HOLD_MS = 10 * 60_000;
/** Minimum time between two runs started anywhere. */
export const RUN_SPACING_MS = 60_000;
/** At most this many separate notifications per user per run; more are summed up in one. */
const MAX_PUSHES_PER_USER = 3;
const PAUSE_MS: Partial<Record<CoinGeckoError["kind"], number>> = { unauthorized: 5 * 60_000, rate_limited: 60_000, plan_restricted: 30 * 60_000 };

interface WorkerGlobal {
  started: boolean;
  inFlight: Promise<AlertRunSummary> | null;
  pausedUntil: number;
}

const GLOBAL_KEY = Symbol.for("longtail-scout.alerts.worker");

function workerState(): WorkerGlobal {
  const holder = globalThis as unknown as Record<symbol, WorkerGlobal | undefined>;
  let state = holder[GLOBAL_KEY];
  if (!state) {
    state = { started: false, inFlight: null, pausedUntil: 0 };
    holder[GLOBAL_KEY] = state;
  }
  return state;
}

function messageOf(error: unknown): string {
  if (error instanceof CoinGeckoError) return `${error.kind}: ${error.message}`;
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** ALERT_INTERVAL_MINUTES (default 5, at least 1, at most a day) in milliseconds. */
export function alertIntervalMs(env: Record<string, string | undefined> = process.env): number {
  const raw = env.ALERT_INTERVAL_MINUTES?.trim();
  const minutes = raw ? Number(raw) : DEFAULT_INTERVAL_MINUTES;
  if (!Number.isFinite(minutes)) return DEFAULT_INTERVAL_MINUTES * 60_000;
  return Math.round(Math.min(1_440, Math.max(1, minutes)) * 60_000);
}

const EMPTY: Omit<AlertRunSummary, "skipped"> = { users: 0, tokens: 0, fired: 0, pushed: 0 };

interface UserPlan {
  userId: string;
  settings: AlertSettings;
  /** Every usable watch item (state for anything else is removed). */
  watched: AlertTarget[];
  /** Items with something to check. */
  active: AlertTarget[];
}

function planUsers(rows: Awaited<ReturnType<typeof loadAlertUsers>>): UserPlan[] {
  const plans: UserPlan[] = [];
  for (const row of rows) {
    const settings = alertSettingsFrom(row.preferences);
    if (!settings.enabled) continue;
    const watched = alertTargetsFrom(row.watchlist);
    const active = watched.filter((target) => needsQuote(target, settings));
    if (active.length > 0) plans.push({ userId: row.userId, settings, watched, active });
  }
  return plans;
}

/** Unique token ids, most-watched first (ties by id), so a capped run drops the least-watched tokens. */
function rankTokens(plans: readonly UserPlan[]): string[] {
  const counts = new Map<string, number>();
  for (const plan of plans) for (const target of plan.active) counts.set(target.tokenId, (counts.get(target.tokenId) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([id]) => id);
}

function payloadsFor(fired: readonly FiredAlert[]): PushPayload[] {
  if (fired.length <= MAX_PUSHES_PER_USER) return fired.map(({ title, body, url, tag }) => ({ title, body, url, tag }));
  const titles = fired.map((alert) => alert.title);
  return [
    {
      title: `${fired.length} price alerts`,
      body: `${titles.slice(0, 3).join(" · ")}${titles.length > 3 ? ` and ${titles.length - 3} more` : ""}`,
      url: "/alerts",
      tag: "alerts:summary",
    },
  ];
}

async function evaluateUser(
  client: Client,
  plan: UserPlan,
  quotes: ReadonlyMap<string, Quote>,
  now: number,
  deps: AlertRunDeps,
): Promise<{ fired: number; pushed: number }> {
  const state = await loadAlertState(client, plan.userId);
  const result = evaluateAlerts({ items: plan.active, quotes, settings: plan.settings, state, now });
  // State for tokens that left the watchlist (or became unusable) is dropped.
  const watchedIds = new Set(plan.watched.map((target) => target.tokenId));
  const staleTokenIds = [...new Set([...state.keys()].map((key) => key.slice(0, key.lastIndexOf("|"))))].filter((id) => !watchedIds.has(id));
  // Items that are watched but no longer need a quote (e.g. thresholds cleared and moves off): drop their rows too.
  const activeIds = new Set(plan.active.map((target) => target.tokenId));
  for (const target of plan.watched) {
    if (!activeIds.has(target.tokenId) && [...state.keys()].some((key) => key.startsWith(`${target.tokenId}|`))) staleTokenIds.push(target.tokenId);
  }
  await saveEvaluation(client, plan.userId, result, staleTokenIds, now);
  let pushed = 0;
  for (const payload of payloadsFor(result.fired)) {
    try {
      pushed += (await pushToUser(client, plan.userId, payload, { now, send: deps.send, env: deps.env })).sent;
    } catch (error) {
      console.warn("[alerts] push delivery failed:", messageOf(error));
    }
  }
  return { fired: result.fired.length, pushed };
}

async function runOnce(now: number, deps: AlertRunDeps): Promise<AlertRunSummary> {
  const coingecko = deps.coingecko === undefined ? coinGeckoFromEnv(deps.env ?? process.env) : deps.coingecko;
  if (!coingecko) return { ...EMPTY, skipped: "not_live" };
  const shared = workerState();
  if (now < shared.pausedUntil) return { ...EMPTY, skipped: "paused" };

  let client: Client;
  try {
    client = deps.client ?? (await db());
    if (!(await acquireRunLease(client, now, LEASE_HOLD_MS))) return { ...EMPTY, skipped: "busy" };
  } catch (error) {
    console.warn("[alerts] database unavailable; alert check skipped:", messageOf(error));
    return { ...EMPTY, skipped: "database_error" };
  }

  try {
    const plans = planUsers(await loadAlertUsers(client));
    if (plans.length === 0) return { ...EMPTY, skipped: null };
    const plan = planQuotes(rankTokens(plans));
    if (plan.overCap.length > 0) {
      const sample = plan.overCap.slice(0, 10).join(", ");
      console.warn(`[alerts] ${plan.overCap.length} watched token(s) over the per-run cap were not checked: ${sample}${plan.overCap.length > 10 ? ", …" : ""}`);
    }
    if (callsFor(plan) === 0) return { ...EMPTY, users: plans.length, skipped: null };

    let quotes: Map<string, Quote>;
    try {
      quotes = await fetchQuotes(coingecko, plan, now);
    } catch (error) {
      const pause = error instanceof CoinGeckoError ? PAUSE_MS[error.kind] : undefined;
      if (pause) shared.pausedUntil = Math.max(shared.pausedUntil, now + pause);
      console.warn("[alerts] price check failed; no alerts this run:", messageOf(error));
      return { ...EMPTY, users: plans.length, skipped: "upstream_error" };
    }

    const summary: AlertRunSummary = { users: plans.length, tokens: quotes.size, fired: 0, pushed: 0, skipped: null };
    for (const userPlan of plans) {
      try {
        const outcome = await evaluateUser(client, userPlan, quotes, now, deps);
        summary.fired += outcome.fired;
        summary.pushed += outcome.pushed;
      } catch (error) {
        console.warn("[alerts] could not process one account's alerts:", messageOf(error));
      }
    }
    return summary;
  } catch (error) {
    console.warn("[alerts] alert check failed:", messageOf(error));
    return { ...EMPTY, skipped: "database_error" };
  } finally {
    try {
      await releaseRunLease(client, now, RUN_SPACING_MS);
    } catch {
      // The lease expires on its own.
    }
  }
}

/**
 * Runs one alert check now (or joins the one already running in this
 * process) and returns what it did. Never throws.
 */
export function runAlertCheck(now: number = Date.now(), deps: AlertRunDeps = {}): Promise<AlertRunSummary> {
  const shared = workerState();
  if (shared.inFlight) return shared.inFlight;
  const run = runOnce(now, deps)
    .catch((error: unknown): AlertRunSummary => {
      console.warn("[alerts] alert check failed:", messageOf(error));
      return { ...EMPTY, skipped: "database_error" };
    })
    .finally(() => {
      shared.inFlight = null;
    });
  shared.inFlight = run;
  return run;
}

/**
 * Starts the periodic alert check in a long-running Node server (see
 * src/instrumentation.ts). Once per process; off when ALERTS_WORKER=off or
 * on Vercel (use the cron route there). First run ~30 s after start, then
 * every ALERT_INTERVAL_MINUTES. The next run is scheduled only after the
 * previous one finished, so runs never overlap.
 */
export function startAlertWorker(): void {
  const shared = workerState();
  if (shared.started) return;
  shared.started = true;
  if (process.env.ALERTS_WORKER?.trim().toLowerCase() === "off" || process.env.VERCEL) return;
  const interval = alertIntervalMs();

  const schedule = (delay: number) => {
    const timer = setTimeout(tick, delay);
    (timer as { unref?: () => void }).unref?.();
  };
  async function tick(): Promise<void> {
    try {
      const summary = await runAlertCheck();
      if (summary.fired > 0) console.info(`[alerts] ${summary.fired} alert(s) for ${summary.users} account(s); ${summary.pushed} push message(s) delivered`);
    } catch (error) {
      console.warn("[alerts] alert check failed:", messageOf(error));
    } finally {
      schedule(interval);
    }
  }
  schedule(FIRST_RUN_DELAY_MS);
}
