import "server-only";

import { cache } from "react";
import { CoinGeckoError, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import {
  isSolanaAddress,
  marketChartPoints,
  marketChartWindows,
  signalsFrom,
  toToken,
  tokenChartWindows,
  tradesFrom,
} from "@/lib/data/coingecko/derive";
import {
  applyDailyOhlcv,
  applyTokenData,
  applyTokenInfo,
  normalizePoolList,
  snapshotFromTokenData,
  type LiveTokenSnapshot,
} from "@/lib/data/coingecko/normalize";
import type { DataProvider } from "@/lib/data/provider";
import { averageScore } from "@/lib/score";
import { rotationOf, sumKnown } from "@/lib/selectors";
import type { MarketSnapshot, Token, Trade } from "@/lib/types";

/**
 * Live data provider backed by the CoinGecko Pro API (on-chain / GeckoTerminal
 * endpoints for Solana). Server-only.
 *
 * Credit budget (with the client's fetch cache):
 * - tracked universe: 2 pool pages + 1 multi-token call every 5 min
 * - holders & security facts per token: cached for 1 hour
 * - token pages: token data 5 min, hourly candles 5 min, daily candles 15 min
 * - SOL price 5 min, SOL charts 15–60 min
 * Roughly 3–5k credits/day under steady use, well inside 500k/month.
 */

const NETWORK = "solana";
const UNIVERSE_PAGES = 2;
const MULTI_BATCH = 50;
const INFO_CONCURRENCY = 8;

const TTL = {
  pools: 300,
  tokens: 300,
  info: 3_600,
  ohlcvHour: 300,
  ohlcvDay: 900,
  trades: 60,
  solPrice: 300,
  solChartHourly: 900,
  solChartDaily: 3_600,
} as const;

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

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

type JsonData = { data?: unknown; included?: unknown };

/** The tracked universe: trending Solana pools, enriched with token totals, holders and security facts. */
const loadUniverse = cache(async (client: CoinGeckoClient): Promise<Token[]> => {
  const pages = await Promise.all(
    Array.from({ length: UNIVERSE_PAGES }, (_, index) =>
      client.get<JsonData>(
        `/onchain/networks/${NETWORK}/trending_pools`,
        { include: "base_token", page: index + 1 },
        { revalidateSeconds: TTL.pools },
      ),
    ),
  );

  const byAddress = new Map<string, LiveTokenSnapshot>();
  for (const page of pages) {
    for (const snapshot of normalizePoolList(page.data, page.fetchedAt)) {
      const existing = byAddress.get(snapshot.address);
      if (!existing || (snapshot.metrics.liquidity ?? -1) > (existing.metrics.liquidity ?? -1)) {
        byAddress.set(snapshot.address, snapshot);
      }
    }
  }
  let snapshots = [...byAddress.values()];

  // Token-level totals (all pools), 50 addresses per call.
  const multi = await Promise.all(
    chunk(snapshots.map((snapshot) => snapshot.address), MULTI_BATCH).map((addresses) =>
      optional(
        client.get<JsonData>(`/onchain/networks/${NETWORK}/tokens/multi/${addresses.join(",")}`, undefined, {
          revalidateSeconds: TTL.tokens,
        }),
      ),
    ),
  );
  const tokenResources = new Map<string, unknown>();
  for (const response of multi) {
    const list = Array.isArray(response?.data.data) ? response.data.data : [];
    for (const resource of list) {
      const address = (resource as { attributes?: { address?: unknown } })?.attributes?.address;
      if (typeof address === "string") tokenResources.set(address, resource);
    }
  }
  snapshots = snapshots.map((snapshot) => applyTokenData(snapshot, tokenResources.get(snapshot.address)));

  // Holders and security facts change slowly: cached for an hour.
  snapshots = await mapLimit(snapshots, INFO_CONCURRENCY, async (snapshot) => {
    const info = await optional(
      client.get<JsonData>(`/onchain/networks/${NETWORK}/tokens/${snapshot.address}/info`, undefined, {
        revalidateSeconds: TTL.info,
      }),
    );
    return info ? applyTokenInfo(snapshot, info.data.data) : snapshot;
  });

  return snapshots
    .map(toToken)
    .sort((a, b) => (b.metrics.volume24h ?? -1) - (a.metrics.volume24h ?? -1));
});

/** Snapshot for one token (any Solana mint, tracked or not). Null when CoinGecko does not know it. */
const loadTokenSnapshot = cache(async (client: CoinGeckoClient, address: string): Promise<LiveTokenSnapshot | null> => {
  if (!isSolanaAddress(address)) return null;
  try {
    const response = await client.get<JsonData>(
      `/onchain/networks/${NETWORK}/tokens/${address}`,
      { include: "top_pools" },
      { revalidateSeconds: TTL.tokens },
    );
    return snapshotFromTokenData(response.data, response.fetchedAt);
  } catch (error) {
    if (error instanceof CoinGeckoError && (error.kind === "not_found" || error.kind === "bad_request")) return null;
    throw error;
  }
});

const loadTokenDetail = cache(async (client: CoinGeckoClient, address: string): Promise<Token | null> => {
  const snapshot = await loadTokenSnapshot(client, address);
  if (!snapshot) return null;
  const base = `/onchain/networks/${NETWORK}/tokens/${address}`;
  const [info, daily, hourly] = await Promise.all([
    optional(client.get<JsonData>(`${base}/info`, undefined, { revalidateSeconds: TTL.info })),
    optional(client.get<unknown>(`${base}/ohlcv/day`, { limit: 90 }, { revalidateSeconds: TTL.ohlcvDay })),
    optional(client.get<unknown>(`${base}/ohlcv/hour`, { limit: 168 }, { revalidateSeconds: TTL.ohlcvHour })),
  ]);
  let enriched = info ? applyTokenInfo(snapshot, info.data.data) : snapshot;
  if (daily) enriched = applyDailyOhlcv(enriched, daily.data);
  const token = toToken(enriched);
  return { ...token, chart: tokenChartWindows(daily?.data, hourly?.data) };
});

async function loadMarket(client: CoinGeckoClient): Promise<MarketSnapshot> {
  const [tokens, solPrice, daily, hourly] = await Promise.all([
    loadUniverse(client),
    optional(
      client.get<{ solana?: { usd?: unknown; usd_24h_change?: unknown } }>(
        "/simple/price",
        { ids: "solana", vs_currencies: "usd", include_24hr_change: true },
        { revalidateSeconds: TTL.solPrice },
      ),
    ),
    optional(
      client.get<unknown>(
        "/coins/solana/market_chart",
        { vs_currency: "usd", days: 90, interval: "daily" },
        { revalidateSeconds: TTL.solChartDaily },
      ),
    ),
    optional(
      client.get<unknown>("/coins/solana/market_chart", { vs_currency: "usd", days: 7 }, { revalidateSeconds: TTL.solChartHourly }),
    ),
  ]);
  const dailyPoints = marketChartPoints(daily?.data, "day");
  const hourlyPoints = marketChartPoints(hourly?.data, "hour");
  const price = solPrice?.data.solana?.usd;
  const change = solPrice?.data.solana?.usd_24h_change;
  const avg = averageScore(tokens);
  return {
    source: "coingecko",
    totalMarketCap: sumKnown(tokens.map((token) => token.metrics.marketCap)),
    volume24h: sumKnown(tokens.map((token) => token.metrics.volume24h)),
    change24h: null,
    change7d: null,
    solPrice: typeof price === "number" && Number.isFinite(price) ? price : null,
    solChange24h: typeof change === "number" && Number.isFinite(change) ? change : null,
    solDominance: null,
    longtailHeat: null,
    tokensTracked: tokens.length,
    avgScore: avg === null ? null : Number(avg.toFixed(1)),
    newPools24h: null,
    capSeries: dailyPoints,
    capSeriesLabel: "SOL price (USD)",
    capWindows: marketChartWindows(dailyPoints, hourlyPoints),
    rotation: rotationOf(tokens),
    asOf: tokens[0]?.dataAsOf ?? solPrice?.fetchedAt ?? new Date().toISOString(),
  };
}

async function loadTrades(client: CoinGeckoClient, address: string): Promise<Trade[]> {
  const snapshot = await optional(loadTokenSnapshot(client, address));
  const pool = snapshot?.topPool?.address;
  if (!pool) return [];
  const response = await optional(
    client.get<unknown>(`/onchain/networks/${NETWORK}/pools/${pool}/trades`, undefined, { revalidateSeconds: TTL.trades }),
  );
  return response ? tradesFrom(response.data, address) : [];
}

export function createCoinGeckoProvider(client: CoinGeckoClient): DataProvider {
  return {
    id: "coingecko",
    label: "CoinGecko (live)",
    live: true,
    getMarket: () => loadMarket(client),
    getTokens: () => loadUniverse(client),
    getToken: (slug) => loadTokenDetail(client, slug),
    getSignals: async () => signalsFrom(await loadUniverse(client)),
    // No AI provider yet (phase 5): never present templated text as research on live data.
    getResearchRuns: async () => [],
    getTrades: (tokenId) => loadTrades(client, tokenId),
  };
}
