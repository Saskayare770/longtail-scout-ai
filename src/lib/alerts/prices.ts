import { CoinGeckoError, type CoinGeckoClient, type CoinGeckoErrorKind } from "@/lib/data/coingecko/client";
import { isCoinId } from "@/lib/data/coingecko/coins";
import { toNumber } from "@/lib/data/coingecko/normalize";
import { isSolanaMint, type Quote } from "@/lib/alerts/rules";
import type { DexScreenerClient } from "@/lib/data/dexscreener/client";
import { dexPairsByToken, type DexPair } from "@/lib/data/dexscreener/normalize";

/**
 * Live prices for alert checks, as cheaply as possible:
 * - coin ids  → /simple/price (≤ 250 ids and ≤ 4,000 id characters per call)
 * - Solana mints → /onchain/simple/networks/solana/token_price/<addresses>
 *   (≤ 30 per call, with the 24h change when the endpoint reports it)
 *
 * Every id is validated (isCoinId / isSolanaMint) right before it is put in
 * a request; anything else never goes upstream. The worker hands over only
 * ids the live data already tracks to CoinGecko; watched mints it does not
 * track yet go to DexScreener instead (fetchDexQuotes, below). A run prices at most MAX_IDS_PER_RUN
 * tokens (MAX_MINTS_PER_RUN of them mints), most-watched first.
 *
 * A failed call costs only its own batch (those tokens have no quote this
 * run, so their rules are skipped); only credential or rate-limit errors
 * (STOP_KINDS) stop the whole fetch. Quotes from a response older than
 * QUOTE_MAX_AGE_MS are treated as unknown.
 */

export const COIN_BATCH = 250;
export const COIN_BATCH_CHARS = 4_000;
export const MINT_BATCH = 30;
export const MAX_IDS_PER_RUN = 1_000;
export const MAX_MINTS_PER_RUN = 300;
export const QUOTE_MAX_AGE_MS = 10 * 60_000;
export const PRICE_REVALIDATE_SECONDS = 60;
const CONCURRENCY = 4;
export const TIMEOUT_MS = 10_000;
/** No call starts with less than this left before the deadline (its timeout would be useless). */
export const MIN_CALL_MS = 1_000;

export interface QuotePlan {
  coinIds: string[];
  mints: string[];
  /** Valid ids left out by the per-run caps. */
  overCap: string[];
}

/** Splits ids (already ordered by priority) into coin ids and mints within the per-run caps. Invalid ids are dropped. */
export function planQuotes(ids: readonly string[]): QuotePlan {
  const coinIds: string[] = [];
  const mints: string[] = [];
  const overCap: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const mint = isSolanaMint(id);
    if (!mint && !isCoinId(id)) continue;
    if (coinIds.length + mints.length >= MAX_IDS_PER_RUN || (mint && mints.length >= MAX_MINTS_PER_RUN)) {
      overCap.push(id);
      continue;
    }
    (mint ? mints : coinIds).push(id);
  }
  return { coinIds, mints, overCap };
}

/** Coin-id batches bounded by count and by URL length. */
export function coinBatches(ids: readonly string[]): string[][] {
  const batches: string[][] = [];
  let current: string[] = [];
  let chars = 0;
  for (const id of ids) {
    if (current.length >= COIN_BATCH || (current.length > 0 && chars + id.length + 1 > COIN_BATCH_CHARS)) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(id);
    chars += id.length + 1;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export function mintBatches(mints: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let index = 0; index < mints.length; index += MINT_BATCH) batches.push(mints.slice(index, index + MINT_BATCH));
  return batches;
}

/** Upstream calls a plan costs (one credit each, plus retries on transient errors). */
export function callsFor(plan: QuotePlan): number {
  return coinBatches(plan.coinIds).length + mintBatches(plan.mints).length;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function positive(value: unknown): number | null {
  const parsed = toNumber(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

/** /simple/price → quotes for the requested ids only. */
export function parseSimplePrice(data: unknown, ids: readonly string[]): Map<string, Quote> {
  const out = new Map<string, Quote>();
  const body = record(data);
  if (!body) return out;
  for (const id of ids) {
    const row = Object.hasOwn(body, id) ? record(body[id]) : null;
    if (!row) continue;
    const price = positive(row.usd);
    if (price === null) continue;
    out.set(id, { price, change24h: toNumber(row.usd_24h_change) });
  }
  return out;
}

/** Looks an address up exactly, then case-insensitively (only when that match is unique). */
function lookup(map: Record<string, unknown> | null, address: string): unknown {
  if (!map) return undefined;
  if (Object.hasOwn(map, address)) return map[address];
  const lower = address.toLowerCase();
  const matches = Object.keys(map).filter((key) => key.toLowerCase() === lower);
  return matches.length === 1 ? map[matches[0]] : undefined;
}

/** /onchain/simple/networks/solana/token_price → quotes for the requested mints only. */
export function parseOnchainPrice(data: unknown, mints: readonly string[]): Map<string, Quote> {
  const out = new Map<string, Quote>();
  const attributes = record(record(record(data)?.data)?.attributes);
  const prices = record(attributes?.token_prices);
  const changes = record(attributes?.h24_price_change_percentage);
  for (const mint of mints) {
    const price = positive(lookup(prices, mint));
    if (price === null) continue;
    out.set(mint, { price, change24h: toNumber(lookup(changes, mint)) });
  }
  return out;
}

/**
 * Errors that stop the whole price check (and pause the worker): the key is
 * refused, or CoinGecko is rate limiting us (also what the shared circuit
 * breaker throws while paused). Anything else costs only the failed batch.
 */
export const STOP_KINDS: ReadonlySet<CoinGeckoErrorKind> = new Set(["unauthorized", "forbidden", "rate_limited", "not_configured"]);

export function stopsPriceCheck(error: unknown): error is CoinGeckoError {
  return error instanceof CoinGeckoError && STOP_KINDS.has(error.kind);
}

export interface QuoteFetch {
  quotes: Map<string, Quote>;
  /** Calls that failed without stopping the check (their tokens have no quote this run). */
  failedBatches: number;
  /** Calls never started because the run's time budget ran out. */
  skippedBatches: number;
  /** First batch failure, for the log line (kind + message, never credentials). */
  firstError: unknown;
}

export interface FetchQuotesOptions {
  /**
   * Every call ends by this time (per `clock`): none starts with less than
   * MIN_CALL_MS left, and each call's timeout is the time left (≤ TIMEOUT_MS).
   */
  deadline?: number;
  /** Real clock for the deadline (tests). */
  clock?: () => number;
}

/**
 * Runs the calls `limit` at a time. A stopping error (stopsPriceCheck) lets
 * running calls finish, starts no more and rejects; any other failure only
 * loses that call's quotes. Past the deadline no call starts.
 */
async function runBatches(
  tasks: ReadonlyArray<() => Promise<Map<string, Quote>>>,
  limit: number,
  canStart: () => boolean,
): Promise<QuoteFetch> {
  const out: QuoteFetch = { quotes: new Map(), failedBatches: 0, skippedBatches: 0, firstError: null };
  let next = 0;
  let stop: { error: unknown } | null = null;
  async function worker(): Promise<void> {
    while (next < tasks.length && stop === null) {
      if (!canStart()) {
        out.skippedBatches += tasks.length - next;
        next = tasks.length;
        return;
      }
      const index = next;
      next += 1;
      try {
        for (const [id, quote] of await tasks[index]()) out.quotes.set(id, quote);
      } catch (error) {
        if (stopsPriceCheck(error)) {
          stop ??= { error };
          return;
        }
        out.failedBatches += 1;
        out.firstError ??= error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  if (stop !== null) throw (stop as { error: unknown }).error;
  return out;
}

function fresh(fetchedAt: string, now: number): boolean {
  const at = Date.parse(fetchedAt);
  return Number.isFinite(at) && at >= now - QUOTE_MAX_AGE_MS;
}

/**
 * Fetches quotes for a plan. One failed batch (bad request, not found,
 * outage, timeout) leaves only its tokens unpriced; credential and
 * rate-limit errors reject (the caller skips the run and pauses).
 */
export async function fetchQuotes(client: CoinGeckoClient, plan: QuotePlan, now = Date.now(), options: FetchQuotesOptions = {}): Promise<QuoteFetch> {
  const clock = options.clock ?? Date.now;
  const deadline = options.deadline;
  /** Per-call timeout: never past the deadline. */
  const timeoutMs = () => (deadline === undefined ? TIMEOUT_MS : Math.max(MIN_CALL_MS, Math.min(TIMEOUT_MS, deadline - clock())));
  const tasks: Array<() => Promise<Map<string, Quote>>> = [];
  for (const batch of coinBatches(plan.coinIds)) {
    // Validated again here: nothing but a coin id reaches the query string.
    const ids = batch.filter(isCoinId);
    if (ids.length === 0) continue;
    tasks.push(async () => {
      const result = await client.get<unknown>(
        "/simple/price",
        { ids: ids.join(","), vs_currencies: "usd", include_24hr_change: true },
        { revalidateSeconds: PRICE_REVALIDATE_SECONDS, timeoutMs: timeoutMs() },
      );
      return fresh(result.fetchedAt, now) ? parseSimplePrice(result.data, ids) : new Map();
    });
  }
  for (const batch of mintBatches(plan.mints)) {
    // Base58 that decodes to 32 bytes only: safe as a path segment.
    const mints = batch.filter(isSolanaMint);
    if (mints.length === 0) continue;
    tasks.push(async () => {
      const result = await client.get<unknown>(
        `/onchain/simple/networks/solana/token_price/${mints.join(",")}`,
        { include_24hr_price_change: true },
        { revalidateSeconds: PRICE_REVALIDATE_SECONDS, timeoutMs: timeoutMs() },
      );
      return fresh(result.fetchedAt, now) ? parseOnchainPrice(result.data, mints) : new Map();
    });
  }
  return runBatches(tasks, CONCURRENCY, () => deadline === undefined || clock() + MIN_CALL_MS <= deadline);
}

// ---------------------------------------------------------------- mints the live data does not track

/**
 * Watched mints the live data does not track yet (brand-new pools, trending
 * or New-feed tokens that are not on CoinGecko's coin list) are priced from
 * DexScreener's free pair endpoint: the same source token pages use for such
 * mints, no key and no CoinGecko credits. A mint without a Solana pair simply
 * gets no quote. At most MAX_DEX_MINTS_PER_RUN per run (DEX_BATCH per call).
 */
export const DEX_BATCH = 30;
export const MAX_DEX_MINTS_PER_RUN = 120;
/** DexScreener pair data is cached this long (alerts read at most 1 minute old prices). */
export const DEX_REVALIDATE_SECONDS = 60;

/** The most liquid Solana pair per mint → its USD price and 24h change. */
export function quotesFromDexPairs(pairs: ReadonlyMap<string, DexPair>, mints: readonly string[]): Map<string, Quote> {
  const quotes = new Map<string, Quote>();
  for (const mint of mints) {
    const pair = pairs.get(mint);
    if (pair && pair.priceUsd !== null) quotes.set(mint, { price: pair.priceUsd, change24h: pair.change24h });
  }
  return quotes;
}

/**
 * Quotes for untracked mints from DexScreener. Every failure (including a
 * DexScreener rate limit) costs only its own batch: the CoinGecko quotes of
 * the same run are unaffected. Past the deadline no call starts.
 */
export async function fetchDexQuotes(
  client: DexScreenerClient,
  mints: readonly string[],
  now = Date.now(),
  options: FetchQuotesOptions = {},
): Promise<QuoteFetch> {
  const clock = options.clock ?? Date.now;
  const deadline = options.deadline;
  const valid = [...new Set(mints.filter(isSolanaMint))].slice(0, MAX_DEX_MINTS_PER_RUN);
  const tasks: Array<() => Promise<Map<string, Quote>>> = [];
  for (let index = 0; index < valid.length; index += DEX_BATCH) {
    const batch = valid.slice(index, index + DEX_BATCH);
    tasks.push(async () => {
      // Base58 that decodes to 32 bytes only: safe as a path segment.
      const result = await client.get<unknown>(`/tokens/v1/solana/${batch.join(",")}`, { revalidateSeconds: DEX_REVALIDATE_SECONDS });
      return fresh(result.fetchedAt, now) ? quotesFromDexPairs(dexPairsByToken(result.data), batch) : new Map();
    });
  }
  return runBatches(tasks, CONCURRENCY, () => deadline === undefined || clock() + MIN_CALL_MS <= deadline);
}
