import "server-only";
import type { Client } from "@libsql/client";
import { CoinGeckoError, createCoinGeckoClient, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { coinGeckoPausedFor, guardClient } from "@/lib/data/coingecko/guard";
import { runJobs, withinMs, type Job } from "@/lib/data/scheduled-jobs";
import { onchainVolumes, whaleTradesFrom } from "@/lib/data/whales/parse";
import {
  acquireWhaleLease,
  dueWhaleTokens,
  lastPickedAt,
  markWhaleChecked,
  releaseWhaleLease,
  saveWhaleTrades,
  syncWhaleTokens,
} from "@/lib/data/whales/store";
import { db } from "@/lib/db/client";
import { pickWhaleTokens, WHALE_MIN_USD, WHALE_TOKEN_COUNT, whaleShortlist, type WhaleCandidate } from "@/lib/whales";

/**
 * Keeps the whale feed filled, from the scheduled run (the 5-minute cron, or
 * the in-process timer of a long-running server):
 *
 * - every PICK_EVERY_MS, picks the WHALE_TOKEN_COUNT tokens with the most
 *   trading on Solana DEXes: a shortlist of the live list (src/lib/whales.ts:
 *   whaleShortlist) and one call for its on-chain 24h volume
 *   (/onchain/networks/solana/tokens/multi/{mints}, uncached; pickWhaleTokens);
 * - each run reads the trades of CALLS_PER_RUN followed tokens, the longest unread
 *   first: /onchain/networks/solana/tokens/{mint}/trades with trades of at
 *   least WHALE_MIN_USD, uncached (each call must see the newest trades).
 *   8 a run every 5 minutes covers 16 tokens every 10 minutes: about 69k
 *   calls a month, plus 4 pick calls a day.
 *
 * Every call has no retry and stays inside the run's time budget; a refused
 * key or rate limit ends the run (and pauses every CoinGecko caller through
 * the shared guard). One run at a time across instances (database lease).
 * Never throws.
 */

export const WHALE_BUDGET_MS = 20_000;
export const CALLS_PER_RUN = 8;
export const PICK_EVERY_MS = 6 * 3_600_000;
export const CONCURRENCY = 4;
const CALL_TIMEOUT_MS = 8_000;
/** The pick's one on-chain volume call covers up to 50 tokens. */
const PICK_TIMEOUT_MS = 15_000;
const LEASE_MARGIN_MS = 45_000;
/** Runs start at most this often, whoever calls (the cron, a second caller, the daily backup). */
export const RUN_SPACING_MS = 4.5 * 60_000;
/** Errors that end the run: the key or the plan is refused, or CoinGecko asked us to slow down. */
const STOPPING: ReadonlySet<string> = new Set(["unauthorized", "forbidden", "plan_restricted", "rate_limited", "not_configured"]);
/** Answers that mean "nothing for this mint here": marked as read, asked again in its next turn. */
const ANSWERED: ReadonlySet<string> = new Set(["not_found", "bad_request"]);

export type WhaleRunSkip = "not_live" | "paused" | "busy" | "database_error";

export interface WhaleRunSummary {
  picked: number;
  checked: number;
  saved: number;
  failed: number;
  skipped: WhaleRunSkip | null;
}

export interface WhaleRunDeps {
  client?: Client;
  coingecko?: CoinGeckoClient | null;
  /** The live list's tokens, or null when it is not available. */
  candidates?: () => Promise<WhaleCandidate[] | null>;
  budgetMs?: number;
  clock?: () => number;
  env?: Record<string, string | undefined>;
}

const EMPTY: WhaleRunSummary = { picked: 0, checked: 0, saved: 0, failed: 0, skipped: null };

function whaleCoinGecko(env: Record<string, string | undefined>): CoinGeckoClient | null {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  return apiKey ? guardClient(createCoinGeckoClient({ apiKey, maxRetries: 0 })) : null;
}

function messageOf(error: unknown): string {
  return error instanceof CoinGeckoError ? `${error.kind}` : error instanceof Error ? error.name : "unknown";
}

export async function runWhaleRefresh(now: number = Date.now(), deps: WhaleRunDeps = {}): Promise<WhaleRunSummary> {
  const clock = deps.clock ?? Date.now;
  const budgetMs = Math.max(1_000, deps.budgetMs ?? WHALE_BUDGET_MS);
  const deadline = clock() + budgetMs;
  const coingecko = deps.coingecko === undefined ? whaleCoinGecko(deps.env ?? process.env) : deps.coingecko;
  if (!coingecko) return { ...EMPTY, skipped: "not_live" };
  if (coinGeckoPausedFor() > 0) return { ...EMPTY, skipped: "paused" };

  let client: Client;
  try {
    client = deps.client ?? (await db());
    if (!(await acquireWhaleLease(client, now, budgetMs + LEASE_MARGIN_MS))) return { ...EMPTY, skipped: "busy" };
  } catch (error) {
    console.warn("[whales] database unavailable; whale trades not refreshed:", error instanceof Error ? error.name : "unknown");
    return { ...EMPTY, skipped: "database_error" };
  }

  const summary: WhaleRunSummary = { ...EMPTY };
  try {
    const picked = await lastPickedAt(client);
    if (deps.candidates && (picked === null || now - picked >= PICK_EVERY_MS)) {
      const candidates = await withinMs(deps.candidates(), budgetMs / 2);
      // An empty or missing list (outage, cold start) keeps the last pick: try again next run.
      const shortlist = candidates ? whaleShortlist(candidates) : [];
      if (shortlist.length > 0) {
        try {
          // The list's 24h volume counts every exchange and chain; the pick follows trading on Solana DEXes.
          const answer = await coingecko.get<unknown>(`/onchain/networks/solana/tokens/multi/${shortlist.map((token) => token.mint).join(",")}`, undefined, {
            revalidateSeconds: 0,
            timeoutMs: PICK_TIMEOUT_MS,
            deadline,
            maxRetries: 0,
          });
          const picks = pickWhaleTokens(shortlist, onchainVolumes(answer.data), WHALE_TOKEN_COUNT);
          if (picks.length > 0) summary.picked = await syncWhaleTokens(client, picks, now);
        } catch (error) {
          if (!(error instanceof CoinGeckoError)) throw error;
          // No pick this run (the old one stays and is read below); a refused key or rate limit ends the run.
          summary.failed += 1;
          if (STOPPING.has(error.kind)) return summary;
        }
      }
    }

    const due = (await dueWhaleTokens(client, CALLS_PER_RUN)).filter(isSolanaAddress);
    const jobs: Job[] = due.map((mint) => async () => {
      try {
        const answer = await coingecko.get<unknown>(
          `/onchain/networks/solana/tokens/${mint}/trades`,
          { trade_volume_in_usd_greater_than: WHALE_MIN_USD },
          { revalidateSeconds: 0, timeoutMs: CALL_TIMEOUT_MS, deadline, maxRetries: 0 },
        );
        // Awaited first: `summary.saved += await …` would read the total before the wait and lose other lanes' counts.
        const saved = await saveWhaleTrades(client, mint, whaleTradesFrom(answer.data, mint, WHALE_MIN_USD), now);
        summary.saved += saved;
        summary.checked += 1;
        return "ok";
      } catch (error) {
        if (error instanceof CoinGeckoError && ANSWERED.has(error.kind)) {
          await markWhaleChecked(client, mint, now);
          summary.checked += 1;
          return "ok";
        }
        return error instanceof CoinGeckoError && STOPPING.has(error.kind) ? "stop" : "failed";
      }
    });
    const ran = await runJobs(jobs, deadline, clock, CONCURRENCY);
    summary.failed += ran.failed;
    if (ran.failed > 0) console.warn(`[whales] ${ran.failed} trade call(s) failed; those tokens are read again next run`);
    return summary;
  } catch (error) {
    console.warn("[whales] whale refresh failed:", messageOf(error));
    return { ...summary, skipped: "database_error" };
  } finally {
    try {
      await releaseWhaleLease(client, now, RUN_SPACING_MS);
    } catch {
      // The lease expires on its own.
    }
  }
}
