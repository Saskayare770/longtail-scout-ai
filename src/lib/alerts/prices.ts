import type { CoinGeckoClient } from "@/lib/data/coingecko/client";
import { isCoinId } from "@/lib/data/coingecko/coins";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { toNumber } from "@/lib/data/coingecko/normalize";
import type { Quote } from "@/lib/alerts/rules";

/**
 * Live prices for alert checks, as cheaply as possible:
 * - coin ids  → /simple/price (≤ 250 ids and ≤ 4,000 id characters per call)
 * - Solana mints → /onchain/simple/networks/solana/token_price/<addresses>
 *   (≤ 30 per call, with the 24h change when the endpoint reports it)
 *
 * Every id is validated (isCoinId / isSolanaAddress) right before it is put
 * in a request; anything else never goes upstream. A run prices at most
 * MAX_IDS_PER_RUN tokens (MAX_MINTS_PER_RUN of them mints), most-watched
 * first. Any failed call rejects the whole fetch, so a run never alerts on
 * partial data; quotes from a response older than QUOTE_MAX_AGE_MS are
 * treated as unknown.
 */

export const COIN_BATCH = 250;
export const COIN_BATCH_CHARS = 4_000;
export const MINT_BATCH = 30;
export const MAX_IDS_PER_RUN = 1_000;
export const MAX_MINTS_PER_RUN = 300;
export const QUOTE_MAX_AGE_MS = 10 * 60_000;
export const PRICE_REVALIDATE_SECONDS = 60;
const CONCURRENCY = 4;
const TIMEOUT_MS = 10_000;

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
    const mint = isSolanaAddress(id);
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

async function pool<T>(tasks: ReadonlyArray<() => Promise<T>>, limit: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  let failed = false;
  async function worker(): Promise<void> {
    // After a failure no further calls start: the run is skipped anyway.
    while (next < tasks.length && !failed) {
      const index = next;
      next += 1;
      try {
        results[index] = await tasks[index]();
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, () => worker()));
  return results;
}

function fresh(fetchedAt: string, now: number): boolean {
  const at = Date.parse(fetchedAt);
  return Number.isFinite(at) && at >= now - QUOTE_MAX_AGE_MS;
}

/** Fetches quotes for a plan. Rejects when any call fails (the caller skips the run). */
export async function fetchQuotes(client: CoinGeckoClient, plan: QuotePlan, now = Date.now()): Promise<Map<string, Quote>> {
  const tasks: Array<() => Promise<Map<string, Quote>>> = [];
  for (const batch of coinBatches(plan.coinIds)) {
    // Validated again here: nothing but a coin id reaches the query string.
    const ids = batch.filter(isCoinId);
    if (ids.length === 0) continue;
    tasks.push(async () => {
      const result = await client.get<unknown>(
        "/simple/price",
        { ids: ids.join(","), vs_currencies: "usd", include_24hr_change: true },
        { revalidateSeconds: PRICE_REVALIDATE_SECONDS, timeoutMs: TIMEOUT_MS },
      );
      return fresh(result.fetchedAt, now) ? parseSimplePrice(result.data, ids) : new Map();
    });
  }
  for (const batch of mintBatches(plan.mints)) {
    // Base58 only: safe as a path segment.
    const mints = batch.filter(isSolanaAddress);
    if (mints.length === 0) continue;
    tasks.push(async () => {
      const result = await client.get<unknown>(
        `/onchain/simple/networks/solana/token_price/${mints.join(",")}`,
        { include_24hr_price_change: true },
        { revalidateSeconds: PRICE_REVALIDATE_SECONDS, timeoutMs: TIMEOUT_MS },
      );
      return fresh(result.fetchedAt, now) ? parseOnchainPrice(result.data, mints) : new Map();
    });
  }
  const quotes = new Map<string, Quote>();
  for (const part of await pool(tasks, CONCURRENCY)) for (const [id, quote] of part) quotes.set(id, quote);
  return quotes;
}
