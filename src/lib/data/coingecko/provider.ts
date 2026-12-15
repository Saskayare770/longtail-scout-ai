import "server-only";

import { unstable_cache } from "next/cache";
import { after } from "next/server";
import { cache } from "react";
import {
  CoinGeckoError,
  withBudget,
  type BudgetedClient,
  type CoinGeckoClient,
  type CoinGeckoResult,
  type QueryValue,
  type RequestOptions,
} from "@/lib/data/coingecko/client";
import { createFreshAnswers, type FreshAnswers } from "@/lib/data/fresh-answers";
import { coinGeckoPausedFor, guardClient } from "@/lib/data/coingecko/guard";
import {
  coinChartWindows,
  coinDetailFrom,
  isCoinId,
  SECTOR_CATEGORIES,
  sectorMembership,
  solanaMintMap,
  tokenFromMarketCoin,
  pickTopCoins,
} from "@/lib/data/coingecko/coins";
import {
  isSolanaAddress,
  marketChartPoints,
  marketChartWindows,
  sectorFromCategories,
  signalsFrom,
  toToken,
  tokenChartWindows,
  tradesFrom,
} from "@/lib/data/coingecko/derive";
import {
  applyDailyOhlcv,
  applyTokenData,
  applyTokenInfo,
  emptyRisk,
  normalizePoolList,
  riskSummary,
  snapshotFromTokenData,
  type LiveTokenSnapshot,
} from "@/lib/data/coingecko/normalize";
import { DexScreenerError, type DexScreenerClient } from "@/lib/data/dexscreener/client";
import {
  buildListings,
  dedupeLinks,
  dexPairsByToken,
  dexProfilesFrom,
  snapshotFromDexPair,
  type DexPair,
} from "@/lib/data/dexscreener/normalize";
import type { DataProvider, DataStatus, MarketTicker, TokenIdCheck } from "@/lib/data/provider";
import type { SourceStatus, StaleReason } from "@/lib/data/source";
import type { SolanaChain } from "@/lib/data/solana/chain";
import { withChainRisk, withChainSnapshot } from "@/lib/data/solana/apply";
import { daysSince } from "@/lib/data/facts/parse";
import type { TokenFactsMap } from "@/lib/data/facts/reader";
import { longtailHeat } from "@/lib/heat";
import { averageScore, computeScore, riskFor } from "@/lib/score";
import { rotationOf, sumKnown } from "@/lib/selectors";
import type { MarketSnapshot, NewListing, OnchainMint, Sector, Token, TokenLink, TokenProfile, Trade } from "@/lib/types";
import { hashString } from "@/lib/utils";
import { whaleTradesFrom } from "@/lib/data/whales/parse";
import { WHALE_MIN_USD, type WhaleTrade } from "@/lib/whales";

/**
 * Live data provider backed by the CoinGecko Pro API. Server-only.
 *
 * Universe (~3,000 coins + trending on-chain tokens), built at most once every
 * 5 minutes per server process (each build is ~1s of CPU, and the market pages
 * it reads change every 10 minutes) and shared by every request. Only pages
 * that show the list build it; the others read what is already built
 * (peekTokens) or nothing:
 * - 12 pages × 250 of CoinGecko's "Solana Ecosystem" coin list (10-min fetch
 *   cache; a cold build waits at most 20s, slow pages keep filling the cache)
 * - on-chain liquidity for coins with a Solana mint (tokens/multi in stable,
 *   hash-bucketed batches so the 15-min cache survives rank reshuffles)
 * - trending Solana pools for tokens not on the coin index, merged by mint or
 *   CoinGecko id so nothing is counted twice
 * - coin → mint map and sector membership: daily, shared through the Data
 *   Cache (sector category pages each cached on their own), re-read at most
 *   hourly per process with one refresh in flight and a 30-minute backoff
 *   after a failure; when not ready, pages render without them
 *
 * Freshness: every upstream answer carries the time CoinGecko produced it
 * (Date − Age). Next's Data Cache keeps serving an expired entry when its
 * background refresh fails, so market pages older than twice their lifetime
 * mark the data stale ("Live · delayed") instead of plain live.
 *
 * Token pages accept only tracked coin ids or Solana mints that exist; unknown
 * slugs are remembered for 5 minutes and never reach CoinGecko again. Each
 * token page request has a 25s budget with at most one retry per call.
 */

const NETWORK = "solana";
const CATEGORY = "solana-ecosystem";
/** 12 × 250 = the top ~3,000 Solana-ecosystem coins by market cap (owner decision, 2026-12-12; the category holds more, down to a few $K). */
const MARKET_PAGES = 12;
const MULTI_BATCH = 50;
const MINT_BUCKETS = 40;

const TTL = {
  markets: 600,
  pools: 300,
  newPools: 180,
  multi: 3_600,
  info: 3_600,
  coinDetail: 600,
  coinChartShort: 300,
  coinChartLong: 1_800,
  ohlcvHour: 300,
  ohlcvDay: 900,
  // Trades were about half of each token page's credit cost at 120s; the list is a sample, not a live tape.
  trades: 600,
  /** A token page's whale trades (all pools, $10K+): one call per coin per 5 minutes at most. */
  whaleTrades: 300,
  solPrice: 300,
  solChartHourly: 900,
  solChartDaily: 3_600,
  daily: 86_400,
} as const;

/** Market pages older than this (twice their cache lifetime) were served from an expired cache entry whose refresh failed. */
const MARKETS_STALE_MS = 2 * TTL.markets * 1000;
/** Same rule for the SOL price shown in the shell. */
const SOL_PRICE_STALE_MS = 2 * TTL.solPrice * 1000;

/** Overall time a token page (or a research run's token load) may spend on upstream data. */
const PAGE_BUDGET_MS = 25_000;
/** Retries per upstream call inside a page request. */
const PAGE_RETRIES = 1;

const DEADLINE = {
  /** Longest a page render waits for the market pages. */
  markets: 20_000,
  /** Longest a page render waits for liquidity and trending security facts. */
  enrich: 12_000,
  /** Longest a page render waits for the daily maps when they are not cached yet. */
  dailyMaps: 3_000,
  /** Longest a list build or coin page waits for the stored token facts (one database read per 10 minutes). */
  facts: 1_500,
} as const;

/**
 * Stored token facts (listing dates, holder counts; src/lib/data/facts) per
 * provider, keyed by its guarded client. Absent in tests and without a database.
 */
type FactsLoader = () => Promise<TokenFactsMap | null>;
const factsByClient = new WeakMap<CoinGeckoClient, FactsLoader>();

function storedFacts(client: CoinGeckoClient): Promise<TokenFactsMap | null> {
  const load = factsByClient.get(client);
  return load ? within(load(), DEADLINE.facts) : Promise.resolve(null);
}

/** Context fields for a coin from the stored facts: its holder count and its age since the first market price. */
function factsContext(facts: TokenFactsMap | null, id: string, asOf: string): { holders: number | null; ageDays: number | null } {
  const stored = facts?.get(id);
  return { holders: stored?.holders ?? null, ageDays: daysSince(stored?.listedAt ?? null, asOf) };
}

// ---------------------------------------------------------------- process state

/**
 * What this provider remembers between requests, kept once per server process on globalThis. Next bundles
 * the pages and the route handlers separately, so this module is loaded more than once in one process: with
 * module-level state, an Overview visit built the ~3,000-token list for the page and again for its
 * /api/tokens request (each copy also read the daily maps on its own), twice the CPU the host bills.
 */
interface ProviderState {
  /** Parsed answers kept while within their cache lifetime (see freshGet). */
  fresh: FreshAnswers;
  /** One in-flight run per slow loader (see once). */
  inflight: Map<string, Promise<unknown>>;
  mintMapState: DailyState<Record<string, string>>;
  sectorMapState: DailyState<Record<string, Sector>>;
  /** The last list build (see universeForRequest). */
  universeMemo: UniverseMemo | null;
  /**
   * Why the list counts as delayed after its last build: "failed" when the build threw or its market pages
   * stayed old past STALE_GRACE_MS (the cache refresh is failing), "old" when they were old within the grace
   * (an idle spell: nothing failed yet), null when the build was current.
   */
  universeFailure: "failed" | "old" | null;
  universeRetryAt: number;
  universeStaleSince: number | null;
  /** True when the SOL price last shown was older than SOL_PRICE_STALE_MS (see loadMarket). */
  solPriceStale: boolean;
  /** When CoinGecko produced the SOL price last shown (epoch ms), if known. */
  solPriceObservedAt: number | null;
  /** True when the last SOL quote could not be read at all (the top bar shows "—"). */
  solQuoteMissing: boolean;
  listingsMemo: ListingsMemo | null;
  /** The last New feed rebuild failed (the previous feed, if any, is being served). */
  listingsFailing: boolean;
  topCoinsMemo: { at: number; tokens: Token[] } | null;
}

const STATE_KEY = Symbol.for("longtail-scout.provider.state");

function providerState(): ProviderState {
  const holder = globalThis as unknown as Record<symbol, ProviderState | undefined>;
  return (holder[STATE_KEY] ??= {
    fresh: createFreshAnswers(),
    inflight: new Map(),
    mintMapState: dailyState(),
    sectorMapState: dailyState(),
    universeMemo: null,
    universeFailure: null,
    universeRetryAt: 0,
    universeStaleSince: null,
    solPriceStale: false,
    solPriceObservedAt: null,
    solQuoteMissing: false,
    listingsMemo: null,
    listingsFailing: false,
    topCoinsMemo: null,
  });
}

const shared = providerState();

// ---------------------------------------------------------------- helpers

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Runs a request that may fail without breaking the page; failures leave data missing (null). */
async function optional<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof CoinGeckoError) return null;
    throw error;
  }
}

/** A cached answer older than this many cache lifetimes is asked for again (see recentAnswer). */
const STALE_AFTER_TTLS = 2;

/**
 * Next's fetch cache answers an expired entry with the old copy and refreshes it in the background, so the
 * first visit to a coin nobody opened for hours showed hours-old prices (and AI research cited them). When
 * the copy is older than twice its cache lifetime (by `fetchedAt`, when CoinGecko produced it), ask once
 * more without the cache; if that fails (budget, pause, outage), keep the old copy, whose time is shown.
 */
async function recentAnswer<T>(
  client: CoinGeckoClient,
  path: string,
  query: Record<string, QueryValue> | undefined,
  revalidateSeconds: number,
): Promise<CoinGeckoResult<T>> {
  const cached = await client.get<T>(path, query, { revalidateSeconds });
  const age = Date.now() - Date.parse(cached.fetchedAt);
  if (!(age > revalidateSeconds * 1_000 * STALE_AFTER_TTLS)) return cached;
  return (await optional(client.get<T>(path, query, { revalidateSeconds: 0 }))) ?? cached;
}

/**
 * A cached read answered from this process while the copy is within its cache lifetime, counted from when
 * CoinGecko produced it: Next's cache would return that same copy, but each read costs a Data Cache round
 * trip and a JSON parse (see src/lib/data/fresh-answers.ts). For the list build, the New feed and the SOL
 * quote and charts, whose readers never change the parsed answer.
 */
function freshGet<T>(
  client: CoinGeckoClient,
  path: string,
  query: Record<string, QueryValue> | undefined,
  options: RequestOptions & { revalidateSeconds: number },
): Promise<CoinGeckoResult<T>> {
  const key = `${path}?${JSON.stringify(query ?? {})}#${options.revalidateSeconds}`;
  return shared.fresh.get(key, options.revalidateSeconds * 1_000, () => client.get<T>(path, query, options));
}

/** Keeps background work alive after the response (hosts like Vercel may otherwise suspend it). */
function keepAlive(work: Promise<unknown>): void {
  try {
    after(work.then(() => undefined, () => undefined));
  } catch {
    // Outside a request (tests, scripts): the process stays up, nothing to extend.
  }
}

/**
 * Waits at most `ms` for slow, cached work. If it is not ready, the page
 * renders without it (data stays missing) while the work continues — kept
 * alive with after() — and fills the cache for the next request.
 */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  const settled = promise.catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      keepAlive(settled);
      resolve(null);
    }, Math.max(0, ms));
  });
  return Promise.race([settled.finally(() => clearTimeout(timer)), deadline]);
}

/**
 * Shares one in-flight run of a slow loader across concurrent requests, so a
 * cold cache triggers a single batch of API calls instead of one per visitor.
 */
function once<T>(key: string, run: () => Promise<T>): Promise<T> {
  const pending = shared.inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const started = run().finally(() => shared.inflight.delete(key));
  shared.inflight.set(key, started);
  return started;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/**
 * Splits mints into batches whose membership depends only on each mint (a
 * hash bucket), not on market-cap rank, so a batch URL — and its cache entry —
 * changes only when one of its own members enters or leaves.
 */
function stableBatches(mints: readonly string[]): string[][] {
  const buckets = new Map<number, string[]>();
  for (const mint of new Set(mints)) {
    const bucket = hashString(mint) % MINT_BUCKETS;
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), mint]);
  }
  return [...buckets.keys()]
    .sort((a, b) => a - b)
    .flatMap((key) => chunk((buckets.get(key) ?? []).sort(), MULTI_BATCH));
}

/** Slugs CoinGecko does not know, remembered briefly so repeats cost nothing. */
const missingSlugs = new Map<string, number>();
const MISSING_TTL_MS = 5 * 60_000;

function isKnownMissing(slug: string): boolean {
  const expires = missingSlugs.get(slug);
  if (expires === undefined) return false;
  if (expires < Date.now()) {
    missingSlugs.delete(slug);
    return false;
  }
  return true;
}

/** Bounded LRU insert: drops the oldest entries instead of forgetting everything at once. */
function rememberFor(memo: Map<string, number>, key: string, ttlMs: number): void {
  memo.delete(key);
  while (memo.size >= 2_000) {
    const oldest = memo.keys().next().value;
    if (oldest === undefined) break;
    memo.delete(oldest);
  }
  memo.set(key, Date.now() + ttlMs);
}

function rememberMissing(slug: string): void {
  foundMints.delete(slug);
  rememberFor(missingSlugs, slug, MISSING_TTL_MS);
}

/**
 * Untracked mints that were confirmed to exist (a DexScreener pair or a
 * CoinGecko on-chain record), remembered briefly so repeat views skip the
 * lookup budget and the DexScreener check.
 */
const foundMints = new Map<string, number>();
const FOUND_TTL_MS = 10 * 60_000;

function isRecentlyFound(mint: string): boolean {
  const expires = foundMints.get(mint);
  if (expires === undefined) return false;
  if (expires < Date.now()) {
    foundMints.delete(mint);
    return false;
  }
  return true;
}

function rememberFound(mint: string): void {
  rememberFor(foundMints, mint, FOUND_TTL_MS);
}

/**
 * Global cap on lookups of slugs the app does not already track. Each one can
 * cost API credits, and any Solana mint is a valid URL, so a script could
 * otherwise drain the plan. Over the cap the page shows the error screen.
 */
const LOOKUPS_PER_MINUTE = 60;
let lookupWindow = { start: 0, count: 0 };

function takeLookup(): void {
  const now = Date.now();
  if (now - lookupWindow.start >= 60_000) lookupWindow = { start: now, count: 0 };
  lookupWindow.count += 1;
  if (lookupWindow.count > LOOKUPS_PER_MINUTE) {
    throw new CoinGeckoError("rate_limited", "Too many new token lookups right now; try again in a minute");
  }
}

// ---------------------------------------------------------------- upstream health

/** Logs upstream failures (kind + message, never credentials), at most once a minute per message. */
const lastLogged = new Map<string, number>();
function logUpstream(source: string, error: unknown): void {
  const kind = error instanceof CoinGeckoError || error instanceof DexScreenerError ? error.kind : "unexpected";
  const message = error instanceof Error ? error.message : String(error);
  const key = `${source}:${kind}:${message}`;
  const now = Date.now();
  if ((lastLogged.get(key) ?? 0) > now - 60_000) return;
  if (lastLogged.size > 500) lastLogged.clear();
  lastLogged.set(key, now);
  console.warn(`[${source}] ${kind}: ${message}`);
}

/** The CoinGecko pause is shared with exchange rates and alerts (src/lib/data/coingecko/guard.ts). */

type JsonData = { data?: unknown; included?: unknown };

// ---------------------------------------------------------------- daily lookups

/** coinId → Solana mint, from /coins/list (3.8 MB raw — too big for the fetch cache, so only the map is cached). */
function mintMapLoader(client: CoinGeckoClient) {
  return unstable_cache(
    async () => {
      const response = await client.get<unknown>("/coins/list", { include_platform: true }, { revalidateSeconds: 0, timeoutMs: 120_000 });
      const map = solanaMintMap(response.data);
      // Never cache an empty map for a day.
      if (Object.keys(map).length === 0) throw new CoinGeckoError("invalid_response", "CoinGecko coin list had no Solana mints");
      return map;
    },
    ["coingecko:solana-mint-map:v1"],
    { revalidate: TTL.daily },
  );
}

/**
 * Coin ids of one CoinGecko category page, cached on its own for a day, so a
 * retry after a failed page refetches only that page. (Fetches inside
 * unstable_cache bypass the fetch cache, so the page is cached here, ids only.)
 */
function sectorPageLoader(client: CoinGeckoClient) {
  return unstable_cache(
    async (category: string, page: number): Promise<string[]> => {
      const response = await client.get<unknown>(
        "/coins/markets",
        { vs_currency: "usd", category, order: "market_cap_desc", per_page: 250, page, sparkline: false },
        { revalidateSeconds: 0, timeoutMs: 90_000 },
      );
      if (!Array.isArray(response.data)) throw new CoinGeckoError("invalid_response", `Category ${category} page ${page} was not a list`);
      return (response.data as Array<{ id?: unknown } | null>)
        .map((row) => row?.id)
        .filter((id): id is string => typeof id === "string" && isCoinId(id));
    },
    ["coingecko:sector-page:v1"],
    { revalidate: TTL.daily },
  );
}

const SECTOR_JOBS = SECTOR_CATEGORIES.flatMap(([category, sector, pages]) =>
  Array.from({ length: pages }, (_, index) => ({ category, sector, page: index + 1 })),
);

/** coinId → Sector from the category pages. Partial (some pages failed) when `complete` is false. */
async function buildSectorMap(client: CoinGeckoClient): Promise<{ value: Record<string, Sector>; complete: boolean }> {
  const loadPage = sectorPageLoader(client);
  let failed = 0;
  let lastError: unknown = null;
  const results = await mapLimit(SECTOR_JOBS, 4, async ({ category, sector, page }) => {
    try {
      return { sector, body: (await loadPage(category, page)).map((id) => ({ id })) };
    } catch (error) {
      failed += 1;
      lastError = error;
      return { sector, body: [] };
    }
  });
  if (failed === SECTOR_JOBS.length) throw lastError ?? new CoinGeckoError("upstream", "No sector category page could be loaded");
  if (failed > 0) logUpstream("coingecko", new CoinGeckoError("upstream", `Sector map incomplete (${failed} category pages failed)`));
  return { value: sectorMembership(results), complete: failed === 0 };
}

/**
 * Process memo for one daily map. The shared copy lives in the Data Cache;
 * this process re-reads it at most hourly (a read past its day makes Next
 * refresh it in the background), keeps one refresh in flight, and after a
 * failure waits 30 minutes (or until the CoinGecko pause ends) before trying
 * again, instead of starting a refresh on every request.
 */
interface DailyState<T> {
  value: T | null;
  /** False when the last stored value was built with some sources missing. */
  complete: boolean;
  nextCheckAt: number;
  inflight: Promise<T | null> | null;
}

const DAILY_CHECK_MS = 60 * 60_000;
const DAILY_RETRY_MS = 30 * 60_000;

function dailyState<T>(): DailyState<T> {
  return { value: null, complete: false, nextCheckAt: 0, inflight: null };
}

/** When to try again after a failure: right after the shared CoinGecko pause, otherwise in 30 minutes. */
function retryDelay(): number {
  const paused = coinGeckoPausedFor();
  return paused > 0 ? paused + 1_000 : DAILY_RETRY_MS;
}

function readDaily<T>(
  state: DailyState<T>,
  load: () => Promise<{ value: T; complete: boolean }>,
  waitMs: number,
  onStored?: (value: T) => void,
): Promise<T | null> {
  if (!state.inflight && Date.now() >= state.nextCheckAt) {
    state.inflight = load()
      .then(
        ({ value, complete }) => {
          // A partial result never replaces a complete one.
          if (complete || !state.complete || state.value === null) {
            state.value = value;
            state.complete = complete;
            onStored?.(value);
          }
          state.nextCheckAt = Date.now() + (complete ? DAILY_CHECK_MS : retryDelay());
          return state.value;
        },
        (error: unknown) => {
          state.nextCheckAt = Date.now() + retryDelay();
          logUpstream("coingecko", error);
          return state.value;
        },
      )
      .finally(() => {
        state.inflight = null;
      });
  }
  if (state.value !== null) {
    // Serve what this process has; a refresh in flight fills the memo for later requests.
    if (state.inflight) keepAlive(state.inflight);
    return Promise.resolve(state.value);
  }
  return state.inflight ? within(state.inflight, waitMs) : Promise.resolve(null);
}

function dailyMintMap(client: CoinGeckoClient, waitMs: number): Promise<Record<string, string> | null> {
  return readDaily(shared.mintMapState, async () => ({ value: await mintMapLoader(client)(), complete: true }), waitMs, rememberKnown("mintMap"));
}

function dailySectorMap(client: CoinGeckoClient, waitMs: number): Promise<Record<string, Sector> | null> {
  return readDaily(shared.sectorMapState, () => buildSectorMap(client), waitMs);
}

/** Mint → known, for a mint map (built once per map). */
const mintSets = new WeakMap<object, Set<string>>();
function mintSetOf(map: Readonly<Record<string, string>>): Set<string> {
  let set = mintSets.get(map);
  if (!set) {
    set = new Set(Object.values(map));
    mintSets.set(map, set);
  }
  return set;
}

// ---------------------------------------------------------------- known live ids (read-only)

/**
 * What the live data has already loaded, kept on globalThis: background jobs
 * started from src/instrumentation.ts can get their own copy of this module,
 * and must still see what page renders loaded. Filled only as a side effect
 * of normal loading (universe builds, the New feed, the daily mint map).
 */
interface KnownSources {
  universe: readonly Token[] | null;
  listings: readonly NewListing[] | null;
  mintMap: Readonly<Record<string, string>> | null;
  index: { from: readonly unknown[]; coinIds: Set<string>; mints: Set<string> } | null;
}

const KNOWN_KEY = Symbol.for("longtail-scout.provider.known-ids");

function knownSources(): KnownSources {
  const holder = globalThis as unknown as Record<symbol, KnownSources | undefined>;
  return (holder[KNOWN_KEY] ??= { universe: null, listings: null, mintMap: null, index: null });
}

/** Records a freshly loaded source (passes the value through unchanged). */
function rememberKnown<K extends "universe" | "listings" | "mintMap">(key: K) {
  return <T extends NonNullable<KnownSources[K]>>(value: T): T => {
    knownSources()[key] = value;
    return value;
  };
}

/**
 * Read-only known-id check for background jobs (price alerts): is this a coin
 * id (tracked universe or daily Solana mint map) or a Solana mint (universe,
 * New feed or mint map) the live data already knows? Answers only from what
 * this server has in memory and never calls upstream; null while nothing has
 * been loaded yet (then nothing can be confirmed).
 */
/**
 * For background jobs on a server nobody has visited yet (cold start, idle
 * self-hosted server, serverless cron): loads the daily coin→mint map — one
 * /coins/list call per day, shared with the pages (one refresh in flight) — so
 * knownLiveIds() can confirm tracked coins and mints without a full universe
 * build. Waits at most `waitMs`; never throws.
 */
export async function warmKnownLiveIds(client: CoinGeckoClient, waitMs = 20_000): Promise<void> {
  await dailyMintMap(client, waitMs).catch(() => null);
}

/**
 * For background jobs (whale alerts): the Solana mint of a coin id the live
 * data knows (daily mint map, then the tracked universe), from memory only;
 * null when unknown. Never calls upstream.
 */
export function knownMintOf(coinId: string): string | null {
  const sources = knownSources();
  const mapped = sources.mintMap?.[coinId];
  if (typeof mapped === "string" && isSolanaAddress(mapped)) return mapped;
  const token = sources.universe?.find((entry) => entry.id === coinId || entry.coingeckoId === coinId);
  return token?.mint && isSolanaAddress(token.mint) ? token.mint : null;
}

export function knownLiveIds(): ((id: string) => boolean) | null {
  const sources = knownSources();
  if (!sources.universe && !sources.listings && !sources.mintMap) return null;
  const from = [sources.universe, sources.listings, sources.mintMap];
  let index = sources.index;
  if (!index || index.from.some((value, position) => value !== from[position])) {
    const coinIds = new Set<string>();
    const mints = new Set<string>();
    for (const token of sources.universe ?? []) {
      if (isSolanaAddress(token.id)) mints.add(token.id);
      else if (isCoinId(token.id)) coinIds.add(token.id);
      if (token.mint && isSolanaAddress(token.mint)) mints.add(token.mint);
    }
    for (const listing of sources.listings ?? []) if (isSolanaAddress(listing.address)) mints.add(listing.address);
    for (const [coinId, mint] of Object.entries(sources.mintMap ?? {})) {
      coinIds.add(coinId);
      mints.add(mint);
    }
    index = { from, coinIds, mints };
    sources.index = index;
  }
  const { coinIds, mints } = index;
  return (id) => (isSolanaAddress(id) ? mints.has(id) : coinIds.has(id));
}

// ---------------------------------------------------------------- universe

async function loadTrendingSnapshots(client: CoinGeckoClient): Promise<LiveTokenSnapshot[]> {
  const pages = await Promise.all(
    [1, 2].map((page) =>
      optional(
        freshGet<JsonData>(
          client,
          `/onchain/networks/${NETWORK}/trending_pools`,
          { include: "base_token", page },
          { revalidateSeconds: TTL.pools },
        ),
      ),
    ),
  );
  const byAddress = new Map<string, LiveTokenSnapshot>();
  for (const page of pages) {
    if (!page) continue;
    for (const snapshot of normalizePoolList(page.data, page.fetchedAt)) {
      const existing = byAddress.get(snapshot.address);
      if (!existing || (snapshot.metrics.liquidity ?? -1) > (existing.metrics.liquidity ?? -1)) byAddress.set(snapshot.address, snapshot);
    }
  }
  return [...byAddress.values()];
}

/** Token-level on-chain data for many mints; each batch gets the time left until `deadline`, and late ones keep warming the cache. */
async function loadTokenResources(client: CoinGeckoClient, batches: string[][], deadline: number): Promise<Map<string, unknown>> {
  const resources = new Map<string, unknown>();
  await mapLimit(batches, 8, async (addresses) => {
    const response = await within(
      optional(
        freshGet<JsonData>(client, `/onchain/networks/${NETWORK}/tokens/multi/${addresses.join(",")}`, undefined, {
          revalidateSeconds: TTL.multi,
          timeoutMs: 30_000,
        }),
      ),
      deadline - Date.now(),
    );
    const list = Array.isArray(response?.data.data) ? response.data.data : [];
    for (const resource of list) {
      const address = (resource as { attributes?: { address?: unknown } })?.attributes?.address;
      if (typeof address === "string") resources.set(address, resource);
    }
  });
  return resources;
}

/** Holders and security facts for trending tokens (1h cache), each bounded by `deadline`. */
async function loadTrendingInfo(client: CoinGeckoClient, addresses: readonly string[], deadline: number): Promise<Map<string, unknown>> {
  const info = new Map<string, unknown>();
  await mapLimit(addresses, 8, async (address) => {
    const response = await within(
      optional(freshGet<JsonData>(client, `/onchain/networks/${NETWORK}/tokens/${address}/info`, undefined, { revalidateSeconds: TTL.info })),
      deadline - Date.now(),
    );
    if (response) info.set(address, response.data.data);
  });
  return info;
}

function liquidityOf(resource: unknown): number | null {
  const value = (resource as { attributes?: { total_reserve_in_usd?: unknown } } | undefined)?.attributes?.total_reserve_in_usd;
  const parsed = typeof value === "string" || typeof value === "number" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Copies on-chain facts (liquidity, holders, security checks, main pool) from
 * a snapshot onto a coin-index token. Pool age is NOT copied into ageDays: the
 * main pool can be much younger than the token itself (a coin's age comes from
 * its first market price, stored by the token-facts refresh). Holders fall back
 * to the stored daily count.
 */
function mergeOnChain(token: Token, snapshot: LiveTokenSnapshot): Token {
  const summary = riskSummary(snapshot.risk);
  const metrics = {
    ...token.metrics,
    liquidity: snapshot.metrics.liquidity ?? token.metrics.liquidity,
    // The live count when the pool data has one, else the stored daily count.
    holders: snapshot.metrics.holders ?? token.metrics.holders,
    safetyFlags: summary.flags,
  };
  return {
    ...token,
    mint: token.mint || snapshot.address,
    metrics,
    score: computeScore({ ...metrics }, { now: token.score.scoredAt, asOf: token.dataAsOf }),
    risk: riskFor(summary.flags, summary.unknown),
    riskUnknown: summary.unknown,
    riskNotes: summary.reasons,
    pool: snapshot.topPool ? [snapshot.topPool.name, snapshot.topPool.dex].filter(Boolean).join(" · ") : token.pool,
    listedAt: snapshot.topPool?.createdAt ?? token.listedAt,
  };
}

interface UniverseBuild {
  tokens: Token[];
  /** False when a market page or a daily map was missing: sectors/liquidity may be incomplete. */
  complete: boolean;
  /** True when all market pages arrived, i.e. the coin list itself is whole (sectors may still be missing). */
  listComplete: boolean;
  /** When CoinGecko produced the oldest market page that arrived (epoch ms); null without market pages. */
  observedAt: number | null;
}

/** Oldest valid `fetchedAt` among the responses that arrived (epoch ms), or null. */
function oldestObserved(responses: ReadonlyArray<{ fetchedAt: string } | null | undefined>): number | null {
  const times = responses.flatMap((response) => {
    const at = response ? Date.parse(response.fetchedAt) : Number.NaN;
    return Number.isFinite(at) ? [at] : [];
  });
  return times.length > 0 ? Math.min(...times) : null;
}

async function buildUniverse(client: CoinGeckoClient): Promise<UniverseBuild> {
  const marketsBy = Date.now() + DEADLINE.markets;
  const marketPages = Promise.all(
    Array.from({ length: MARKET_PAGES }, (_, index) =>
      optional(
        freshGet<unknown>(
          client,
          "/coins/markets",
          {
            vs_currency: "usd",
            category: CATEGORY,
            order: "market_cap_desc",
            per_page: 250,
            page: index + 1,
            sparkline: true,
            price_change_percentage: "1h,24h,7d",
          },
          { revalidateSeconds: TTL.markets, timeoutMs: 60_000 },
        ),
      ),
    ).map((page) => within(page, marketsBy - Date.now())),
  );
  // Each page has its own deadline, so one slow page no longer discards the others.
  const [pages, trendingOrNull, mintMap, sectorMap, facts] = await Promise.all([
    marketPages,
    within(loadTrendingSnapshots(client), DEADLINE.markets),
    dailyMintMap(client, DEADLINE.dailyMaps),
    dailySectorMap(client, DEADLINE.dailyMaps),
    storedFacts(client),
  ]);
  const trending = trendingOrNull ?? [];

  if (pages.every((page) => page === null) && trending.length === 0) {
    throw new CoinGeckoError("upstream", "CoinGecko returned no market data in time");
  }

  const rows = pages.flatMap((page) => (Array.isArray(page?.data) ? (page.data as unknown[]) : []));
  const fetchedAt = pages.find((page) => page !== null && page !== undefined)?.fetchedAt ?? new Date().toISOString();

  // Liquidity for coins with a known mint + trending tokens, and trending security facts — in parallel, time-boxed.
  const coinMints = mintMap
    ? rows.map((row) => mintMap[String((row as { id?: unknown })?.id ?? "")]).filter((mint): mint is string => typeof mint === "string")
    : [];
  const coinMintSet = new Set(coinMints);
  const trendingOnly = [...new Set(trending.map((snapshot) => snapshot.address))].filter((address) => !coinMintSet.has(address)).sort();
  const deadline = Date.now() + DEADLINE.enrich;
  const [resources, trendingInfo] = await Promise.all([
    loadTokenResources(client, [...stableBatches(coinMints), ...chunk(trendingOnly, MULTI_BATCH)], deadline),
    loadTrendingInfo(client, trending.map((snapshot) => snapshot.address), deadline),
  ]);

  const tokens: Token[] = [];
  const indexById = new Map<string, number>();
  const indexByMint = new Map<string, number>();
  for (const row of rows) {
    const id = String((row as { id?: unknown })?.id ?? "");
    const mint = mintMap?.[id] ?? null;
    const token = tokenFromMarketCoin(row, {
      fetchedAt,
      mint,
      sector: (sectorMap?.[id] as Sector | undefined) ?? null,
      liquidity: mint ? liquidityOf(resources.get(mint)) : null,
      ...factsContext(facts, id, fetchedAt),
      // Written score explanations are most of a list token's cost and no reader of the list gets them.
      explainScore: false,
    });
    if (!token || indexById.has(token.id)) continue;
    indexById.set(token.id, tokens.length);
    if (mint) indexByMint.set(mint, tokens.length);
    tokens.push(token);
  }

  // Trending tokens: merge into the coin-index entry (matched by mint or CoinGecko id), otherwise add.
  for (const raw of trending) {
    let snapshot = applyTokenData(raw, resources.get(raw.address));
    const info = trendingInfo.get(raw.address);
    if (info) snapshot = applyTokenInfo(snapshot, info);
    const coinId = snapshot.profile.coingeckoId;
    const index = indexByMint.get(snapshot.address) ?? (coinId ? indexById.get(coinId) : undefined);
    if (index !== undefined) {
      tokens[index] = mergeOnChain(tokens[index], snapshot);
      indexByMint.set(snapshot.address, index);
    } else if (!indexById.has(snapshot.address)) {
      indexById.set(snapshot.address, tokens.length);
      indexByMint.set(snapshot.address, tokens.length);
      tokens.push(toToken(snapshot));
    }
  }

  const listComplete = pages.every((page) => page !== null);
  return {
    tokens: tokens.sort((a, b) => (b.metrics.volume24h ?? -1) - (a.metrics.volume24h ?? -1)),
    complete: listComplete && mintMap !== null && sectorMap !== null && shared.sectorMapState.complete,
    listComplete,
    observedAt: oldestObserved(pages),
  };
}

/**
 * Last universe build. A complete, current build is reused for 5 minutes; a
 * partial or stale one for 15s (so it fills in soon). If a rebuild fails, the
 * last list is served for at most 15 minutes, with a 30s pause between
 * rebuild attempts, and the shell shows the data as delayed (see getStatus).
 *
 * A build whose market pages are older than MARKETS_STALE_MS is shown as
 * delayed: Next's Data Cache served expired entries (it answers 200 with the
 * old body, so nothing else would notice). Within STALE_GRACE_MS that is an
 * idle cache still refreshing ("old"); past it, the refresh is failing
 * ("failed", with the full retry pause).
 */
interface UniverseMemo {
  value: Token[];
  /** When this process built it. */
  at: number;
  complete: boolean;
  listComplete: boolean;
  /** When CoinGecko produced the oldest market page in it (epoch ms). */
  observedAt: number | null;
  /** The market pages were older than MARKETS_STALE_MS when it was built. */
  stale: boolean;
}

/**
 * A build costs about a second of CPU (the host bills it) and reads market pages that change every 10
 * minutes (TTL.markets), so a complete one is kept for 5: the shown data ages by at most that much more,
 * and the status still turns "delayed" once the pages behind it pass MARKETS_STALE_MS (universeStatus).
 */
const UNIVERSE_FRESH_MS = 5 * 60_000;
const UNIVERSE_PARTIAL_MS = 15_000;
const UNIVERSE_MAX_STALE_MS = 15 * 60_000;
const UNIVERSE_RETRY_MS = 30_000;
/**
 * After an idle spell, Next serves the old cached market pages once and refreshes them in the background,
 * so the first build can be old without anything failing. Old data is still reported (stale), but it is
 * rebuilt sooner and only logged as a failing refresh once it has stayed old for STALE_GRACE_MS.
 */
const UNIVERSE_IDLE_RETRY_MS = 15_000;
const STALE_GRACE_MS = 2 * 60_000;

/**
 * The list load this request started, for the shell's status labels (React cache: one per server render;
 * outside a render, e.g. in route handlers, each call gets a fresh, unused record).
 */
interface RequestListLoad {
  load: Promise<Token[]> | null;
  waiting: Array<(load: Promise<Token[]>) => void>;
}

const requestListLoad = cache((): RequestListLoad => ({ load: null, waiting: [] }));

/** The list for this request (built or reused, see universeForRequest), noted for the shell's status. */
function loadUniverse(client: CoinGeckoClient): Promise<Token[]> {
  const load = universeForRequest(client);
  const request = requestListLoad();
  if (!request.load) {
    request.load = load;
    for (const notify of request.waiting.splice(0)) notify(load);
  }
  return load;
}

/**
 * The list load this request starts within `waitMs` (at once, if it already did), or null when it starts
 * none. Wrapped, so waiting for the start never waits for the load itself.
 */
function listLoadOfRequest(waitMs: number): Promise<{ load: Promise<Token[]> } | null> {
  const request = requestListLoad();
  if (request.load) return Promise.resolve({ load: request.load });
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), waitMs);
    request.waiting.push((load) => {
      clearTimeout(timer);
      resolve({ load });
    });
  });
}

/** True when a list load now would reuse the kept build instead of building (see universeForRequest). */
function universeReusable(now: number): boolean {
  if (!shared.universeMemo) return false;
  const age = now - shared.universeMemo.at;
  if (age < (shared.universeMemo.complete && !shared.universeMemo.stale ? UNIVERSE_FRESH_MS : UNIVERSE_PARTIAL_MS)) return true;
  return now < shared.universeRetryAt && age < UNIVERSE_MAX_STALE_MS;
}

const universeForRequest = cache(async (client: CoinGeckoClient): Promise<Token[]> => {
  if (shared.universeMemo && universeReusable(Date.now())) return shared.universeMemo.value;
  try {
    const built = await once("universe", () => buildUniverse(client));
    const builtAt = Date.now();
    const stale = built.observedAt !== null && builtAt - built.observedAt > MARKETS_STALE_MS;
    shared.universeMemo = {
      value: built.tokens,
      at: builtAt,
      complete: built.complete,
      listComplete: built.listComplete,
      observedAt: built.observedAt,
      stale,
    };
    rememberKnown("universe")(built.tokens);
    shared.universeFailure = null;
    if (stale) {
      shared.universeStaleSince ??= builtAt;
      const persisting = builtAt - shared.universeStaleSince >= STALE_GRACE_MS;
      shared.universeFailure = persisting ? "failed" : "old";
      shared.universeRetryAt = builtAt + (persisting ? UNIVERSE_RETRY_MS : UNIVERSE_IDLE_RETRY_MS);
      if (persisting) {
        const minutes = Math.round((builtAt - (built.observedAt ?? builtAt)) / 60_000);
        logUpstream("coingecko", new CoinGeckoError("upstream", `Market list is ${minutes} min old: the cache refresh is failing`));
      }
    } else {
      shared.universeStaleSince = null;
    }
    return built.tokens;
  } catch (error) {
    shared.universeFailure = "failed";
    shared.universeRetryAt = Date.now() + UNIVERSE_RETRY_MS;
    logUpstream("coingecko", error);
    if (shared.universeMemo && Date.now() - shared.universeMemo.at < UNIVERSE_MAX_STALE_MS) return shared.universeMemo.value;
    throw error;
  }
});

/**
 * The list this process built last, without building one: null when it has none or it is older than
 * UNIVERSE_MAX_STALE_MS (a page that only borrows it, such as a token page's peers, never shows older prices).
 */
function peekUniverse(): Token[] | null {
  if (!shared.universeMemo || Date.now() - shared.universeMemo.at >= UNIVERSE_MAX_STALE_MS) return null;
  return shared.universeMemo.value;
}

const isoOrNull = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/**
 * Why the shown data counts as delayed, most serious first, with the time of the data the reason is about:
 * a failing refresh, then old list data (nothing failed), then an old SOL price. Null when it is current.
 */
function delayOf(
  failure: "failed" | "old" | null,
  listOld: boolean,
  listAsOf: string | null,
): { staleReason: StaleReason; staleAsOf: string | null } | null {
  if (failure === "failed") return { staleReason: "refresh_failed", staleAsOf: listAsOf };
  if (failure === "old" || listOld) return { staleReason: "old_data", staleAsOf: listAsOf };
  if (shared.solPriceStale) return { staleReason: "old_sol_price", staleAsOf: isoOrNull(shared.solPriceObservedAt) };
  return null;
}

/** The status fields for a delay (or none). */
function staleFields(delay: ReturnType<typeof delayOf>): Pick<DataStatus, "stale" | "staleReason" | "staleAsOf"> {
  return { stale: delay !== null, staleReason: delay?.staleReason ?? null, staleAsOf: delay?.staleAsOf ?? null };
}

/** What the shell should say about the live data right now. */
function universeStatus(): DataStatus {
  if (!shared.universeMemo) return { ...staleFields(delayOf(shared.universeFailure, false, null)), partial: false, asOf: null };
  // A kept build ages: once the market pages behind it pass MARKETS_STALE_MS, it is shown as delayed.
  const aged = shared.universeMemo.observedAt !== null && Date.now() - shared.universeMemo.observedAt > MARKETS_STALE_MS;
  const asOf = new Date(shared.universeMemo.observedAt ?? shared.universeMemo.at).toISOString();
  return { ...staleFields(delayOf(shared.universeFailure, aged, asOf)), partial: !shared.universeMemo.complete, asOf };
}

/** The shell's fields for a status of the list. */
function shellFields(status: DataStatus): SourceStatus {
  return { error: null, stale: status.stale, partial: status.partial, staleReason: status.staleReason, staleAsOf: status.staleAsOf };
}

/**
 * The shell's status labels (call this once the layout's own loads are done). While the kept build is
 * reused, they report on it at once. Otherwise a page that shows the list starts loading it alongside the
 * layout: the labels wait for that load and report on it. A page that shows no list (token pages,
 * settings, sign-in…) starts none within `waitMs`, and no list is built for it: the labels report what
 * the page does show (the SOL quote) and whether the live source is failing. Rejects when this
 * request's list load failed.
 */
async function shellStatus(waitMs: number): Promise<SourceStatus> {
  // While the kept build would be reused, a list page shows exactly that build: report on it without
  // waiting to learn whether this page loads the list (pages without it then say what the kept list says).
  if (!requestListLoad().load && universeReusable(Date.now())) return shellFields(universeStatus());
  const started = await listLoadOfRequest(waitMs);
  if (started) {
    await started.load;
    return shellFields(universeStatus());
  }
  // This page shows no list: only a failing source counts (old list data it does not show does not), plus
  // the SOL price it does show. No time for a failure: the page's own figures come from other calls.
  const delay = delayOf(shared.universeFailure === "failed" ? "failed" : null, false, null);
  return { error: shared.solQuoteMissing ? "unavailable" : null, ...staleFields(delay), partial: false };
}

// ---------------------------------------------------------------- token pages

/**
 * The budgeted client for this request: one per request (React cache), so
 * generateMetadata, the page and its trades share one 25s deadline and the
 * request-scoped caches below (keyed by this client) dedupe between them.
 * Outside a React request (route handlers) each call gets its own budget.
 */
const pageClientFor = cache(
  (client: CoinGeckoClient): BudgetedClient => withBudget(client, Date.now() + PAGE_BUDGET_MS, PAGE_RETRIES),
);

/** Milliseconds left in a page budget (never negative). */
function timeLeft(page: BudgetedClient): number {
  return Math.max(0, page.deadline - Date.now());
}

/** Longest a token page waits for the mint account from the Solana RPC (it is optional). */
const CHAIN_WAIT_MS = 4_000;

/** The mint account read from the blockchain, within the page budget; null without a chain reader or an answer. */
function chainMint(chain: SolanaChain | null, mint: string, page: BudgetedClient): Promise<OnchainMint | null> {
  if (!chain || !mint) return Promise.resolve(null);
  return within(chain.mint(mint), Math.min(CHAIN_WAIT_MS, timeLeft(page)));
}

/** On-chain snapshot for a mint. Null when CoinGecko does not know it. */
const loadTokenSnapshot = cache(async (client: CoinGeckoClient, address: string): Promise<LiveTokenSnapshot | null> => {
  if (!isSolanaAddress(address)) return null;
  try {
    const response = await recentAnswer<JsonData>(
      client,
      `/onchain/networks/${NETWORK}/tokens/${address}`,
      { include: "top_pools" },
      TTL.pools,
    );
    return snapshotFromTokenData(response.data, response.fetchedAt);
  } catch (error) {
    if (error instanceof CoinGeckoError && (error.kind === "not_found" || error.kind === "bad_request")) return null;
    throw error;
  }
});

/** Snapshot + holders/security facts. The snapshot comes first, so unknown mints cost one call. */
async function loadOnChainFacts(client: CoinGeckoClient, address: string): Promise<LiveTokenSnapshot | null> {
  const snapshot = await optional(loadTokenSnapshot(client, address));
  if (!snapshot) return null;
  const info = await optional(
    client.get<JsonData>(`/onchain/networks/${NETWORK}/tokens/${address}/info`, undefined, { revalidateSeconds: TTL.info }),
  );
  return info ? applyTokenInfo(snapshot, info.data.data) : snapshot;
}

/** A coin page: `page` (budgeted) for this coin's own calls, `client` for the shared daily sector map. */
async function loadCoinDetail(client: CoinGeckoClient, page: BudgetedClient, id: string, chain: SolanaChain | null): Promise<Token | null> {
  let detailResponse;
  try {
    detailResponse = await recentAnswer<unknown>(
      page,
      `/coins/${id}`,
      { localization: false, tickers: false, market_data: true, community_data: false, developer_data: false, sparkline: false },
      TTL.coinDetail,
    );
  } catch (error) {
    if (error instanceof CoinGeckoError && (error.kind === "not_found" || error.kind === "bad_request")) return null;
    throw error;
  }
  const detail = coinDetailFrom(detailResponse.data);
  if (!detail) return null;

  const chartPath = `/coins/${id}/market_chart`;
  // No separate 1-day request: coinChartWindows takes the 24H window from the 7-day hourly series.
  const [day7, day90, onChain, sectorMap, mintAccount, facts] = await Promise.all([
    optional(recentAnswer<unknown>(page, chartPath, { vs_currency: "usd", days: 7 }, TTL.coinChartShort)),
    optional(page.get<unknown>(chartPath, { vs_currency: "usd", days: 90, interval: "daily" }, { revalidateSeconds: TTL.coinChartLong })),
    detail.mint ? loadOnChainFacts(page, detail.mint) : Promise.resolve(null),
    dailySectorMap(client, Math.min(1_500, timeLeft(page))),
    chainMint(chain, detail.mint ?? "", page),
    storedFacts(client),
  ]);

  // Sector before building the token, so its accent matches.
  const sector: Sector = (sectorMap?.[id] as Sector | undefined) ?? sectorFromCategories(detail.profile.categories);
  let token = tokenFromMarketCoin(detail.marketRow, {
    fetchedAt: detailResponse.fetchedAt,
    mint: detail.mint,
    sector,
    liquidity: onChain?.metrics.liquidity ?? null,
    ...factsContext(facts, id, detailResponse.fetchedAt),
  });
  if (!token) return null;
  if (onChain) {
    token = mergeOnChain(token, withChainSnapshot(onChain, mintAccount));
  } else if (mintAccount) {
    // No pool data, but the blockchain still answered for the authorities and extensions.
    const summary = riskSummary(withChainRisk(emptyRisk(), mintAccount));
    token = {
      ...token,
      metrics: { ...token.metrics, safetyFlags: summary.flags },
      risk: riskFor(summary.flags, summary.unknown),
      riskUnknown: summary.unknown,
      riskNotes: ["Pool data for this mint could not be loaded, so holder and honeypot checks did not run", ...summary.reasons],
    };
  } else {
    token = {
      ...token,
      riskNotes: [
        detail.mint
          ? "On-chain data for this mint could not be loaded, so security checks did not run"
          : "No Solana mint on record, so on-chain security checks could not run",
      ],
    };
  }
  return {
    ...token,
    onchain: mintAccount ?? undefined,
    otherContract: detail.otherContract,
    tags: detail.profile.categories.slice(0, 4),
    description: detail.profile.description ?? "",
    profile: detail.profile,
    chart: coinChartWindows(null, day7?.data, day90?.data),
  };
}

const loadTokenDetail = cache(async (client: CoinGeckoClient, dex: DexScreenerClient, chain: SolanaChain | null, slug: string): Promise<Token | null> => {
  if (isKnownMissing(slug)) return null;
  const page = pageClientFor(client);

  if (isCoinId(slug)) {
    // Only coins the app tracks (or Solana coins in the daily mint map) reach CoinGecko.
    // Shared lookups are awaited only within the page budget; they keep loading for later requests.
    // The daily mint map (or a list already built) knows nearly every tracked coin, so a token page builds
    // the ~3,000-token list (about a second of CPU) only for a coin neither of them knows.
    const firstMap = await dailyMintMap(client, Math.min(DEADLINE.dailyMaps, timeLeft(page)));
    const inBuiltList = Boolean(shared.universeMemo?.value.some((token) => token.slug === slug));
    if (!inBuiltList && !firstMap?.[slug]) {
      const [universe, map] = await Promise.all([
        within(loadUniverse(client), timeLeft(page)),
        // On a cold start the mint map may need longer than the page's usual 3s; wait for it before deciding.
        firstMap ? Promise.resolve(firstMap) : dailyMintMap(client, Math.min(10_000, timeLeft(page))),
      ]);
      const known = Boolean(universe?.some((token) => token.slug === slug)) || Boolean(map?.[slug]);
      if (!known) {
        // Only a complete answer from both lookups proves the slug is not a tracked coin. While either is
        // missing (outage, cold start), show the error page instead of caching a false "not found".
        if (universe !== null && shared.universeMemo?.listComplete === true && map !== null) {
          rememberMissing(slug);
          return null;
        }
        throw new CoinGeckoError("upstream", "The token list is still loading; try again in a moment");
      }
    }
    const token = await loadCoinDetail(client, page, slug, chain);
    if (!token) rememberMissing(slug);
    return token;
  }

  if (!isSolanaAddress(slug)) return null;
  if (!isRecentlyFound(slug) && !(await isTrackedMint(client, slug, timeLeft(page)))) {
    // Any base58 string is a valid URL, so untracked mints are budgeted and checked on the free
    // DexScreener API first. CoinGecko is only asked about mints that actually trade somewhere.
    takeLookup();
    const check = await checkDexPair(dex, slug);
    if (!check.pair) {
      if (check.answered) rememberMissing(slug);
      return null;
    }
    rememberFound(slug);
  }
  // Transient CoinGecko errors propagate (error page) instead of being cached as "not found".
  // The mint account is read from the blockchain at the same time (never fails: null without an answer).
  const [snapshot, mintAccount] = await Promise.all([loadTokenSnapshot(page, slug), chainMint(chain, slug, page)]);
  if (!snapshot) return loadDexOnlyToken(dex, slug, mintAccount);
  rememberFound(slug);
  const info = await optional(
    page.get<JsonData>(`/onchain/networks/${NETWORK}/tokens/${slug}/info`, undefined, { revalidateSeconds: TTL.info }),
  );
  const facts = withChainSnapshot(info ? applyTokenInfo(snapshot, info.data.data) : snapshot, mintAccount);
  const base = `/onchain/networks/${NETWORK}/tokens/${slug}`;
  const [daily, hourly, pair] = await Promise.all([
    optional(page.get<unknown>(`${base}/ohlcv/day`, { limit: 90 }, { revalidateSeconds: TTL.ohlcvDay })),
    optional(page.get<unknown>(`${base}/ohlcv/hour`, { limit: 168 }, { revalidateSeconds: TTL.ohlcvHour })),
    // Optional extras: the page never waits more than 2s for DexScreener.
    within(loadDexPair(dex, slug), Math.min(2_000, timeLeft(page))),
  ]);
  const enriched = daily ? applyDailyOhlcv(facts, daily.data) : facts;
  const token = toToken(enriched);
  return {
    ...token,
    onchain: mintAccount ?? undefined,
    image: token.image ?? pair?.imageUrl ?? null,
    profile: linksOnlyProfile(
      [
        ...(pair?.links ?? []),
        { label: "Chart", url: pair?.url ?? `https://dexscreener.com/solana/${slug}` },
        { label: "Solscan", url: `https://solscan.io/token/${slug}` },
      ],
      enriched.profile.categories,
      enriched.profile.description,
      mintAccount?.supply ?? null,
    ),
    chart: tokenChartWindows(daily?.data, hourly?.data),
  };
});

/**
 * True when the app already knows this mint (new-listings feed, the list already built, or the daily mint
 * map); waits at most `waitMs`. Never builds the list: a mint none of these knows takes the budgeted
 * DexScreener check instead (crawlers open many token pages, and each build is about a second of CPU).
 */
async function isTrackedMint(client: CoinGeckoClient, mint: string, waitMs: number): Promise<boolean> {
  if (shared.listingsMemo?.value.some((listing) => listing.address === mint)) return true;
  if (shared.universeMemo?.value.some((token) => token.mint === mint || token.id === mint)) return true;
  const mintMap = await dailyMintMap(client, Math.min(DEADLINE.dailyMaps, waitMs));
  return mintMap ? mintSetOf(mintMap).has(mint) : false;
}

/**
 * Cheap check before work is reserved (AI research): is each id one the live
 * data already knows? Uses only the shared lookups (token list, daily mint
 * map, New feed, recently confirmed mints) — never a per-token upstream call.
 * A mint none of them knows is "unverified": it may be minutes old.
 */
async function checkTokenIds(client: CoinGeckoClient, ids: readonly string[], waitMs = 5_000): Promise<TokenIdCheck[]> {
  const valid = ids.map((id) => (isCoinId(id) || isSolanaAddress(id)) && !isKnownMissing(id));
  if (!valid.some(Boolean)) return ids.map(() => "unknown");
  const [universe, mintMap] = await Promise.all([
    shared.universeMemo?.value ?? within(loadUniverse(client), waitMs),
    dailyMintMap(client, waitMs),
  ]);
  const listed = new Set<string>();
  for (const token of universe ?? []) {
    listed.add(token.id);
    listed.add(token.slug);
    if (token.mint) listed.add(token.mint);
  }
  return ids.map((id, index): TokenIdCheck => {
    if (!valid[index]) return "unknown";
    if (listed.has(id)) return "known";
    if (isSolanaAddress(id)) {
      const known =
        isRecentlyFound(id) || Boolean(shared.listingsMemo?.value.some((listing) => listing.address === id)) || Boolean(mintMap && mintSetOf(mintMap).has(id));
      return known ? "known" : "unverified";
    }
    if (mintMap?.[id]) return "known";
    // Only a complete answer from both lookups proves a coin id is not tracked.
    return universe && shared.universeMemo?.listComplete && mintMap ? "unknown" : "unverified";
  });
}

/** DexScreener pair for a mint (4s at most). `answered` is false when DexScreener failed or was slow. */
async function checkDexPair(
  dex: DexScreenerClient,
  mint: string,
): Promise<{ answered: boolean; pair: DexPair | null; fetchedAt: string | null }> {
  const result = await within(
    optionalDex(dex.get<unknown>(`/tokens/v1/solana/${mint}`, { revalidateSeconds: DEX.pairs })).then((response) =>
      response ? { answered: true, pair: dexPairsByToken(response.data).get(mint) ?? null, fetchedAt: response.fetchedAt } : null,
    ),
    4_000,
  );
  return result ?? { answered: false, pair: null, fetchedAt: null };
}

/**
 * A mint CoinGecko has not indexed yet (common for tokens minutes old): built
 * from its DexScreener pair, labelled as DexScreener data, with every security
 * check left unknown. Remembered as missing only when DexScreener answered and
 * had no pair either.
 */
async function loadDexOnlyToken(dex: DexScreenerClient, mint: string, mintAccount: OnchainMint | null): Promise<Token | null> {
  const pair = await checkDexPair(dex, mint);
  if (!pair.pair) {
    if (pair.answered) rememberMissing(mint);
    return null;
  }
  rememberFound(mint);
  const token = toToken(withChainSnapshot(snapshotFromDexPair(pair.pair, pair.fetchedAt ?? new Date().toISOString()), mintAccount));
  return {
    ...token,
    dataProvider: "dexscreener",
    onchain: mintAccount ?? undefined,
    riskNotes: [
      mintAccount
        ? "This token isn't in the main market index yet, so holder and honeypot checks could not run"
        : "This token isn't in the main market index yet, so holder and security checks could not run",
      ...token.riskNotes,
    ],
    profile: linksOnlyProfile(
      [
        ...pair.pair.links,
        { label: "Chart", url: pair.pair.url ?? `https://dexscreener.com/solana/${mint}` },
        { label: "Solscan", url: `https://solscan.io/token/${mint}` },
      ],
      [],
      null,
      mintAccount?.supply ?? null,
    ),
    chart: {},
  };
}

/** About-card profile for on-chain tokens: links and categories only; CoinGecko-index facts stay unknown. */
function linksOnlyProfile(links: TokenLink[], categories: string[], description: string | null, totalSupply: number | null = null): TokenProfile {
  return {
    description,
    linksSource: "dexscreener",
    links: dedupeLinks(links, 8),
    categories: categories.slice(0, 8),
    ath: null,
    athDate: null,
    athChangePct: null,
    atl: null,
    atlDate: null,
    circulatingSupply: null,
    // On-chain supply (minted minus burned) when the mint account was read.
    totalSupply,
    maxSupply: null,
    change30d: null,
    change1y: null,
    genesisDate: null,
  };
}

// ---------------------------------------------------------------- DexScreener

const DEX = { profiles: 120, pairs: 60, batch: 30 } as const;
const NEW_POOL_PAGES = 3;

/** Like optional(), for DexScreener: failures leave data missing instead of breaking the page. */
async function optionalDex<T>(request: Promise<T>): Promise<T | null> {
  try {
    return await request;
  } catch (error) {
    if (error instanceof DexScreenerError) return null;
    throw error;
  }
}

async function loadDexPair(dex: DexScreenerClient, mint: string): Promise<DexPair | null> {
  if (!isSolanaAddress(mint)) return null;
  const response = await optionalDex(dex.get<unknown>(`/tokens/v1/solana/${mint}`, { revalidateSeconds: DEX.pairs }));
  return response ? (dexPairsByToken(response.data).get(mint) ?? null) : null;
}

/**
 * DexScreener pair data for many mints, 30 per call. Nothing is sent after
 * `deadline`, and a batch only fills mints it asked about, keeping each
 * token's most liquid pair across batches.
 */
async function loadDexPairs(dex: DexScreenerClient, addresses: readonly string[], deadline: number): Promise<Map<string, DexPair>> {
  const pairs = new Map<string, DexPair>();
  const valid = [...new Set(addresses)].filter(isSolanaAddress).sort();
  await mapLimit(chunk(valid, DEX.batch), 3, async (batch) => {
    if (deadline - Date.now() <= 0) return;
    const asked = new Set(batch);
    // Batches change with every feed rebuild, so caching them would only fill the Data Cache.
    const response = await within(
      optionalDex(dex.get<unknown>(`/tokens/v1/solana/${batch.join(",")}`, { revalidateSeconds: 0 })),
      deadline - Date.now(),
    );
    if (!response) return;
    for (const [address, pair] of dexPairsByToken(response.data)) {
      if (!asked.has(address)) continue;
      const known = pairs.get(address);
      if (!known || (pair.liquidityUsd ?? -1) > (known.liquidityUsd ?? -1)) pairs.set(address, pair);
    }
  });
  return pairs;
}

/** Longest the first stage (new pools + DexScreener lists) may take; the whole build ends ~9s in. */
const LISTINGS_DEADLINE = { sources: 5_000, total: 9_000 } as const;

interface ListingsBuild {
  listings: NewListing[];
  /** A pool page or DexScreener list was missing (failed or late). */
  partial: boolean;
  /** When the oldest source that arrived was produced upstream (epoch ms), or null. */
  observedAt: number | null;
}

async function buildNewListings(client: CoinGeckoClient, dex: DexScreenerClient): Promise<ListingsBuild> {
  const start = Date.now();
  const sourcesBy = start + LISTINGS_DEADLINE.sources;
  // Late sources count as missing; their requests keep running and warm the fetch cache.
  const bounded = <T,>(request: Promise<T>) => within(request, sourcesBy - Date.now());
  const [poolPages, profiles, boosts, takeovers] = await Promise.all([
    Promise.all(
      Array.from({ length: NEW_POOL_PAGES }, (_, index) =>
        bounded(
          freshGet<JsonData>(
            client,
            `/onchain/networks/${NETWORK}/new_pools`,
            { include: "base_token", page: index + 1 },
            { revalidateSeconds: TTL.newPools },
          ),
        ),
      ),
    ),
    bounded(dex.get<unknown>("/token-profiles/latest/v1", { revalidateSeconds: DEX.profiles })),
    bounded(dex.get<unknown>("/token-boosts/latest/v1", { revalidateSeconds: DEX.profiles })),
    bounded(dex.get<unknown>("/community-takeovers/latest/v1", { revalidateSeconds: DEX.profiles })),
  ]);
  if (poolPages.every((page) => page === null) && !profiles && !boosts && !takeovers) {
    throw new CoinGeckoError("upstream", "No new-listing source responded");
  }
  const newPools = poolPages.flatMap((page) => (page ? normalizePoolList(page.data, page.fetchedAt) : []));
  const dexProfiles = [
    ...dexProfilesFrom(profiles?.data, "profile"),
    ...dexProfilesFrom(boosts?.data, "boosted"),
    ...dexProfilesFrom(takeovers?.data, "takeover"),
  ];
  const fetchedAt =
    poolPages.find((page) => page !== null)?.fetchedAt ??
    profiles?.fetchedAt ??
    boosts?.fetchedAt ??
    takeovers?.fetchedAt ??
    new Date().toISOString();
  const pairs = await loadDexPairs(
    dex,
    [...newPools.map((snapshot) => snapshot.address), ...dexProfiles.map((profile) => profile.address)],
    start + LISTINGS_DEADLINE.total,
  );
  return {
    listings: buildListings({ newPools, profiles: dexProfiles, pairs, fetchedAt }),
    partial: poolPages.some((page) => page === null) || !profiles || !boosts || !takeovers,
    observedAt: oldestObserved([...poolPages, profiles, boosts, takeovers]),
  };
}

interface ListingsMemo {
  value: NewListing[];
  /** When this process built it. */
  at: number;
  /** When the oldest source in it was produced upstream (epoch ms). */
  observedAt: number | null;
  partial: boolean;
}

/** Served as-is for a minute, then served while a rebuild runs in the background, for at most 10 minutes. */
const LISTINGS_FRESH_MS = 60_000;
const LISTINGS_MAX_STALE_MS = 10 * 60_000;
/** Feed data older than this (twice the new-pools cache lifetime) is shown as delayed. */
const LISTINGS_STALE_MS = 2 * TTL.newPools * 1000;

function refreshListings(client: CoinGeckoClient, dex: DexScreenerClient): Promise<NewListing[]> {
  return once("new-listings", async () => {
    try {
      const built = await buildNewListings(client, dex);
      shared.listingsMemo = { value: built.listings, at: Date.now(), observedAt: built.observedAt, partial: built.partial };
      shared.listingsFailing = false;
      rememberKnown("listings")(built.listings);
      return built.listings;
    } catch (error) {
      shared.listingsFailing = true;
      throw error;
    }
  });
}

/** Freshness of the New feed: stale when the last rebuild failed or the shown data is old, partial when a source was missing. */
function listingsStatus(): DataStatus {
  const failed = { stale: true, staleReason: "refresh_failed" as const };
  if (!shared.listingsMemo) {
    return { ...(shared.listingsFailing ? failed : { stale: false, staleReason: null }), staleAsOf: null, partial: false, asOf: null };
  }
  const observed = shared.listingsMemo.observedAt ?? shared.listingsMemo.at;
  const asOf = new Date(observed).toISOString();
  // A failed rebuild first; else a feed that is only old (a background refresh still running) is called old.
  const delay = shared.listingsFailing ? failed : Date.now() - observed > LISTINGS_STALE_MS ? { stale: true, staleReason: "old_data" as const } : null;
  return { ...(delay ?? { stale: false, staleReason: null }), staleAsOf: delay ? asOf : null, partial: shared.listingsMemo.partial, asOf };
}

const loadNewListings = cache(async (client: CoinGeckoClient, dex: DexScreenerClient): Promise<NewListing[]> => {
  const age = shared.listingsMemo ? Date.now() - shared.listingsMemo.at : Infinity;
  if (shared.listingsMemo && age < LISTINGS_FRESH_MS) return shared.listingsMemo.value;
  if (shared.listingsMemo && age < LISTINGS_MAX_STALE_MS) {
    // Stale-while-revalidate: only a cold start (or a long outage) makes a visitor wait.
    keepAlive(refreshListings(client, dex));
    return shared.listingsMemo.value;
  }
  return refreshListings(client, dex);
});

async function loadTrades(client: CoinGeckoClient, dex: DexScreenerClient, chain: SolanaChain | null, slug: string): Promise<Trade[]> {
  // Same request-scoped cache as the page's getToken, so this adds no calls; unknown slugs stop here.
  const token = await optional(loadTokenDetail(client, dex, chain, slug));
  if (!token || token.dataProvider === "dexscreener") return [];
  const mint = token.mint || null;
  if (!mint) return [];
  // The page's budgeted client: same snapshot cache entry as the token load, same deadline.
  const page = pageClientFor(client);
  const snapshot = await optional(loadTokenSnapshot(page, mint));
  const pool = snapshot?.topPool?.address;
  if (!pool) return [];
  const response = await optional(
    page.get<unknown>(`/onchain/networks/${NETWORK}/pools/${pool}/trades`, undefined, { revalidateSeconds: TTL.trades }),
  );
  return response ? tradesFrom(response.data, mint) : [];
}

/** Whale trades shown on a token page: the newest this many. */
const PAGE_WHALE_TRADES = 50;

/**
 * The token's trades of at least WHALE_MIN_USD over the last day, across all its pools (one call, cached
 * TTL.whaleTrades; a copy older than twice that is asked for again, so a coin nobody opened for hours does
 * not show hours-old trades as the newest). Not for tokens CoinGecko has not indexed.
 */
async function loadWhaleTrades(client: CoinGeckoClient, dex: DexScreenerClient, chain: SolanaChain | null, slug: string): Promise<WhaleTrade[]> {
  // Same request-scoped cache as the page's getToken, so this adds no calls; unknown slugs stop here.
  const token = await optional(loadTokenDetail(client, dex, chain, slug));
  if (!token || token.dataProvider === "dexscreener") return [];
  const mint = token.mint || null;
  if (!mint || !isSolanaAddress(mint)) return [];
  const response = await optional(
    recentAnswer<unknown>(
      pageClientFor(client),
      `/onchain/networks/${NETWORK}/tokens/${mint}/trades`,
      { trade_volume_in_usd_greater_than: WHALE_MIN_USD },
      TTL.whaleTrades,
    ),
  );
  return response ? whaleTradesFrom(response.data, mint, WHALE_MIN_USD).slice(0, PAGE_WHALE_TRADES) : [];
}

// ---------------------------------------------------------------- market

/** The SOL quote (cached TTL.solPrice); null when it could not be read. */
function solQuote(client: CoinGeckoClient) {
  return optional(
    freshGet<{ solana?: { usd?: unknown; usd_24h_change?: unknown } }>(
      client,
      "/simple/price",
      { ids: "solana", vs_currencies: "usd", include_24hr_change: true },
      { revalidateSeconds: TTL.solPrice },
    ),
  );
}

function tickerOf(quote: Awaited<ReturnType<typeof solQuote>>): MarketTicker {
  // An old SOL quote (an expired cache entry not refreshed yet) makes the shell say "delayed" (reason old_sol_price).
  const observed = oldestObserved([quote]);
  shared.solPriceObservedAt = observed;
  shared.solPriceStale = observed !== null && Date.now() - observed > SOL_PRICE_STALE_MS;
  const price = quote?.data.solana?.usd;
  const change = quote?.data.solana?.usd_24h_change;
  const solPrice = typeof price === "number" && Number.isFinite(price) ? price : null;
  shared.solQuoteMissing = solPrice === null;
  return {
    solPrice,
    solChange24h: typeof change === "number" && Number.isFinite(change) ? change : null,
  };
}

/** The top bar's quote on its own, so a page's first byte never waits for the ~3,000-token list. */
/** The top coins are asked for at most once per this time per process (one /coins/markets call). */
const TOP_COINS_TTL_MS = 5 * 60_000;

/**
 * The market's largest coins across all chains for the Bubbles screen: one /coins/markets page by market cap
 * (50 rows, so ten are left after stablecoins, thinly traded and wrapped copies), at most once every
 * 5 minutes per process and one request in flight. Built like list tokens, but with no mint and no sector.
 */
async function loadTopCoins(client: CoinGeckoClient): Promise<Token[]> {
  if (shared.topCoinsMemo && Date.now() - shared.topCoinsMemo.at < TOP_COINS_TTL_MS) return shared.topCoinsMemo.tokens;
  return once("top-coins", async () => {
    const page = await client.get<unknown>(
      "/coins/markets",
      {
        vs_currency: "usd",
        order: "market_cap_desc",
        per_page: 50,
        page: 1,
        sparkline: false,
        price_change_percentage: "1h,24h,7d",
      },
      { revalidateSeconds: TOP_COINS_TTL_MS / 1000 },
    );
    const rows = Array.isArray(page.data) ? (page.data as unknown[]) : [];
    const coins = rows.flatMap(
      (row) => tokenFromMarketCoin(row, { fetchedAt: page.fetchedAt, mint: null, sector: null, liquidity: null, explainScore: false }) ?? [],
    );
    const tokens = pickTopCoins(coins);
    shared.topCoinsMemo = { at: Date.now(), tokens };
    return tokens;
  });
}

async function loadTicker(client: CoinGeckoClient): Promise<MarketTicker> {
  return tickerOf(await solQuote(client));
}

async function loadMarket(client: CoinGeckoClient): Promise<MarketSnapshot> {
  const [tokens, solPrice, daily, hourly] = await Promise.all([
    loadUniverse(client),
    solQuote(client),
    optional(freshGet<unknown>(client, "/coins/solana/market_chart", { vs_currency: "usd", days: 90, interval: "daily" }, { revalidateSeconds: TTL.solChartDaily })),
    optional(freshGet<unknown>(client, "/coins/solana/market_chart", { vs_currency: "usd", days: 7 }, { revalidateSeconds: TTL.solChartHourly })),
  ]);
  const dailyPoints = marketChartPoints(daily?.data, "day");
  const hourlyPoints = marketChartPoints(hourly?.data, "hour");
  const ticker = tickerOf(solPrice);
  const avg = averageScore(tokens);
  const heat = longtailHeat(tokens.map((token) => token.metrics));
  return {
    source: "coingecko",
    totalMarketCap: sumKnown(tokens.map((token) => token.metrics.marketCap)),
    volume24h: sumKnown(tokens.map((token) => token.metrics.volume24h)),
    change24h: null,
    change7d: null,
    solPrice: ticker.solPrice,
    solChange24h: ticker.solChange24h,
    solDominance: null,
    longtailHeat: heat?.value ?? null,
    heat,
    tokensTracked: tokens.length,
    avgScore: avg === null ? null : Number(avg.toFixed(1)),
    newPools24h: null,
    capSeries: dailyPoints,
    capSeriesLabel: "SOL price (USD)",
    capWindows: marketChartWindows(dailyPoints, hourlyPoints),
    rotation: rotationOf(tokens),
    asOf: tokens[0]?.score.scoredAt ?? solPrice?.fetchedAt ?? new Date().toISOString(),
  };
}

/**
 * `chain` reads mint accounts from the Solana blockchain for token pages; null (tests, or RPC off) skips it.
 * `facts` loads the stored token facts (listing dates, holder counts); null (tests) leaves them out.
 */
export function createCoinGeckoProvider(
  rawClient: CoinGeckoClient,
  dex: DexScreenerClient,
  chain: SolanaChain | null = null,
  facts: FactsLoader | null = null,
): DataProvider {
  const client = guardClient(rawClient, (error) => logUpstream("coingecko", error));
  if (facts) factsByClient.set(client, facts);
  return {
    id: "coingecko",
    label: "Live market data",
    live: true,
    getMarket: () => loadMarket(client),
    getTicker: () => loadTicker(client),
    getTokens: () => loadUniverse(client),
    peekTokens: () => peekUniverse(),
    getTopCoins: () => loadTopCoins(client),
    getToken: (slug) => loadTokenDetail(client, dex, chain, slug),
    getSignals: async () => signalsFrom(await loadUniverse(client)),
    // No AI provider yet (phase 5): never present templated text as research on live data.
    getResearchRuns: async () => [],
    getTrades: (slug) => loadTrades(client, dex, chain, slug),
    getWhaleTrades: (slug) => loadWhaleTrades(client, dex, chain, slug),
    getNewListings: () => loadNewListings(client, dex),
    getStatus: async () => universeStatus(),
    getShellStatus: (waitMs) => shellStatus(waitMs),
    getNewListingsStatus: async () => listingsStatus(),
    checkTokenIds: (ids) => checkTokenIds(client, ids),
  };
}
