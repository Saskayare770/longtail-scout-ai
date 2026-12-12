import { safeImageUrl } from "@/lib/data/coingecko/images";
import { computeScore, riskFor, SECTOR_ACCENT } from "@/lib/score";
import { riskSummary, scoreInputOf, toNumber, type LiveTokenSnapshot } from "@/lib/data/coingecko/normalize";
import type { ChartGranularity, MarketPoint, Sector, Signal, Token, TokenTier, Trade } from "@/lib/types";

/**
 * Pure derivations from live CoinGecko data into the app's domain types.
 * Nothing here invents a figure: every number is read or computed from the
 * source, and anything unavailable stays null / empty.
 */

/** Solana mint addresses are base58, 32–44 characters. Checked before any API call. */
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isSolanaAddress(value: string): boolean {
  return SOLANA_ADDRESS.test(value);
}

const SECTOR_RULES: ReadonlyArray<[RegExp, Sector]> = [
  [/meme|-themed\b/i, "Meme"],
  [/\bai\b|artificial|agent|machine learning/i, "AI"],
  [/real[- ]world|rwa|tokenized/i, "RWA"],
  [/depin|physical infrastructure/i, "DePIN"],
  [/liquid staking|\blst\b|staking/i, "LST"],
  [/oracle/i, "Oracle"],
  [/payment|stablecoin/i, "Payments"],
  [/gaming|\bgames?\b|metaverse|play[- ]to[- ]earn/i, "Gaming"],
  [/\bnft\b|collectible/i, "NFT"],
  [/defi|dex|lending|perpetual|derivative|yield|swap|amm|launchpad/i, "DeFi"],
  [/infrastructure|\blayer[- ]?[0-9]\b|\bbridge|interoperability|\bwallet/i, "Infra"],
];

/** Maps CoinGecko category labels to the app's sectors; "Other" when none match. */
export function sectorFromCategories(categories: ReadonlyArray<string>): Sector {
  for (const [pattern, sector] of SECTOR_RULES) {
    if (categories.some((category) => pattern.test(category))) return sector;
  }
  return "Other";
}

/**
 * Display bucket only. Uses market cap, or FDV when market cap is unknown —
 * the bucket is a grouping, not a reported figure, and FDV is never shown as
 * market cap.
 */
export function tierFor(marketCap: number | null, fdv: number | null): TokenTier {
  const size = marketCap ?? fdv;
  if (size !== null && size >= 1_000_000_000) return "major";
  if (size !== null && size >= 100_000_000) return "mid";
  return "longtail";
}

export function toToken(snapshot: LiveTokenSnapshot): Token {
  const { metrics, profile, topPool } = snapshot;
  const sector = sectorFromCategories(profile.categories);
  const summary = riskSummary(snapshot.risk);
  const turnover =
    metrics.volume24h !== null && metrics.marketCap !== null && metrics.marketCap > 0
      ? metrics.volume24h / metrics.marketCap
      : null;
  return {
    id: snapshot.address,
    slug: snapshot.address,
    symbol: snapshot.symbol.toUpperCase().slice(0, 12),
    name: snapshot.name,
    chain: "solana",
    sector,
    tier: tierFor(metrics.marketCap, metrics.fdv),
    accent: SECTOR_ACCENT[sector],
    image: safeImageUrl(snapshot.imageUrl),
    coingeckoId: profile.coingeckoId,
    marketCapRank: null,
    metrics: {
      ...metrics,
      // No live social source exists yet; never fill it in.
      socialVelocity: null,
      safetyFlags: summary.flags,
      turnover,
    },
    sparkline: null,
    score: computeScore(scoreInputOf(snapshot), { now: snapshot.asOf, asOf: snapshot.asOf }),
    risk: riskFor(summary.flags, summary.unknown),
    riskUnknown: summary.unknown,
    riskNotes: summary.reasons,
    source: "coingecko",
    dataAsOf: snapshot.asOf,
    tags: profile.categories.slice(0, 4),
    description: profile.description ?? "",
    mint: snapshot.address,
    pool: topPool ? [topPool.name, topPool.dex].filter(Boolean).join(" · ") : "—",
    verified: profile.coingeckoId !== null,
    listedAt: topPool?.createdAt ?? snapshot.asOf,
  };
}

// ---------------------------------------------------------------- charts

type Candle = { ts: number; close: number; volume: number | null };

/** OHLCV list ([ts, o, h, l, c, v], newest first) → candles oldest first. */
export function candlesFrom(body: unknown): Candle[] {
  const data = (body as { data?: { attributes?: { ohlcv_list?: unknown } } } | null)?.data;
  const list = data?.attributes?.ohlcv_list;
  if (!Array.isArray(list)) return [];
  return list
    .filter((row): row is unknown[] => Array.isArray(row) && row.length >= 5)
    .map((row) => ({ ts: toNumber(row[0]), close: toNumber(row[4]), volume: toNumber(row[5]) }))
    .filter((row): row is Candle => row.ts !== null && row.close !== null && row.close > 0)
    .sort((a, b) => a.ts - b.ts);
}

export type PointResolution = "hour" | "day";

/**
 * Chart point dates: "YYYY-MM-DD" for daily points, "YYYY-MM-DDTHH:MM" (UTC)
 * for hourly ones — the charts label the first by date and the second by time.
 */
function pointDate(ms: number, resolution: PointResolution): string {
  const iso = new Date(ms).toISOString();
  return resolution === "day" ? iso.slice(0, 10) : iso.slice(0, 16);
}

function toPoints(candles: Candle[], resolution: PointResolution): MarketPoint[] {
  return candles.map((candle) => ({
    date: pointDate(candle.ts * 1000, resolution),
    marketCap: candle.close,
    volume: candle.volume,
  }));
}

function everyNth<T>(items: T[], n: number): T[] {
  if (n <= 1) return items;
  // Keep the newest point so the chart ends at the latest close.
  return items.filter((_, index) => (items.length - 1 - index) % n === 0);
}

/**
 * Chart windows from daily and hourly candles: 24H hourly, 7D/30D/90D daily
 * (hourly every 3h for 7D when daily candles are missing). Windows without
 * data are left out.
 */
export function tokenChartWindows(dailyBody: unknown, hourlyBody: unknown): Partial<Record<ChartGranularity, MarketPoint[]>> {
  const daily = candlesFrom(dailyBody);
  const hourly = candlesFrom(hourlyBody);
  const windows: Partial<Record<ChartGranularity, MarketPoint[]>> = {};
  if (hourly.length >= 2) windows["24H"] = toPoints(hourly.slice(-24), "hour");
  if (daily.length >= 2) {
    windows["7D"] = toPoints(daily.slice(-8), "day");
    windows["30D"] = toPoints(daily.slice(-30), "day");
    windows["90D"] = toPoints(daily.slice(-90), "day");
  } else if (hourly.length >= 2) {
    windows["7D"] = toPoints(everyNth(hourly.slice(-168), 3), "hour");
  }
  return windows;
}

/** CoinGecko /coins/{id}/market_chart ({ prices, total_volumes } of [ms, value]) → points. */
export function marketChartPoints(body: unknown, resolution: PointResolution): MarketPoint[] {
  const record = (body ?? {}) as { prices?: unknown; total_volumes?: unknown };
  const prices = Array.isArray(record.prices) ? record.prices : [];
  const volumes = new Map<number, number>();
  for (const row of Array.isArray(record.total_volumes) ? record.total_volumes : []) {
    if (Array.isArray(row)) {
      const ts = toNumber(row[0]);
      const volume = toNumber(row[1]);
      if (ts !== null && volume !== null) volumes.set(ts, volume);
    }
  }
  return prices
    .filter((row): row is unknown[] => Array.isArray(row))
    .map((row) => ({ ts: toNumber(row[0]), price: toNumber(row[1]) }))
    .filter((row): row is { ts: number; price: number } => row.ts !== null && row.price !== null && row.price > 0)
    .sort((a, b) => a.ts - b.ts)
    .map((row) => ({ date: pointDate(row.ts, resolution), marketCap: row.price, volume: volumes.get(row.ts) ?? null }));
}

/** 24H from hourly points; 7D/30D/90D from daily points. */
export function marketChartWindows(daily: MarketPoint[], hourly: MarketPoint[]): Partial<Record<ChartGranularity, MarketPoint[]>> {
  const windows: Partial<Record<ChartGranularity, MarketPoint[]>> = {};
  if (hourly.length >= 2) windows["24H"] = hourly.slice(-25);
  if (daily.length >= 2) {
    windows["7D"] = daily.slice(-8);
    windows["30D"] = daily.slice(-31);
    windows["90D"] = daily.slice(-91);
  }
  return windows;
}

// ---------------------------------------------------------------- trades

/** Pool trades → Trade[] for the token on the base side, newest first, anomalies dropped. */
export function tradesFrom(body: unknown, tokenAddress: string, limit = 40): Trade[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const trades: Trade[] = [];
  for (const item of data) {
    const attributes = (item as { attributes?: Record<string, unknown> } | null)?.attributes;
    if (!attributes || attributes.is_anomalous === true) continue;
    const kind = attributes.kind;
    if (kind !== "buy" && kind !== "sell") continue;
    const amountUsd = toNumber(attributes.volume_in_usd);
    // On a buy the token is received (to_token); on a sell it is sent (from_token).
    const tokenSide = kind === "buy" ? attributes.to_token_address : attributes.from_token_address;
    const price = toNumber(kind === "buy" ? attributes.price_to_in_usd : attributes.price_from_in_usd);
    const at = typeof attributes.block_timestamp === "string" ? attributes.block_timestamp : null;
    const id = typeof attributes.tx_hash === "string" ? attributes.tx_hash : null;
    if (amountUsd === null || price === null || !at || !id || tokenSide !== tokenAddress) continue;
    trades.push({
      id,
      side: kind,
      amountUsd,
      price,
      wallet: typeof attributes.tx_from_address === "string" ? attributes.tx_from_address : "unknown",
      at,
    });
  }
  return trades.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}

// ---------------------------------------------------------------- signals

/**
 * Rule-based signals computed from live metrics. Each one states the rule that
 * fired and the measured value — no invented narrative.
 */
export function signalsFrom(tokens: ReadonlyArray<Token>): Signal[] {
  const signals: Signal[] = [];
  for (const token of tokens) {
    const m = token.metrics;
    if (m.turnover !== null && m.turnover >= 1) {
      signals.push({
        id: `${token.id}:turnover`,
        tokenId: token.id,
        kind: "breakout",
        title: `${token.symbol} traded more than its market cap in 24h`,
        detail: `24h volume is ${(m.turnover * 100).toFixed(0)}% of market cap.`,
        strength: Math.min(100, Math.round(50 + m.turnover * 10)),
        agoMinutes: 0,
        asOf: token.dataAsOf,
      });
    }
    if (m.change1h !== null && Math.abs(m.change1h) >= 10) {
      signals.push({
        id: `${token.id}:move1h`,
        tokenId: token.id,
        kind: m.change1h > 0 ? "breakout" : "warning",
        title: `${token.symbol} moved ${m.change1h > 0 ? "+" : ""}${m.change1h.toFixed(1)}% in the last hour`,
        detail:
          token.coingeckoId !== null && token.id === token.coingeckoId
            ? "Hourly move of 10% or more in the aggregate market price."
            : "Hourly move of 10% or more on its most liquid trending pool.",
        strength: Math.min(100, Math.round(40 + Math.abs(m.change1h))),
        agoMinutes: 0,
        asOf: token.dataAsOf,
      });
    }
    // Pools above the whole market cap mean the two figures describe different supplies (wrapped SOL's pools hold
    // SOL from everywhere; a stale circulating supply shrinks the cap): not a real depth reading, so no signal.
    const depth = m.liquidity !== null && m.marketCap !== null && m.marketCap > 0 ? m.liquidity / m.marketCap : null;
    if (depth !== null && depth >= 0.1 && depth <= 1) {
      signals.push({
        id: `${token.id}:depth`,
        tokenId: token.id,
        kind: "liquidity",
        title: `${token.symbol} has deep liquidity for its size`,
        detail: `Pool liquidity is ${(depth * 100).toFixed(1)}% of market cap.`,
        // 10% → 46, 50% → 70, 100% → 100: deeper pools rank higher instead of every pool over 30% tying at 100.
        strength: Math.round(40 + depth * 60),
        agoMinutes: 0,
        asOf: token.dataAsOf,
      });
    }
    if (m.ageDays !== null && m.ageDays <= 2) {
      signals.push({
        id: `${token.id}:new`,
        tokenId: token.id,
        kind: "young_pool",
        title: `${token.symbol} ${token.coingeckoId ? "first traded" : "pool opened"} ${m.ageDays === 0 ? "less than a day" : `${m.ageDays} day${m.ageDays === 1 ? "" : "s"}`} ago`,
        detail: "Very new tokens are volatile and thinly tested.",
        strength: 55,
        agoMinutes: 0,
        asOf: token.dataAsOf,
      });
    }
    if (token.metrics.safetyFlags >= 1) {
      signals.push({
        id: `${token.id}:flags`,
        tokenId: token.id,
        kind: "warning",
        title: `${token.symbol}: ${token.riskNotes.find((note) => !note.endsWith("unknown")) ?? "contract warning"}`,
        detail: `${token.metrics.safetyFlags} confirmed risk flag${token.metrics.safetyFlags === 1 ? "" : "s"} from on-chain checks.`,
        strength: Math.min(100, 60 + token.metrics.safetyFlags * 10),
        agoMinutes: 0,
        asOf: token.dataAsOf,
      });
    }
  }
  return signals.sort((a, b) => b.strength - a.strength).slice(0, 12);
}
