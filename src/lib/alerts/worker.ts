import "server-only";
import type { Client } from "@libsql/client";
import { newPushRun, pushManyToUser, type PushPayload, type PushRun, type PushSender } from "@/lib/alerts/push";
import { fetchDexQuotes, fetchQuotes, MAX_DEX_MINTS_PER_RUN, planQuotes, type QuoteFetch } from "@/lib/alerts/prices";
import { createDexScreenerClient, type DexScreenerClient } from "@/lib/data/dexscreener/client";
import {
  alertSettingsFrom,
  alertTargetsFrom,
  evaluateAlerts,
  isSolanaMint,
  needsQuote,
  type AlertSettings,
  type AlertState,
  type AlertTarget,
  type FiredAlert,
  type Quote,
} from "@/lib/alerts/rules";
import {
  acquireRunLease,
  deleteAlertStateForUsers,
  getAppSecret,
  loadAlertUsers,
  loadAllAlertState,
  putAppSecret,
  releaseRunLease,
  saveEvaluation,
} from "@/lib/alerts/store";
import { CoinGeckoError, createCoinGeckoClient, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { runScheduledFactsRefresh } from "@/lib/data/facts/scheduled";
import { runScheduledWhaleRefresh } from "@/lib/data/whales/scheduled";
import { coinGeckoPausedFor, guardClient } from "@/lib/data/coingecko/guard";
import { knownLiveIds, warmKnownLiveIds } from "@/lib/data/coingecko/provider";
import { runScheduledCleanup } from "@/lib/db/cleanup";
import { db } from "@/lib/db/client";

/**
 * The alert check: reads every synced watchlist with alerts enabled, prices
 * the watched tokens from live data, applies the rules (rules.ts), stores the
 * in-app events and sends Web Push notifications.
 *
 * - Runs only on live data (COINGECKO_API_KEY set), through the shared
 *   CoinGecko circuit breaker. Simulated data never produces alerts.
 * - Ids the live data already tracks (knownLiveIds: tracked universe, New
 *   feed or daily mint map) are priced from CoinGecko. Watched Solana mints it
 *   does not track (a new pool, a trending or New-feed token that has left the
 *   feed, a cold instance) are priced from DexScreener's free pair endpoint
 *   (at most MAX_DEX_MINTS_PER_RUN, no CoinGecko credits). Anything else —
 *   unknown coin ids, ids of the simulated dataset — is skipped and counted as
 *   `unconfirmed`. Each
 *   account contributes at most MAX_IDS_PER_USER ids, picked round-robin
 *   across accounts (each account's ids in its own order, starting from the
 *   rotating account) before the per-run caps apply — so accounts with long
 *   lists, fake ones included, cannot crowd out anybody's first tokens.
 * - A long-running server (`next start` / `next dev`) runs it on a timer
 *   started from src/instrumentation.ts (startAlertWorker). Serverless hosts
 *   (Vercel, AWS Lambda, Netlify) call GET /api/cron/alerts instead.
 * - Each run has a time budget (CRON_BUDGET_MS under cron, IN_PROCESS_BUDGET_MS
 *   in-process): price calls (no retries, each timeout bounded by the time
 *   left) end before ACCOUNT_START_CUTOFF_MS + EVALUATION_RESERVE_MS remain,
 *   no account starts in the last ACCOUNT_START_CUTOFF_MS, and the lease is
 *   always released. Accounts are visited from a rotating start, so the same
 *   accounts are not always the ones cut off.
 * - Runs never overlap: one in-flight run per process, plus a lease in the
 *   database (held for the budget + LEASE_MARGIN_MS, so a killed run frees it
 *   soon) so processes sharing it take turns; after a run the lease stays
 *   taken until `startedAt + interval − LEASE_SLACK_MS`.
 * - A failed price batch costs only its own tokens; credential and rate-limit
 *   errors skip the run and pause further runs.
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
  /** Watched ids skipped because the live data does not (yet) track them. */
  unconfirmed: number;
  /** Tracked ids left out by the per-account or per-run caps. */
  capped: number;
  /** Price calls that failed without stopping the run (their tokens had no quote). */
  failedBatches: number;
  /** Accounts not evaluated because the run's time budget ran out (they go first next run). */
  deferred: number;
  /** Why the run did nothing, or null when it ran. */
  skipped: AlertRunSkip | null;
}

export interface AlertRunDeps {
  client?: Client;
  /** null = not live. Defaults to the guarded client from the environment. */
  coingecko?: CoinGeckoClient | null;
  /** Known live ids (default: knownLiveIds() from the provider); null = nothing confirmed yet. */
  knownIds?: ((id: string) => boolean) | null;
  /** Prices watched mints the live data does not track (default: a DexScreener client; null = skip them). */
  dexscreener?: DexScreenerClient | null;
  send?: PushSender;
  env?: Record<string, string | undefined>;
  /** Wall-clock budget for this run (default IN_PROCESS_BUDGET_MS). */
  budgetMs?: number;
  /** Real clock for the time budget (tests); `now` stays the logical run time. */
  clock?: () => number;
}

const FIRST_RUN_DELAY_MS = 30_000;
const DEFAULT_INTERVAL_MINUTES = 5;
/**
 * Budget for a run started by GET /api/cron/alerts. Its maxDuration is 60 s:
 * the rest covers opening the database, the last account's writes and
 * pushes, and the cleanup.
 */
export const CRON_BUDGET_MS = 30_000;
/** Budget for a run of the in-process timer. */
export const IN_PROCESS_BUDGET_MS = 3 * 60_000;
/** No account is started this close to the deadline (its writes and pushes, ≤ 10 s each, still fit). */
export const ACCOUNT_START_CUTOFF_MS = 12_000;
/** Time kept between the end of the price calls and the account cutoff, for evaluating accounts. */
const EVALUATION_RESERVE_MS = 6_000;
/** The lease is held for the run's budget plus this (75 s for a cron run): a run killed at maxDuration frees it soon after. */
const LEASE_MARGIN_MS = 45_000;
/** Another process may start this long before a full interval has passed (cron jitter). */
export const LEASE_SLACK_MS = 30_000;
const MIN_LEASE_SPACING_MS = 30_000;
/** Most ids one account can have priced per run. */
export const MAX_IDS_PER_USER = 100;
/** At most this many separate notifications per user per run; more are summed up in one. */
const MAX_PUSHES_PER_USER = 3;
const CURSOR_NAME = "alerts_run_cursor";
const PAUSE_MS: Partial<Record<CoinGeckoError["kind"], number>> = {
  unauthorized: 5 * 60_000,
  forbidden: 5 * 60_000,
  rate_limited: 60_000,
};
/** Hosts where a process-level timer cannot run (functions are frozen between requests). */
const SERVERLESS_MARKERS = ["VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "NETLIFY"] as const;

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

/** How long after a run started no other run may start: the interval minus a little slack. */
export function leaseSpacingMs(env: Record<string, string | undefined> = process.env): number {
  return Math.max(MIN_LEASE_SPACING_MS, alertIntervalMs(env) - LEASE_SLACK_MS);
}

/** False on serverless hosts (use the cron route there) and when ALERTS_WORKER=off. */
export function inProcessWorkerAllowed(env: Record<string, string | undefined> = process.env): boolean {
  if (env.ALERTS_WORKER?.trim().toLowerCase() === "off") return false;
  return !SERVERLESS_MARKERS.some((name) => Boolean(env[name]?.trim()));
}

const EMPTY: Omit<AlertRunSummary, "skipped"> = { users: 0, tokens: 0, fired: 0, pushed: 0, unconfirmed: 0, capped: 0, failedBatches: 0, deferred: 0 };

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

export interface TokenSelection {
  /** Ids to price, in round-robin order across accounts (the per-run caps keep a prefix of it). */
  ranked: string[];
  /** Distinct ids that could not be confirmed as tracked live ids. */
  unconfirmed: number;
  /** Distinct confirmed ids (before any cap). */
  confirmed: number;
}

/**
 * Keeps only ids the live data tracks, at most `perUser` per account (in
 * watchlist order), then interleaves the accounts round-robin: each turn,
 * every account adds its next id not taken yet (one another account already
 * added is skipped, not counted as its turn). The per-run caps (planQuotes) then keep a prefix,
 * so each account gets its first ids priced however many accounts — real or
 * fake — watch long lists. Pass the accounts in the run's rotated order so
 * the first turn moves between runs.
 */
export function selectTokens(
  plans: ReadonlyArray<{ active: readonly AlertTarget[] }>,
  known: ((id: string) => boolean) | null,
  perUser = MAX_IDS_PER_USER,
): TokenSelection {
  const unconfirmed = new Set<string>();
  const confirmed = new Set<string>();
  const queues: string[][] = [];
  for (const plan of plans) {
    const own: string[] = [];
    const seen = new Set<string>();
    for (const { tokenId } of plan.active) {
      if (!known || !known(tokenId)) {
        unconfirmed.add(tokenId);
        continue;
      }
      confirmed.add(tokenId);
      if (own.length >= perUser || seen.has(tokenId)) continue;
      seen.add(tokenId);
      own.push(tokenId);
    }
    if (own.length > 0) queues.push(own);
  }
  const ranked: string[] = [];
  const taken = new Set<string>();
  const cursors = queues.map(() => 0);
  for (let more = queues.length > 0; more; ) {
    more = false;
    queues.forEach((queue, index) => {
      let position = cursors[index];
      while (position < queue.length && taken.has(queue[position])) position += 1;
      if (position < queue.length) {
        taken.add(queue[position]);
        ranked.push(queue[position]);
        position += 1;
      }
      cursors[index] = position;
      if (position < queue.length) more = true;
    });
  }
  return { ranked, unconfirmed: unconfirmed.size, confirmed: confirmed.size };
}

/** Accounts in a rotated order: starting at the cursor (the first account at or after it), wrapping around. */
function rotate(plans: readonly UserPlan[], cursor: string | null): UserPlan[] {
  if (!cursor || plans.length < 2) return [...plans];
  const sorted = [...plans].sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  const start = sorted.findIndex((plan) => plan.userId >= cursor);
  return start <= 0 ? sorted : [...sorted.slice(start), ...sorted.slice(0, start)];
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
  state: ReadonlyMap<string, AlertState>,
  quotes: ReadonlyMap<string, Quote>,
  now: number,
  deps: AlertRunDeps,
  pushRun: PushRun,
): Promise<{ fired: number; pushed: number }> {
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
  try {
    // Every notification for this account at once (each device's sends in parallel), not one after another.
    pushed = (await pushManyToUser(client, plan.userId, payloadsFor(result.fired), { now, send: deps.send, env: deps.env, run: pushRun })).sent;
  } catch (error) {
    console.warn("[alerts] push delivery failed:", messageOf(error));
  }
  return { fired: result.fired.length, pushed };
}

/**
 * The CoinGecko client for alert runs: no retries (a failed call costs only
 * its batch, and a retry's backoff could outlive the run), behind the shared
 * circuit breaker. Null without COINGECKO_API_KEY.
 */
export function alertCoinGecko(env: Record<string, string | undefined> = process.env): CoinGeckoClient | null {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  if (!apiKey) return null;
  return guardClient(createCoinGeckoClient({ apiKey, maxRetries: 0 }));
}

async function runOnce(now: number, deps: AlertRunDeps): Promise<AlertRunSummary> {
  const clock = deps.clock ?? Date.now;
  const budgetMs = Math.max(1_000, deps.budgetMs ?? IN_PROCESS_BUDGET_MS);
  const deadline = clock() + budgetMs;
  // No account starts after `accountCutoff`; price calls end by `fetchDeadline`.
  const accountCutoff = deadline - Math.min(ACCOUNT_START_CUTOFF_MS, Math.floor(budgetMs / 2));
  const fetchDeadline = accountCutoff - Math.min(EVALUATION_RESERVE_MS, Math.floor(budgetMs / 4));
  const coingecko = deps.coingecko === undefined ? alertCoinGecko(deps.env) : deps.coingecko;
  if (!coingecko) return { ...EMPTY, skipped: "not_live" };
  const shared = workerState();
  if (now < shared.pausedUntil || coinGeckoPausedFor() > 0) return { ...EMPTY, skipped: "paused" };

  let client: Client;
  try {
    client = deps.client ?? (await db());
    if (!(await acquireRunLease(client, now, budgetMs + LEASE_MARGIN_MS))) return { ...EMPTY, skipped: "busy" };
  } catch (error) {
    console.warn("[alerts] database unavailable; alert check skipped:", messageOf(error));
    return { ...EMPTY, skipped: "database_error" };
  }

  let nextCursor: string | null = null;
  try {
    const [rows, allState, cursor] = await Promise.all([
      loadAlertUsers(client),
      loadAllAlertState(client),
      getAppSecret(client, CURSOR_NAME).catch(() => null),
    ]);
    const plans = planUsers(rows);
    // Accounts with alerts off or nothing left to check forget their arming, so switching back on starts armed.
    const activeUsers = new Set(plans.map((plan) => plan.userId));
    const idle = [...allState.keys()].filter((userId) => !activeUsers.has(userId));
    if (idle.length > 0) await deleteAlertStateForUsers(client, idle);
    if (plans.length === 0) return { ...EMPTY, skipped: null };
    // The rotated order decides both who gets the first turn in token selection and who is evaluated first.
    const order = rotate(plans, cursor);

    let known = deps.knownIds === undefined ? knownLiveIds() : deps.knownIds;
    if (known === null && deps.knownIds === undefined) {
      // Nothing loaded in this process yet (no visitors since start, or a cold serverless instance):
      // the daily mint map is enough to confirm tracked coins and mints, at one call a day.
      await warmKnownLiveIds(coingecko, Math.max(0, Math.min(20_000, fetchDeadline - clock())));
      known = knownLiveIds();
    }
    const selection = selectTokens(order, known);
    const plan = planQuotes(selection.ranked);
    // Valid mints the live data does not track, with the same per-account fairness as the tracked ones.
    const untracked = selectTokens(order, (id) => isSolanaMint(id) && !(known?.(id) ?? false)).ranked.slice(0, MAX_DEX_MINTS_PER_RUN);
    const dexscreener = deps.dexscreener === undefined ? createDexScreenerClient({ maxRetries: 0 }) : deps.dexscreener;
    // Started now, alongside the CoinGecko calls; DexScreener failures never stop the run.
    const dexFetch: Promise<QuoteFetch | null> =
      dexscreener && untracked.length > 0
        ? fetchDexQuotes(dexscreener, untracked, now, { deadline: fetchDeadline, clock }).catch((error: unknown) => {
            console.warn("[alerts] DexScreener prices unavailable this run:", messageOf(error));
            return null;
          })
        : Promise.resolve(null);
    const capped = selection.confirmed - plan.coinIds.length - plan.mints.length;
    if (plan.overCap.length > 0) {
      const sample = plan.overCap.slice(0, 10).join(", ");
      console.warn(`[alerts] ${plan.overCap.length} watched token(s) over the per-run cap were not checked: ${sample}${plan.overCap.length > 10 ? ", …" : ""}`);
    }
    let fetched: QuoteFetch;
    try {
      fetched = await fetchQuotes(coingecko, plan, now, { deadline: fetchDeadline, clock });
    } catch (error) {
      await dexFetch;
      const pause = error instanceof CoinGeckoError ? PAUSE_MS[error.kind] : undefined;
      if (pause) shared.pausedUntil = Math.max(shared.pausedUntil, now + pause);
      console.warn("[alerts] price check stopped; no alerts this run:", messageOf(error));
      return { ...EMPTY, users: plans.length, unconfirmed: selection.unconfirmed, capped, skipped: "upstream_error" };
    }
    const dexFetched = await dexFetch;
    if (dexFetched) {
      for (const [id, quote] of dexFetched.quotes) fetched.quotes.set(id, quote);
      fetched.failedBatches += dexFetched.failedBatches;
      fetched.firstError ??= dexFetched.firstError;
    }
    if (fetched.failedBatches > 0) {
      console.warn(`[alerts] ${fetched.failedBatches} price call(s) failed; their tokens were not checked this run:`, messageOf(fetched.firstError));
    }
    // Watched ids neither tracked nor priced from DexScreener (unknown coin ids, mints without a pair, over the cap).
    const unconfirmed = Math.max(0, selection.unconfirmed - (dexFetched?.quotes.size ?? 0));
    if (unconfirmed > 0) {
      console.info(`[alerts] ${unconfirmed} watched token(s) have no live price source yet and were not checked`);
    }

    const summary: AlertRunSummary = {
      ...EMPTY,
      users: plans.length,
      tokens: fetched.quotes.size,
      unconfirmed,
      capped,
      failedBatches: fetched.failedBatches,
      skipped: null,
    };
    const pushRun = newPushRun();
    for (let index = 0; index < order.length; index += 1) {
      if (clock() >= accountCutoff) {
        // Too close to the deadline to start another account: the rest go first next run.
        summary.deferred = order.length - index;
        nextCursor = order[index].userId;
        break;
      }
      const userPlan = order[index];
      try {
        const outcome = await evaluateUser(client, userPlan, allState.get(userPlan.userId) ?? new Map(), fetched.quotes, now, deps, pushRun);
        summary.fired += outcome.fired;
        summary.pushed += outcome.pushed;
      } catch (error) {
        console.warn("[alerts] could not process one account's alerts:", messageOf(error));
      }
    }
    // A complete run moves the start by one account, so nobody is always last.
    if (summary.deferred === 0 && order.length > 1) nextCursor = order[1].userId;
    if (summary.deferred > 0) console.warn(`[alerts] time budget spent; ${summary.deferred} account(s) deferred to the next run`);
    return summary;
  } catch (error) {
    console.warn("[alerts] alert check failed:", messageOf(error));
    return { ...EMPTY, skipped: "database_error" };
  } finally {
    if (nextCursor !== null) {
      try {
        await putAppSecret(client, CURSOR_NAME, nextCursor);
      } catch {
        // Rotation is best effort.
      }
    }
    try {
      await releaseRunLease(client, now, leaseSpacingMs(deps.env ?? process.env));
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
 * Starts the periodic alert check (with the token-facts refresh, then the database cleanup) in a
 * long-running Node server (see src/instrumentation.ts). Once per process;
 * off when ALERTS_WORKER=off or on a serverless host (VERCEL,
 * AWS_LAMBDA_FUNCTION_NAME or NETLIFY set: use the cron route there). First run ~30 s after start, then every
 * ALERT_INTERVAL_MINUTES. The next run is scheduled only after the previous
 * one finished, so runs never overlap.
 */
export function startAlertWorker(): void {
  const shared = workerState();
  if (shared.started) return;
  shared.started = true;
  if (!inProcessWorkerAllowed()) return;
  const interval = alertIntervalMs();

  const schedule = (delay: number) => {
    const timer = setTimeout(tick, delay);
    (timer as { unref?: () => void }).unref?.();
  };
  async function tick(): Promise<void> {
    try {
      // Token facts (listing dates, holder counts for a few coins) and whale trades refresh alongside; neither throws.
      const [summary] = await Promise.all([
        runAlertCheck(Date.now(), { budgetMs: IN_PROCESS_BUDGET_MS }),
        runScheduledFactsRefresh(),
        runScheduledWhaleRefresh(),
      ]);
      if (summary.fired > 0) console.info(`[alerts] ${summary.fired} alert(s) for ${summary.users} account(s); ${summary.pushed} push message(s) delivered`);
      // Expired codes, sessions, nonces and old counters (src/lib/db/cleanup.ts); never throws.
      await runScheduledCleanup();
    } catch (error) {
      console.warn("[alerts] alert check failed:", messageOf(error));
    } finally {
      schedule(interval);
    }
  }
  schedule(FIRST_RUN_DELAY_MS);
}
