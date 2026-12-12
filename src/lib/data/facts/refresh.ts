import "server-only";
import type { Client } from "@libsql/client";
import { CoinGeckoError, createCoinGeckoClient, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { isCoinId } from "@/lib/data/coingecko/coins";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { coinGeckoPausedFor, guardClient } from "@/lib/data/coingecko/guard";
import { firstPriceAt, holdersFromInfo } from "@/lib/data/facts/parse";
import {
  acquireFactsLease,
  dueHolders,
  dueListings,
  lastSyncedAt,
  markSynced,
  releaseFactsLease,
  saveHolders,
  saveListing,
  syncTokenFacts,
  type TrackedCoin,
} from "@/lib/data/facts/store";
import { db } from "@/lib/db/client";

/**
 * Fills token facts a few coins at a time, from the scheduled run (the
 * 5-minute cron, or the in-process timer of a long-running server):
 *
 * - twice a day, records which coins are tracked (the live list);
 * - LISTINGS_PER_RUN coins get their listing date: the first day of
 *   /coins/{id}/market_chart?days=max. Asked once per coin (a missing date
 *   again after a week), so about 3,000 calls in total, then new coins only;
 * - HOLDERS_PER_RUN coins with a Solana mint get their holder count from
 *   /onchain/networks/solana/tokens/{mint}/info, each about once a day:
 *   288 runs × 11 covers ~3,100 coins a day.
 *
 * Every call has no retry and stays inside the run's time budget; a refused
 * key or rate limit ends the run (and pauses every CoinGecko caller through
 * the shared guard). One run at a time across instances (database lease).
 * Never throws.
 */

export const FACTS_BUDGET_MS = 20_000;
export const LISTINGS_PER_RUN = 15;
export const HOLDERS_PER_RUN = 11;
export const SYNC_EVERY_MS = 12 * 3_600_000;
export const CONCURRENCY = 4;
const CALL_TIMEOUT_MS = 8_000;
const LEASE_MARGIN_MS = 45_000;
/** Runs start at most this often, whoever calls (the cron, a second caller, the daily backup). */
export const RUN_SPACING_MS = 4.5 * 60_000;
/** Holder counts are cached like the token pages' own info call, so a page visit and the refresh share one call. */
const INFO_REVALIDATE_SECONDS = 3_600;
/** Errors that end the run: the key or the plan is refused, or CoinGecko asked us to slow down. */
const STOPPING: ReadonlySet<string> = new Set(["unauthorized", "forbidden", "plan_restricted", "rate_limited", "not_configured"]);
/** Answers that mean "no such coin / mint here": stored as checked, never retried right away. */
const ANSWERED: ReadonlySet<string> = new Set(["not_found", "bad_request"]);

export type FactsRunSkip = "not_live" | "paused" | "busy" | "database_error";

export interface FactsRunSummary {
  synced: number;
  listed: number;
  holders: number;
  failed: number;
  skipped: FactsRunSkip | null;
}

export interface FactsRunDeps {
  client?: Client;
  coingecko?: CoinGeckoClient | null;
  /** The tracked coins (live list), or null when it is not available. */
  universe?: () => Promise<TrackedCoin[] | null>;
  budgetMs?: number;
  clock?: () => number;
  env?: Record<string, string | undefined>;
}

const EMPTY: FactsRunSummary = { synced: 0, listed: 0, holders: 0, failed: 0, skipped: null };

function factsCoinGecko(env: Record<string, string | undefined>): CoinGeckoClient | null {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  return apiKey ? guardClient(createCoinGeckoClient({ apiKey, maxRetries: 0 })) : null;
}

function messageOf(error: unknown): string {
  return error instanceof CoinGeckoError ? `${error.kind}` : error instanceof Error ? error.name : "unknown";
}

/** The promise's value, or null when it fails or takes longer than `ms` (a cold list build must not eat the whole run). */
function withinMs<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([promise.catch(() => null), late]).finally(() => clearTimeout(timer));
}

type Job = () => Promise<"ok" | "failed" | "stop">;

/** Runs jobs a few at a time; no job starts after `deadline` or once one says stop. */
async function runJobs(jobs: Job[], deadline: number, clock: () => number): Promise<{ done: number; failed: number }> {
  let next = 0;
  let done = 0;
  let failed = 0;
  let stopped = false;
  async function lane(): Promise<void> {
    while (!stopped && next < jobs.length && clock() < deadline) {
      const job = jobs[next];
      next += 1;
      const outcome = await job();
      if (outcome === "ok") done += 1;
      else failed += 1;
      if (outcome === "stop") stopped = true;
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, jobs.length) }, lane));
  return { done, failed };
}

function outcomeOf(error: unknown): "failed" | "stop" {
  return error instanceof CoinGeckoError && STOPPING.has(error.kind) ? "stop" : "failed";
}

export async function runTokenFactsRefresh(now: number = Date.now(), deps: FactsRunDeps = {}): Promise<FactsRunSummary> {
  const clock = deps.clock ?? Date.now;
  const budgetMs = Math.max(1_000, deps.budgetMs ?? FACTS_BUDGET_MS);
  const deadline = clock() + budgetMs;
  const coingecko = deps.coingecko === undefined ? factsCoinGecko(deps.env ?? process.env) : deps.coingecko;
  if (!coingecko) return { ...EMPTY, skipped: "not_live" };
  if (coinGeckoPausedFor() > 0) return { ...EMPTY, skipped: "paused" };

  let client: Client;
  try {
    client = deps.client ?? (await db());
    if (!(await acquireFactsLease(client, now, budgetMs + LEASE_MARGIN_MS))) return { ...EMPTY, skipped: "busy" };
  } catch (error) {
    console.warn("[facts] database unavailable; token facts not refreshed:", error instanceof Error ? error.name : "unknown");
    return { ...EMPTY, skipped: "database_error" };
  }

  const summary: FactsRunSummary = { ...EMPTY };
  try {
    const synced = await lastSyncedAt(client);
    if (deps.universe && (synced === null || now - synced >= SYNC_EVERY_MS)) {
      const coins = (await withinMs(deps.universe(), budgetMs / 2))?.filter((coin) => isCoinId(coin.id)) ?? null;
      // An empty or missing list (outage, cold start) is not a reason to mark coins as gone: try again next run.
      if (coins && coins.length > 0) {
        summary.synced = await syncTokenFacts(
          client,
          coins.map((coin) => ({ id: coin.id, mint: coin.mint && isSolanaAddress(coin.mint) ? coin.mint : null })),
          now,
        );
        await markSynced(client, now);
      }
    }

    const [listings, holders] = await Promise.all([dueListings(client, now, LISTINGS_PER_RUN), dueHolders(client, now, HOLDERS_PER_RUN)]);
    const jobs: Job[] = [];
    // Holder counts first: they are the daily ones, listing dates only fill in once.
    for (const coin of holders) {
      if (!coin.mint || !isSolanaAddress(coin.mint)) continue;
      jobs.push(async () => {
        try {
          const answer = await coingecko.get<unknown>(`/onchain/networks/solana/tokens/${coin.mint}/info`, undefined, {
            revalidateSeconds: INFO_REVALIDATE_SECONDS,
            timeoutMs: CALL_TIMEOUT_MS,
            deadline,
            maxRetries: 0,
          });
          const count = holdersFromInfo(answer.data);
          await saveHolders(client, coin, count?.count ?? null, count?.updatedAt ?? null, now);
          if (count) summary.holders += 1;
          return "ok";
        } catch (error) {
          if (error instanceof CoinGeckoError && ANSWERED.has(error.kind)) {
            await saveHolders(client, coin, null, null, now);
            return "ok";
          }
          return outcomeOf(error);
        }
      });
    }
    for (const id of listings) {
      if (!isCoinId(id)) continue;
      jobs.push(async () => {
        try {
          // Uncached: the answer is large, needed once, and never changes.
          const answer = await coingecko.get<unknown>(
            `/coins/${id}/market_chart`,
            { vs_currency: "usd", days: "max", interval: "daily" },
            { revalidateSeconds: 0, timeoutMs: CALL_TIMEOUT_MS, deadline, maxRetries: 0 },
          );
          const listedAt = firstPriceAt(answer.data);
          await saveListing(client, id, listedAt, now);
          if (listedAt !== null) summary.listed += 1;
          return "ok";
        } catch (error) {
          if (error instanceof CoinGeckoError && ANSWERED.has(error.kind)) {
            await saveListing(client, id, null, now);
            return "ok";
          }
          return outcomeOf(error);
        }
      });
    }
    const ran = await runJobs(jobs, deadline, clock);
    summary.failed = ran.failed;
    if (ran.failed > 0) console.warn(`[facts] ${ran.failed} token fact call(s) failed; they are retried next run`);
    return summary;
  } catch (error) {
    console.warn("[facts] token facts refresh failed:", messageOf(error));
    return { ...summary, skipped: "database_error" };
  } finally {
    try {
      await releaseFactsLease(client, now, RUN_SPACING_MS);
    } catch {
      // The lease expires on its own.
    }
  }
}
