import type { WalletLabel } from "@/lib/whale-labels";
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
/** How many tokens the feed follows (the most traded on Solana's exchanges by 24h volume). */
export const WHALE_TOKEN_COUNT = 40;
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
  /** Different wallets that bought and sold (several wallets buying one token is worth more than one wallet buying often). */
  buyers: number;
  sellers: number;
  /** Buys and sells by profitable wallets (isProfitable in src/lib/whale-labels.ts). */
  smartBuyUsd: number;
  smartSellUsd: number;
}

export interface WhaleFeed {
  /** True on the simulated dataset, which has no whale trades (nothing simulated is shown as live). */
  liveOnly: boolean;
  trades: WhaleFeedTrade[];
  /** The followed tokens (most traded first), plus any older one a listed trade belongs to. */
  tokens: WhaleToken[];
  flows: WhaleFlow[];
  /** Labels of the listed trades' wallets (only wallets that have any), with their reasons. */
  labels: Record<string, WalletLabel[]>;
  /** When the newest check of a followed token ran (epoch ms), or null when none has yet. */
  updatedAt: number | null;
}

export interface WhaleQuery {
  min: (typeof WHALE_MIN_OPTIONS)[number];
  side: WhaleSideFilter;
  mint: string | null;
  limit: (typeof WHALE_LIMITS)[number];
  /** Only trades by wallets with realized profit in a followed token's top-trader list. */
  smart: boolean;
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
  for (const key of params.keys()) if (!["source", "min", "side", "mint", "limit", "smart"].includes(key)) return null;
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
  const smart = params.get("smart");
  if (smart !== null && smart !== "1") return null;
  return { min: min as WhaleQuery["min"], side, mint, limit: limit as WhaleQuery["limit"], smart: smart === "1" };
}

/** The feed URL for a source and query (defaults left out, so equal queries share one cached answer). */
export function whaleFeedUrl(source: DataSourceId, query: Partial<WhaleQuery> = {}): string {
  const params = new URLSearchParams({ source });
  if (query.min !== undefined && query.min !== DEFAULT_WHALE_MIN) params.set("min", String(query.min));
  if (query.side && query.side !== "all") params.set("side", query.side);
  if (query.mint) params.set("mint", query.mint);
  if (query.limit !== undefined && query.limit !== DEFAULT_WHALE_LIMIT) params.set("limit", String(query.limit));
  if (query.smart) params.set("smart", "1");
  return `/api/whales?${params.toString()}`;
}

export type WhaleCandidate = Pick<Token, "mint" | "slug" | "symbol" | "name" | "image" | "sector" | "metrics">;

/** A followed token as stored: its name and logo plus the 24h Solana DEX volume it was picked by (null when unknown). */
export interface WhalePick extends WhaleToken {
  volume24h: number | null;
}

/** One side of a Solana pool, as the on-chain pool list names it. */
export interface PoolToken {
  mint: string;
  symbol: string;
  name: string;
  /** Logo URL as the source gives it (filtered to allowed hosts when stored), or null. */
  image: string | null;
  priceUsd: number | null;
  /** The CoinGecko coin id when CoinGecko lists the token, else null. */
  coinId: string | null;
}

/** A Solana pool from the on-chain pool list sorted by 24h volume. */
export interface TopPool {
  volume24h: number | null;
  /** The pool's liquidity (reserve, USD), or null when unknown. */
  liquidityUsd: number | null;
  base: PoolToken;
  quote: PoolToken;
}

/**
 * Sectors left out: stablecoins ("Payments": a large trade is a currency swap) and liquid staking tokens
 * ("LST": staked SOL moved around), whose large trades are routing, not interest in the token.
 */
const SKIPPED_SECTORS: ReadonlySet<Token["sector"]> = new Set<Token["sector"]>(["Payments", "LST"]);

/** Quote and routing assets never followed: wrapped SOL, the main stablecoins and the largest staked-SOL tokens. */
export const WHALE_SKIPPED_MINTS: ReadonlySet<string> = new Set([
  WRAPPED_SOL_MINT,
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
  "HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr", // EURC
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // JitoSOL
  "bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1", // bSOL
  "jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v", // JupSOL
  "5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm", // INF
]);

const STABLE_NAME = /usd|eur|gbp|\bdai\b|stable/i;

/**
 * Pools that count for the pick: at least this much liquidity, and 24h volume at most MAX_POOL_TURNOVER times
 * it. On 2026-12-15 most of Solana's 40 busiest pools by volume were copies of a few new tokens with about $0
 * of liquidity and ~2,000 bot wallets each ($7–32M of volume); real pools had $150K–$14M.
 */
export const MIN_POOL_LIQUIDITY_USD = 100_000;
export const MAX_POOL_TURNOVER = 100;

/** Whether a pool's volume can be believed: enough liquidity for its trading. */
export function isTradablePool(pool: Pick<TopPool, "volume24h" | "liquidityUsd">): boolean {
  const { volume24h, liquidityUsd } = pool;
  if (volume24h === null || !(volume24h > 0) || liquidityUsd === null || liquidityUsd < MIN_POOL_LIQUIDITY_USD) return false;
  return volume24h <= MAX_POOL_TURNOVER * liquidityUsd;
}

/**
 * Whether a pool token is a stablecoin or staked SOL the list does not know: a known routing mint, "USD" in
 * the symbol, a token priced within 3% of $1 whose name says it is a currency, or a "…SOL" token priced like
 * SOL (0.95–2× the SOL price seen in the same pools).
 */
export function isRoutingToken(token: PoolToken, solPrice: number | null): boolean {
  if (WHALE_SKIPPED_MINTS.has(token.mint) || /usd/i.test(token.symbol)) return true;
  const price = token.priceUsd;
  if (price === null) return false;
  if (price > 0.97 && price < 1.03 && (STABLE_NAME.test(token.symbol) || STABLE_NAME.test(token.name))) return true;
  const symbol = token.symbol.trim().toUpperCase();
  return solPrice !== null && symbol !== "SOL" && symbol.endsWith("SOL") && price >= 0.95 * solPrice && price <= 2 * solPrice;
}

/** A token on the live list that is never followed: a stablecoin or staked SOL (by sector), or anything pegged. */
export function isSkippedListed(token: WhaleCandidate): boolean {
  return SKIPPED_SECTORS.has(token.sector) || isPegged(token);
}

/**
 * The tokens the feed follows: the `count` with the most 24h volume across the given Solana pools (a pool's
 * volume counts for each side that is not a quote or routing asset; pools failing isTradablePool count for nothing).
 * Only tokens CoinGecko lists (a coin id, or on the live list) are followed: on 2026-12-15 the busiest pools held
 * unlisted copies ("UGR" four times) and "USD" tokens with no real liquidity and trillion-dollar FDVs. A token on
 * the live list (`known`, by mint) is left out when its sector is skipped or it is pegged, and is named as the
 * list names it (token page slug, logo); any other token is named as the pool list names it, with its mint as the slug.
 */
export function pickFromPools(
  pools: readonly TopPool[],
  known: ReadonlyMap<string, WhaleCandidate> = new Map(),
  count: number = WHALE_TOKEN_COUNT,
): WhalePick[] {
  const sol = pools.flatMap((pool) => [pool.base, pool.quote]).find((token) => token.mint === WRAPPED_SOL_MINT && token.priceUsd !== null);
  const solPrice = sol?.priceUsd ?? null;
  const skipped = (token: PoolToken): boolean => {
    if (!isAddress(token.mint) || WHALE_SKIPPED_MINTS.has(token.mint)) return true;
    const listed = known.get(token.mint);
    return listed ? isSkippedListed(listed) : token.coinId === null || isRoutingToken(token, solPrice);
  };
  const totals = new Map<string, { token: PoolToken; volume: number }>();
  for (const pool of pools) {
    if (!isTradablePool(pool) || pool.volume24h === null) continue;
    const sides = pool.base.mint === pool.quote.mint ? [pool.base] : [pool.base, pool.quote];
    for (const token of sides) {
      if (skipped(token)) continue;
      const entry = totals.get(token.mint);
      if (entry) entry.volume += pool.volume24h;
      else totals.set(token.mint, { token, volume: pool.volume24h });
    }
  }
  return [...totals.values()]
    .sort((a, b) => b.volume - a.volume || a.token.mint.localeCompare(b.token.mint))
    .slice(0, Math.max(0, count))
    .map(({ token, volume }) => {
      const listed = known.get(token.mint);
      return listed
        ? { mint: token.mint, slug: listed.slug, symbol: listed.symbol, name: listed.name, image: listed.image, volume24h: volume }
        : { mint: token.mint, slug: token.mint, symbol: token.symbol, name: token.name, image: token.image, volume24h: volume };
    });
}

/**
 * Tokens followed because accounts get whale alerts for them (switched on from a token page, or on the
 * watchlist of an account with "Tokens on my watchlist" on): at most this many, the most watched first.
 * They take their places among the WHALE_TOKEN_COUNT followed tokens before the pick does, so the
 * number of tokens read, and the credits spent, stay the same.
 */
export const WHALE_WATCH_MAX = 20;

/** What one account with whale alerts on asks to watch: token mints, and its watchlist ids (none when it left the watchlist out). */
export interface WhaleWatcher {
  tokens: Iterable<string>;
  watchIds: Iterable<string>;
}

/** A watched token and how many accounts watch it. */
export interface WatchedMint {
  mint: string;
  users: number;
}

/**
 * The tokens accounts get whale alerts for, the most watched first (then by mint), at most `max`. A
 * watchlist id is a mint or a coin id (`mintOf` gives a coin id's Solana mint, or null when unknown); each
 * account counts once per token. Quote, stable and staked-SOL mints (WHALE_SKIPPED_MINTS) and whatever
 * `skip` refuses are left out: their large trades are routing, not interest in the token.
 */
export function watchedWhaleMints(
  watchers: readonly WhaleWatcher[],
  mintOf: (coinId: string) => string | null,
  skip: (mint: string) => boolean = () => false,
  max: number = WHALE_WATCH_MAX,
): WatchedMint[] {
  const counts = new Map<string, number>();
  for (const watcher of watchers) {
    const mints = new Set<string>();
    for (const mint of watcher.tokens) if (isAddress(mint)) mints.add(mint);
    for (const id of watcher.watchIds) {
      const mint = isAddress(id) ? id : mintOf(id);
      if (mint !== null && isAddress(mint)) mints.add(mint);
    }
    for (const mint of mints) {
      if (!WHALE_SKIPPED_MINTS.has(mint) && !skip(mint)) counts.set(mint, (counts.get(mint) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([mint, users]) => ({ mint, users }))
    .sort((a, b) => b.users - a.users || a.mint.localeCompare(b.mint))
    .slice(0, Math.max(0, max));
}

const MINUTE_MS = 60_000;

/** How often a followed token's trades are read: busy tokens and tokens someone gets whale alerts for most often. */
export const WHALE_INTERVAL_MS = { hot: 10 * MINUTE_MS, warm: 20 * MINUTE_MS, quiet: 60 * MINUTE_MS } as const;
/** Whale trades in the last 24 hours that make a token hot or warm. */
export const HOT_TRADES = 12;
export const WARM_TRADES = 3;
/** Runs come every ~5 minutes: a token due within this much of a run is read in it, not left for the next. */
export const DUE_GRACE_MS = 90_000;

/**
 * A token's reading interval: busy tokens every 10 minutes, warm ones and tokens someone gets whale alerts
 * for (`watched`) at least every 20, quiet ones every 60. Watched tokens are not all made hot: 20 of them
 * every 10 minutes would take more reads than a run's share of the daily cap.
 */
export function whaleInterval(trades24h: number, watched = false): number {
  if (trades24h >= HOT_TRADES) return WHALE_INTERVAL_MS.hot;
  return watched || trades24h >= WARM_TRADES ? WHALE_INTERVAL_MS.warm : WHALE_INTERVAL_MS.quiet;
}

/** A followed token's reading state. */
export interface WhaleSchedule {
  mint: string;
  /** When its trades were last read (epoch ms), or null when never. */
  checkedAt: number | null;
  /** Its stored whale trades of the last 24 hours. */
  trades24h: number;
  watched: boolean;
}

/** The tokens to read now: never read first, then the most overdue for their interval, watched ones first on a tie (at most `limit`). */
export function dueWhaleMints(tokens: readonly WhaleSchedule[], now: number, limit: number): string[] {
  return tokens
    .map((token) => ({
      mint: token.mint,
      watched: token.watched,
      overdue: token.checkedAt === null ? Infinity : (now - token.checkedAt + DUE_GRACE_MS) / whaleInterval(token.trades24h, token.watched),
    }))
    .filter((token) => token.overdue >= 1)
    .sort((a, b) => (a.overdue === b.overdue ? 0 : b.overdue - a.overdue) || Number(b.watched) - Number(a.watched) || a.mint.localeCompare(b.mint))
    .slice(0, Math.max(0, limit))
    .map((token) => token.mint);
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

/** One wallet in a followed token's top-trader list (CoinGecko /top_traders). Money in USD; unknown values are null. */
export interface TopTrader {
  wallet: string;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  buyUsd: number | null;
  sellUsd: number | null;
  buys: number | null;
  sells: number | null;
  /** CoinGecko's name, label and type for the address, when it knows them. */
  name: string | null;
  label: string | null;
  type: string | null;
}

/** One wallet in a followed token's top-holder list (CoinGecko /top_holders). */
export interface TopHolder {
  wallet: string;
  rank: number | null;
  /** Share of the supply (percent). */
  percentage: number | null;
  valueUsd: number | null;
  label: string | null;
}

/** What the Solana blockchain says about a wallet's age (from its newest 1,000 signatures). */
export interface WalletAge {
  /** The first transaction (epoch ms) when every signature fit in one page, else null. */
  firstTxAt: number | null;
  /** The oldest transaction seen (epoch ms), or null. */
  oldestSeenAt: number | null;
}

/** A visitor's full wallet lookup (CoinGecko wallet PnL, balances and trades on Solana). */
export interface WalletLookup {
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  tokenCount: number | null;
  pnlTokens: Array<{ mint: string; symbol: string; name: string; realizedPnl: number | null; unrealizedPnl: number | null; buyUsd: number | null; sellUsd: number | null }>;
  totalValueUsd: number | null;
  holdings: Array<{ mint: string; symbol: string; name: string; valueUsd: number | null; balance: number | null; priceUsd: number | null }>;
  trades: Array<{ txHash: string; at: number; fromMint: string; toMint: string; fromAmount: number | null; toAmount: number | null; volumeUsd: number | null; dex: string | null }>;
  /** When the lookup was made (epoch ms). */
  fetchedAt: number;
}
