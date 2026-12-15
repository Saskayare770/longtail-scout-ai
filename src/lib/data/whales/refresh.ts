import "server-only";
import type { Client } from "@libsql/client";
import { CoinGeckoError, createCoinGeckoClient, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { coinGeckoPausedFor, guardClient } from "@/lib/data/coingecko/guard";
import { runJobs, withinMs, type Job } from "@/lib/data/scheduled-jobs";
import { createSolanaRpc, rpcUrlFrom, SolanaRpcError, type SolanaRpcClient } from "@/lib/data/solana/rpc";
import { returnWhaleCredits, takeWhaleCredits } from "@/lib/data/whales/budget";
import { tokenInfosFrom, topHoldersFrom, topPoolsFrom, topTradersFrom, walletAgeFrom, whaleTradesFrom } from "@/lib/data/whales/parse";
import {
  acquireWhaleLease,
  lastPickedAt,
  markWhaleChecked,
  readWhaleWatch,
  releaseWhaleLease,
  sameWatch,
  saveWhaleTrades,
  syncWhaleTokens,
  syncWhaleWatch,
  whaleSchedule,
} from "@/lib/data/whales/store";
import { dueListMints, markListChecked, saveTopHolders, saveTopTraders, saveWalletAges, walletsWithoutAge, type WhaleListKind } from "@/lib/data/whales/wallets";
import { db } from "@/lib/db/client";
import {
  DUE_GRACE_MS,
  dueWhaleMints,
  isSkippedListed,
  MIN_POOL_LIQUIDITY_USD,
  pickFromPools,
  watchedWhaleMints,
  WHALE_MIN_USD,
  WHALE_TOKEN_COUNT,
  type TopPool,
  type WhaleCandidate,
  type WhaleToken,
  type WhaleWatcher,
} from "@/lib/whales";

/**
 * Keeps the whale feed filled, from the scheduled run (the 5-minute cron, or
 * the in-process timer of a long-running server):
 *
 * - every PICK_EVERY_MS, picks the WHALE_TOKEN_COUNT tokens with the most
 *   24h volume in the Solana pools with the most trading (PICK_PAGES pages of
 *   /onchain/pools/megafilter: Solana, at least MIN_POOL_LIQUIDITY_USD of
 *   liquidity, tokens listed on CoinGecko, sorted by 24h volume, uncached; pickFromPools in
 *   src/lib/whales.ts leaves out quote, stable and staked-SOL tokens and
 *   pools whose volume their liquidity cannot carry). The plain pool list
 *   was dominated by bot-traded copies with no liquidity. A token stays followed for WHALE_KEEP_MS after the last pick
 *   that chose it. The live list, when this process has a recent one, only
 *   names tokens and leaves out its stablecoin and LST sectors (no build);
 * - every run, the tokens accounts get whale alerts for (a token page
 *   switch, or their watchlist; watchedWhaleMints, at most WHALE_WATCH_MAX,
 *   the most watched first) are followed before the pick: they take places
 *   among the WHALE_TOKEN_COUNT tokens, so the reads stay the same. A
 *   watchlist coin id finds its mint among the stored tokens, the live list
 *   or the daily coin→mint map (`mintsFor`). A watched token not stored yet
 *   is named by the live list, else by one /tokens/multi call (up to
 *   WATCH_NAME_MAX mints, "trades" credits);
 * - each run reads the trades of up to CALLS_PER_RUN followed tokens, the
 *   most overdue first (busy tokens every 10 minutes, quieter ones every 20
 *   or 60: whaleInterval): /onchain/networks/solana/tokens/{mint}/trades with
 *   trades of at least WHALE_MIN_USD, uncached (each call must see the
 *   newest trades).
 * - each run also reads up to LIST_CALLS_PER_RUN top-trader or top-holder
 *   lists of followed tokens (traders every TRADERS_EVERY_MS, holders every
 *   HOLDERS_EVERY_MS; ./wallets.ts), which feed the wallet labels, and asks
 *   the Solana blockchain for the age of up to AGE_CHECKS_PER_RUN wallets
 *   behind recent trades of AGE_MIN_USD or more (getSignaturesForAddress;
 *   skipped on the public endpoint, which is for page reads only).
 *
 * Every call is counted against the daily credit caps in ./budget.ts first
 * (owner decision 2026-12-15: about 110k a month for whales, no paid
 * upgrade); a capped kind waits for the next UTC day. Every call has no
 * retry and stays inside the run's time budget; a refused key or rate limit
 * ends the run (and pauses every CoinGecko caller through the shared guard).
 * One run at a time across instances (database lease). Never throws.
 */

export const WHALE_BUDGET_MS = 20_000;
export const CALLS_PER_RUN = 8;
export const PICK_EVERY_MS = 15 * 60_000;
/** Pool list pages per pick (20 pools a page). */
export const PICK_PAGES = 3;
/** The pool list the pick reads. */
export const PICK_PATH = "/onchain/pools/megafilter";
export const CONCURRENCY = 4;
/** Top-trader and top-holder list reads per run (credits kind "traders"). */
export const LIST_CALLS_PER_RUN = 2;
export const TRADERS_EVERY_MS = 6 * 60 * 60_000;
export const HOLDERS_EVERY_MS = 12 * 60 * 60_000;
/** Mints named per /onchain/networks/solana/tokens/multi call (the endpoint takes up to 30). */
export const WATCH_NAME_MAX = 30;
/** The longest a run waits for the daily coin→mint map to place watchlist coin ids. */
const MINT_WAIT_MS = 5_000;
/** Wallet age reads per run, for wallets behind trades of at least AGE_MIN_USD in the last 24 hours. */
export const AGE_CHECKS_PER_RUN = 20;
export const AGE_MIN_USD = 50_000;
/** Signatures asked for per wallet: fewer back means the page reaches the wallet's first transaction. */
export const AGE_SIGNATURES = 1_000;
const RPC_TIMEOUT_MS = 6_000;
const CALL_TIMEOUT_MS = 8_000;
/** Top-trader lists took 11 s on 2026-12-15 (top holders less): list calls get longer and start first. */
const LIST_TIMEOUT_MS = 15_000;
const LEASE_MARGIN_MS = 45_000;
/** The live list only names tokens: never wait long for it. */
const LIST_WAIT_MS = 2_000;
/** Runs start at most this often, whoever calls (the cron, a second caller, the daily backup). */
export const RUN_SPACING_MS = 4.5 * 60_000;
/** Errors that end the run: the key or the plan is refused, or CoinGecko asked us to slow down. */
const STOPPING: ReadonlySet<string> = new Set(["unauthorized", "forbidden", "plan_restricted", "rate_limited", "not_configured"]);
/** Answers that mean "nothing for this mint here": marked as read, asked again in its next turn. */
const ANSWERED: ReadonlySet<string> = new Set(["not_found", "bad_request"]);
/** The list endpoints do not cover every token (older than September 2023, stablecoins) or every plan: such an answer only marks the list as read. */
const LIST_ANSWERED: ReadonlySet<string> = new Set(["not_found", "bad_request", "plan_restricted"]);
/** RPC errors that end the age reads of the run. */
const RPC_STOPPING: ReadonlySet<string> = new Set(["rate_limited", "unauthorized"]);

export type WhaleRunSkip = "not_live" | "paused" | "busy" | "database_error";

export interface WhaleRunSummary {
  picked: number;
  checked: number;
  saved: number;
  failed: number;
  /** Top-trader and top-holder lists read. */
  lists: number;
  /** Wallet ages read from the blockchain. */
  ages: number;
  /** True when a daily credit cap held back calls this run. */
  capped: boolean;
  /** Tokens followed because accounts get whale alerts for them (0 without a watch sync). */
  watched: number;
  /** Whale alerts the run's new trades fired (afterSave). */
  alerts: number;
  skipped: WhaleRunSkip | null;
}

export interface WhaleRunDeps {
  client?: Client;
  coingecko?: CoinGeckoClient | null;
  /** The live list's tokens when this process has a recent one (never a build), or null. */
  candidates?: () => Promise<WhaleCandidate[] | null>;
  /** The Solana RPC client for wallet ages; null for none (unset means from SOLANA_RPC_URL, never the public endpoint). */
  rpc?: SolanaRpcClient | null;
  budgetMs?: number;
  clock?: () => number;
  env?: Record<string, string | undefined>;
  /**
   * Called inside the lease once the run saved new trades (whale alerts);
   * returns how many alerts it fired. Its failure is logged, never the run's.
   */
  afterSave?: (client: Client, now: number) => Promise<number>;
  /** Accounts with whale alerts on and what each watches; unset means no watch sync (the followed tokens are the pick's). */
  watchers?: (client: Client) => Promise<WhaleWatcher[]>;
  /** The Solana mints of watchlist coin ids the stored tokens and the live list cannot place (waits at most `waitMs`). */
  mintsFor?: (coinIds: readonly string[], waitMs: number) => Promise<ReadonlyMap<string, string>>;
}

const EMPTY: WhaleRunSummary = { picked: 0, checked: 0, saved: 0, failed: 0, lists: 0, ages: 0, capped: false, watched: 0, alerts: 0, skipped: null };

/** The guarded CoinGecko client for whale calls (no retries), or null without a key. */
export function whaleCoinGecko(env: Record<string, string | undefined>): CoinGeckoClient | null {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  return apiKey ? guardClient(createCoinGeckoClient({ apiKey, maxRetries: 0 })) : null;
}

function whaleRpc(env: Record<string, string | undefined>): SolanaRpcClient | null {
  const url = rpcUrlFrom(env.SOLANA_RPC_URL);
  const rpc = url ? createSolanaRpc(url, { maxRetries: 0, timeoutMs: RPC_TIMEOUT_MS }) : null;
  return rpc && !rpc.isPublic ? rpc : null;
}

function messageOf(error: unknown): string {
  return error instanceof CoinGeckoError ? `${error.kind}` : error instanceof Error ? error.name : "unknown";
}

function isMint(value: string): boolean {
  return isSolanaAddress(value);
}

/**
 * Brings whale_watch up to date with what accounts get whale alerts for, and stores (named) the watched
 * tokens that are not stored yet. Writes only when something changed. A token that cannot be named this
 * run (no credits, a failed call) waits for the next run; one the name call does not know is stored under
 * its mint, so it is not asked for again. "stop" when CoinGecko refused the key or asked us to slow down.
 */
async function syncWatch(
  client: Client,
  coingecko: CoinGeckoClient,
  watchers: NonNullable<WhaleRunDeps["watchers"]>,
  mintsFor: WhaleRunDeps["mintsFor"],
  listedTokens: () => Promise<WhaleCandidate[] | null>,
  summary: WhaleRunSummary,
  now: number,
  deadline: number,
  clock: () => number,
): Promise<"ok" | "stop"> {
  const accounts = await watchers(client);
  const stored = await readWhaleWatch(client);
  const listed = accounts.length > 0 ? ((await listedTokens()) ?? []) : [];
  const listedBySlug = new Map(listed.map((token) => [token.slug, token]));
  const listedByMint = new Map(listed.map((token) => [token.mint, token]));

  const unplaced = [
    ...new Set(accounts.flatMap((account) => [...account.watchIds]).filter((id) => !isMint(id) && !stored.mintBySlug.has(id) && !listedBySlug.has(id))),
  ];
  const mapped = unplaced.length > 0 && mintsFor ? await mintsFor(unplaced, Math.max(0, Math.min(MINT_WAIT_MS, deadline - clock()))) : new Map<string, string>();
  const mintOf = (id: string): string | null => stored.mintBySlug.get(id) ?? listedBySlug.get(id)?.mint ?? mapped.get(id) ?? null;
  const skip = (mint: string): boolean => {
    const token = listedByMint.get(mint);
    return token ? isSkippedListed(token) : false;
  };
  const watched = watchedWhaleMints(accounts, mintOf, skip);
  summary.watched = watched.length;

  const storedMints = new Set(stored.mintBySlug.values());
  const added: WhaleToken[] = [];
  const unnamed: string[] = [];
  for (const { mint } of watched) {
    if (storedMints.has(mint)) continue;
    const token = listedByMint.get(mint);
    if (token) added.push({ mint, slug: token.slug, symbol: token.symbol, name: token.name, image: token.image });
    else unnamed.push(mint);
  }
  let stop = false;
  if (unnamed.length > 0) {
    const ask = unnamed.slice(0, WATCH_NAME_MAX);
    // From the trades cap: about 2,300 of its 2,500 a day go to trade reads, and a name is asked for once per token.
    const credits = await takeWhaleCredits(client, "trades", 1, now);
    if (credits.granted < 1) {
      summary.capped = true;
    } else {
      try {
        const answer = await coingecko.get<unknown>(`/onchain/networks/solana/tokens/multi/${ask.join(",")}`, undefined, {
          revalidateSeconds: 3_600,
          timeoutMs: CALL_TIMEOUT_MS,
          deadline,
          maxRetries: 0,
        });
        const infos = new Map(tokenInfosFrom(answer.data).map((token) => [token.mint, token]));
        for (const mint of ask) {
          const info = infos.get(mint);
          added.push(
            info
              ? { mint, slug: info.coinId ?? mint, symbol: info.symbol, name: info.name, image: info.image }
              : { mint, slug: mint, symbol: mint.slice(0, 4), name: `${mint.slice(0, 4)}…${mint.slice(-4)}`, image: null },
          );
        }
      } catch (error) {
        if (!(error instanceof CoinGeckoError)) throw error;
        summary.failed += 1;
        console.warn(`[whales] naming watched tokens failed (${error.kind}); tried again next run`);
        stop = STOPPING.has(error.kind);
      }
    }
  }
  if (added.length > 0 || !sameWatch(stored.watched, watched)) await syncWhaleWatch(client, watched, added, now);
  return stop ? "stop" : "ok";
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
  // The live list (names, skipped sectors): asked once a run, only when the pick or the watch sync needs it.
  let listedLoad: Promise<WhaleCandidate[] | null> | null = null;
  const listedTokens = () => (listedLoad ??= deps.candidates ? withinMs(deps.candidates(), LIST_WAIT_MS) : Promise.resolve(null));
  try {
    const picked = await lastPickedAt(client);
    if (picked === null || now - picked >= PICK_EVERY_MS - DUE_GRACE_MS) {
      const credits = await takeWhaleCredits(client, "pick", PICK_PAGES, now);
      if (credits.granted < PICK_PAGES) {
        // Today's pick credits are spent: keep the last pick until the next UTC day.
        await returnWhaleCredits(client, "pick", credits.granted, credits.day);
        summary.capped = true;
      } else {
        const pages = await Promise.allSettled(
          Array.from({ length: PICK_PAGES }, (_, index) =>
            coingecko.get<unknown>(
              PICK_PATH,
              {
                networks: "solana",
                sort: "h24_volume_usd_desc",
                reserve_in_usd_min: MIN_POOL_LIQUIDITY_USD,
                checks: "on_coingecko",
                include: "base_token,quote_token",
                page: index + 1,
              },
              { revalidateSeconds: 0, timeoutMs: CALL_TIMEOUT_MS, deadline, maxRetries: 0 },
            ),
          ),
        );
        const pools: TopPool[] = [];
        let stop = false;
        for (const page of pages) {
          if (page.status === "fulfilled") {
            pools.push(...topPoolsFrom(page.value.data));
            continue;
          }
          if (!(page.reason instanceof CoinGeckoError)) throw page.reason;
          summary.failed += 1;
          if (STOPPING.has(page.reason.kind)) stop = true;
        }
        // A refused key or rate limit ends the run; the last pick stays.
        if (stop) return summary;
        const listed = await listedTokens();
        const picks = pickFromPools(pools, new Map((listed ?? []).map((token) => [token.mint, token])), WHALE_TOKEN_COUNT);
        // No answer (or nothing worth following) keeps the last pick: try again next run.
        if (picks.length > 0) summary.picked = await syncWhaleTokens(client, picks, now);
      }
    }

    if (deps.watchers && (await syncWatch(client, coingecko, deps.watchers, deps.mintsFor, listedTokens, summary, now, deadline, clock)) === "stop") {
      return summary;
    }

    const schedule = await whaleSchedule(client, now);
    const due = dueWhaleMints(schedule, now, CALLS_PER_RUN).filter(isSolanaAddress);
    const credits = due.length > 0 ? await takeWhaleCredits(client, "trades", due.length, now) : null;
    const granted = credits?.granted ?? 0;
    if (granted < due.length) summary.capped = true;
    let attempted = 0;
    // What failed, by call and error kind ("trades:timeout"), for the log: never a key or a URL.
    const failures: string[] = [];
    const failure = (call: string, error: unknown) => failures.push(`${call}:${error instanceof CoinGeckoError ? error.kind : "error"}`);
    const jobs: Job[] = due.slice(0, granted).map((mint) => async () => {
      attempted += 1;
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
        failure("trades", error);
        return error instanceof CoinGeckoError && STOPPING.has(error.kind) ? "stop" : "failed";
      }
    });

    // Top-trader and top-holder lists: one of each when both are due.
    const followed = schedule.map((token) => token.mint).filter(isSolanaAddress);
    const traders = await dueListMints(client, followed, "traders", TRADERS_EVERY_MS, now, LIST_CALLS_PER_RUN);
    const holders = await dueListMints(client, followed, "holders", HOLDERS_EVERY_MS, now, LIST_CALLS_PER_RUN);
    const lists: Array<[WhaleListKind, string]> = [];
    for (let index = 0; lists.length < LIST_CALLS_PER_RUN && (index < traders.length || index < holders.length); index += 1) {
      if (index < traders.length) lists.push(["traders", traders[index]]);
      if (index < holders.length && lists.length < LIST_CALLS_PER_RUN) lists.push(["holders", holders[index]]);
    }
    const listCredits = lists.length > 0 ? await takeWhaleCredits(client, "traders", lists.length, now) : null;
    const listGranted = listCredits?.granted ?? 0;
    if (listGranted < lists.length) summary.capped = true;
    let listsAttempted = 0;
    // Ahead of the trade calls: they are the slow ones, and the run's deadline cuts whatever starts late.
    const listJobs: Job[] = [];
    for (const [kind, mint] of lists.slice(0, listGranted)) {
      listJobs.push(async () => {
        listsAttempted += 1;
        try {
          const answer =
            kind === "traders"
              ? await coingecko.get<unknown>(
                  `/onchain/networks/solana/tokens/${mint}/top_traders`,
                  { traders: 50, sort: "realized_pnl_usd_desc", include_address_label: true },
                  { revalidateSeconds: 0, timeoutMs: LIST_TIMEOUT_MS, deadline, maxRetries: 0 },
                )
              : await coingecko.get<unknown>(
                  `/onchain/networks/solana/tokens/${mint}/top_holders`,
                  { holders: 40 },
                  { revalidateSeconds: 0, timeoutMs: LIST_TIMEOUT_MS, deadline, maxRetries: 0 },
                );
          if (kind === "traders") await saveTopTraders(client, mint, topTradersFrom(answer.data), now);
          else await saveTopHolders(client, mint, topHoldersFrom(answer.data), now);
          summary.lists += 1;
          return "ok";
        } catch (error) {
          if (error instanceof CoinGeckoError && LIST_ANSWERED.has(error.kind)) {
            await markListChecked(client, mint, kind, now);
            summary.lists += 1;
            return "ok";
          }
          failure(kind, error);
          return error instanceof CoinGeckoError && STOPPING.has(error.kind) ? "stop" : "failed";
        }
      });
    }

    // Wallet ages from the blockchain (its own provider, so its own lanes).
    const rpc = deps.rpc === undefined ? whaleRpc(deps.env ?? process.env) : deps.rpc;
    const wallets = rpc ? (await walletsWithoutAge(client, now, AGE_MIN_USD, AGE_CHECKS_PER_RUN)).filter(isSolanaAddress) : [];
    const ages: Array<{ wallet: string; firstTxAt: number | null; oldestSeenAt: number | null }> = [];
    const ageJobs: Job[] = !rpc ? [] : wallets.map((wallet) => async () => {
      try {
        const answer = await rpc.call<unknown>("getSignaturesForAddress", [wallet, { limit: AGE_SIGNATURES }], { timeoutMs: RPC_TIMEOUT_MS, maxRetries: 0 });
        ages.push({ wallet, ...walletAgeFrom(answer.result, AGE_SIGNATURES) });
        return "ok";
      } catch (error) {
        return error instanceof SolanaRpcError && RPC_STOPPING.has(error.kind) ? "stop" : "failed";
      }
    });

    const [ran, agesRan] = await Promise.all([runJobs([...listJobs, ...jobs], deadline, clock, CONCURRENCY), runJobs(ageJobs, deadline, clock, CONCURRENCY)]);
    summary.failed += ran.failed;
    if (ran.failed > 0) console.warn(`[whales] ${ran.failed} CoinGecko call(s) failed (${[...new Set(failures)].join(", ")}); read again next run`);
    if (agesRan.failed > 0) console.warn(`[whales] ${agesRan.failed} wallet age read(s) failed; read again next run`);
    await saveWalletAges(client, ages, now);
    summary.ages = ages.length;
    // Credits for calls that never started (deadline, a stop) go back to the day they were taken from.
    if (credits && granted > attempted) await returnWhaleCredits(client, "trades", granted - attempted, credits.day);
    if (listCredits && listGranted > listsAttempted) await returnWhaleCredits(client, "traders", listGranted - listsAttempted, listCredits.day);
    if (summary.capped) console.warn("[whales] daily credit cap reached; some whale calls wait for the next UTC day");
    if (deps.afterSave && summary.saved > 0) {
      try {
        summary.alerts = await deps.afterSave(client, now);
      } catch (error) {
        console.warn("[whales] whale alerts failed:", error instanceof Error ? error.name : "unknown");
      }
    }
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
