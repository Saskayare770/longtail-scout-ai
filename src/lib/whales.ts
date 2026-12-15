import { WRAPPED_SOL_MINT } from "@/lib/identity";
import { isPegged } from "@/lib/selectors";
import type { DataSourceId, Token } from "@/lib/types";

/**
 * Whale trades: single trades of at least WHALE_MIN_USD in the most traded
 * Solana tokens, read from public on-chain trade data. Pure and client-safe;
 * the parser, store and scheduled refresh live in src/lib/data/whales/.
 *
 * A trade's wallet is the transaction's sender. It can be a bot, a router or
 * an exchange, so it is never presented as a person, and a large trade is
 * never presented as a signal to buy or sell.
 */

/** Smallest trade kept and asked for (USD). */
export const WHALE_MIN_USD = 10_000;
/** How many tokens the feed follows (the most traded by 24h volume). */
export const WHALE_TOKEN_COUNT = 16;
/** The feed's minimum trade sizes (USD); the default is the second. */
export const WHALE_MIN_OPTIONS = [10_000, 50_000, 100_000, 500_000] as const;
export const DEFAULT_WHALE_MIN = 50_000;
/** Row counts the feed answers (the Overview card asks for 5, the page for 300). */
export const WHALE_LIMITS = [5, 100, 300] as const;
export const DEFAULT_WHALE_LIMIT = 100;
/** The feed covers this many hours. */
export const WHALE_WINDOW_HOURS = 24;

export type WhaleSide = "buy" | "sell";
export type WhaleSideFilter = WhaleSide | "all";

export interface WhaleTrade {
  /** Unique per token and trade. */
  id: string;
  /** Transaction signature (base58). */
  txHash: string;
  /** The transaction's sender (base58), or null when the source gave none we can show. Not necessarily a person. */
  wallet: string | null;
  side: WhaleSide;
  volumeUsd: number;
  /** Tokens bought or sold, or null when unknown. */
  tokenAmount: number | null;
  /** Price per token in USD, or null when unknown. */
  priceUsd: number | null;
  /** The pool the trade went through (base58), or null. */
  poolAddress: string | null;
  /** The exchange's short name as the source gives it ("raydium", "orca", …), or null. */
  dex: string | null;
  /** Block time, epoch ms. */
  at: number;
}

export interface WhaleFeedTrade extends WhaleTrade {
  mint: string;
}

/** A followed token, as the feed names it. */
export interface WhaleToken {
  mint: string;
  /** Token page slug. */
  slug: string;
  symbol: string;
  name: string;
  /** Logo URL (allow-listed image hosts only), or null. */
  image: string | null;
}

/** One token's whale buys and sells over the window, at the feed's minimum size. */
export interface WhaleFlow {
  mint: string;
  buyUsd: number;
  sellUsd: number;
  buys: number;
  sells: number;
}

export interface WhaleFeed {
  /** True on the simulated dataset, which has no whale trades (nothing simulated is shown as live). */
  liveOnly: boolean;
  trades: WhaleFeedTrade[];
  /** The followed tokens (most traded first), plus any older one a listed trade belongs to. */
  tokens: WhaleToken[];
  flows: WhaleFlow[];
  /** When the newest check of a followed token ran (epoch ms), or null when none has yet. */
  updatedAt: number | null;
}

export interface WhaleQuery {
  min: (typeof WHALE_MIN_OPTIONS)[number];
  side: WhaleSideFilter;
  mint: string | null;
  limit: (typeof WHALE_LIMITS)[number];
}

const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isAddress(value: string): boolean {
  return BASE58_ADDRESS.test(value);
}

/**
 * The feed's query from URL parameters, or null when a parameter is unknown
 * or out of range (each value comes from a short fixed list, which also
 * bounds how many different answers a shared cache holds).
 */
export function parseWhaleQuery(params: URLSearchParams): WhaleQuery | null {
  for (const key of params.keys()) if (!["source", "min", "side", "mint", "limit"].includes(key)) return null;
  const minText = params.get("min");
  const min = minText === null ? DEFAULT_WHALE_MIN : Number(minText);
  if (!WHALE_MIN_OPTIONS.includes(min as WhaleQuery["min"])) return null;
  const side = params.get("side") ?? "all";
  if (side !== "all" && side !== "buy" && side !== "sell") return null;
  const mint = params.get("mint");
  if (mint !== null && !isAddress(mint)) return null;
  const limitText = params.get("limit");
  const limit = limitText === null ? DEFAULT_WHALE_LIMIT : Number(limitText);
  if (!WHALE_LIMITS.includes(limit as WhaleQuery["limit"])) return null;
  return { min: min as WhaleQuery["min"], side, mint, limit: limit as WhaleQuery["limit"] };
}

/** The feed URL for a source and query (defaults left out, so equal queries share one cached answer). */
export function whaleFeedUrl(source: DataSourceId, query: Partial<WhaleQuery> = {}): string {
  const params = new URLSearchParams({ source });
  if (query.min !== undefined && query.min !== DEFAULT_WHALE_MIN) params.set("min", String(query.min));
  if (query.side && query.side !== "all") params.set("side", query.side);
  if (query.mint) params.set("mint", query.mint);
  if (query.limit !== undefined && query.limit !== DEFAULT_WHALE_LIMIT) params.set("limit", String(query.limit));
  return `/api/whales?${params.toString()}`;
}

export type WhaleCandidate = Pick<Token, "mint" | "slug" | "symbol" | "name" | "image" | "sector" | "metrics">;

/** A followed token as stored: its name and logo plus the 24h Solana DEX volume it was picked by (null when unknown). */
export interface WhalePick extends WhaleToken {
  volume24h: number | null;
}

/** How many tokens the pick asks on-chain volume for (one call). */
export const WHALE_SHORTLIST_SIZE = 50;

/**
 * Sectors left out: stablecoins ("Payments": a large trade is a currency swap) and liquid staking tokens
 * ("LST": staked SOL moved around), whose large trades are routing, not interest in the token.
 */
const SKIPPED_SECTORS: ReadonlySet<Token["sector"]> = new Set<Token["sector"]>(["Payments", "LST"]);

function byNumber(pick: (token: WhaleCandidate) => number | null) {
  return (a: WhaleCandidate, b: WhaleCandidate) => (pick(b) ?? 0) - (pick(a) ?? 0) || a.mint.localeCompare(b.mint);
}

/**
 * The tokens worth asking on-chain volume for: half the most traded (24h volume, which for coins listed on
 * exchanges counts every market and chain) and the rest with the deepest Solana pools, so a bridged coin with
 * a large global volume but little Solana trading does not crowd out Solana's own tokens before the on-chain
 * volume decides. Only real Solana mints with known volume and liquidity; wrapped SOL, pegged tokens and the
 * SKIPPED_SECTORS are left out.
 */
export function whaleShortlist(tokens: readonly WhaleCandidate[], size: number = WHALE_SHORTLIST_SIZE): WhaleCandidate[] {
  const seen = new Set<string>();
  const eligible = tokens.filter((token) => {
    if (!isAddress(token.mint) || token.mint === WRAPPED_SOL_MINT || seen.has(token.mint) || SKIPPED_SECTORS.has(token.sector)) return false;
    const { volume24h, liquidity } = token.metrics;
    if (volume24h === null || !(volume24h > 0) || liquidity === null || !(liquidity > 0) || isPegged(token)) return false;
    seen.add(token.mint);
    return true;
  });
  const chosen = new Map<string, WhaleCandidate>();
  for (const token of [...eligible].sort(byNumber((token) => token.metrics.volume24h)).slice(0, Math.ceil(size / 2))) chosen.set(token.mint, token);
  for (const token of [...eligible].sort(byNumber((token) => token.metrics.liquidity))) {
    if (chosen.size >= size) break;
    chosen.set(token.mint, token);
  }
  return [...chosen.values()];
}

/**
 * The tokens the feed follows: the `count` of the shortlist with the most 24h trading on Solana DEXes
 * (`onchainVolume`, by mint). Tokens without a known on-chain volume come after, deepest pool first; with no
 * on-chain volume at all the pick is by pool depth alone.
 */
export function pickWhaleTokens(
  shortlist: readonly WhaleCandidate[],
  onchainVolume: ReadonlyMap<string, number>,
  count: number = WHALE_TOKEN_COUNT,
): WhalePick[] {
  const volumeOf = (token: WhaleCandidate) => onchainVolume.get(token.mint) ?? null;
  return [...shortlist]
    .sort((a, b) => {
      const va = volumeOf(a);
      const vb = volumeOf(b);
      if ((va === null) !== (vb === null)) return va === null ? 1 : -1;
      return (vb ?? 0) - (va ?? 0) || (b.metrics.liquidity ?? 0) - (a.metrics.liquidity ?? 0) || a.mint.localeCompare(b.mint);
    })
    .slice(0, Math.max(0, count))
    .map((token) => ({ mint: token.mint, slug: token.slug, symbol: token.symbol, name: token.name, image: token.image, volume24h: volumeOf(token) }));
}

/** Net whale flow (buys minus sells, USD). */
export function netFlow(flow: WhaleFlow): number {
  return flow.buyUsd - flow.sellUsd;
}

/** Flows ordered by how much moved (buys plus sells), largest first. */
export function sortFlows(flows: readonly WhaleFlow[]): WhaleFlow[] {
  return [...flows].sort((a, b) => b.buyUsd + b.sellUsd - (a.buyUsd + a.sellUsd) || a.mint.localeCompare(b.mint));
}

/** "$50K+" style label for a minimum size. */
export function minLabel(min: number): string {
  return min >= 1_000_000 ? `$${min / 1_000_000}M+` : `$${min / 1_000}K+`;
}
