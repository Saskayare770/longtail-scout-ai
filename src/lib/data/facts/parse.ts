/**
 * Pure parsers for the token-facts refresh. Malformed answers give null,
 * never a made-up value.
 */

const DAY_MS = 86_400_000;
/** CoinGecko's price history starts in 2013; anything before 2009 is not a real market price. */
const EARLIEST_MS = Date.UTC(2009, 0, 1);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * The first day with a positive price in a /coins/{id}/market_chart answer
 * ({ prices: [[ms, price], …] }), as epoch ms, or null.
 */
export function firstPriceAt(body: unknown): number | null {
  const prices = asRecord(body)?.prices;
  if (!Array.isArray(prices)) return null;
  let first: number | null = null;
  for (const point of prices) {
    if (!Array.isArray(point) || point.length < 2) continue;
    const [at, price] = point as unknown[];
    if (typeof at !== "number" || !Number.isFinite(at) || at < EARLIEST_MS) continue;
    if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) continue;
    if (first === null || at < first) first = at;
  }
  return first;
}

export interface HolderCount {
  count: number;
  /** When the source last updated the count (epoch ms), or null. */
  updatedAt: number | null;
}

/** attributes.holders.count from an /onchain/networks/solana/tokens/{mint}/info answer, or null. */
export function holdersFromInfo(body: unknown): HolderCount | null {
  const attributes = asRecord(asRecord(asRecord(body)?.data)?.attributes);
  const holders = asRecord(attributes?.holders);
  const raw = holders?.count;
  const count = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) return null;
  const stamp = typeof holders?.last_updated === "string" ? Date.parse(holders.last_updated) : Number.NaN;
  return { count, updatedAt: Number.isFinite(stamp) ? stamp : null };
}

/** Whole days from `since` (epoch ms) to `asOf` (ISO or epoch ms), or null when either is unknown or in the future. */
export function daysSince(since: number | null, asOf: string | number): number | null {
  if (since === null) return null;
  const end = typeof asOf === "number" ? asOf : Date.parse(asOf);
  if (!Number.isFinite(end) || end < since) return null;
  return Math.floor((end - since) / DAY_MS);
}
