import type { ScoreInput } from "@/lib/score";

/**
 * Pure normalisers for CoinGecko on-chain (GeckoTerminal) responses.
 *
 * Rules:
 * - Numbers arrive as strings; anything that is not a finite number becomes
 *   `null`. Missing data is never replaced with 0.
 * - Unknown security facts stay "unknown" — never "safe".
 * - Every snapshot records its source and the time the data was fetched.
 */

export type TriState = "yes" | "no" | "unknown";

export interface LiveTokenMetrics {
  price: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  marketCap: number | null;
  /** Fully diluted valuation. Shown separately; never substituted for market cap. */
  fdv: number | null;
  volume24h: number | null;
  liquidity: number | null;
  holders: number | null;
  ageDays: number | null;
}

export interface LiveRiskIndicators {
  mintAuthority: TriState;
  freezeAuthority: TriState;
  honeypot: TriState;
  /** Share of supply held by the top 10 wallets (percent), when reported. */
  top10HolderPct: number | null;
  /** GeckoTerminal's own trust score (0–100), when reported. */
  gtScore: number | null;
  /** Confirmed Token-2022 risks read from the mint account on-chain (src/lib/data/solana). */
  extensionWarnings?: string[];
}

export interface LiveTokenProfile {
  /** CoinGecko / GeckoTerminal category labels, e.g. "Meme", "AI Agents". */
  categories: string[];
  description: string | null;
  /** Set when the token is also listed on CoinGecko's main coin index. */
  coingeckoId: string | null;
}

export interface LiveTokenSnapshot {
  address: string;
  symbol: string;
  name: string;
  imageUrl: string | null;
  profile: LiveTokenProfile;
  /** The most liquid pool seen for this token. */
  topPool: { address: string; name: string; dex: string | null; createdAt: string | null } | null;
  metrics: LiveTokenMetrics;
  risk: LiveRiskIndicators;
  source: "coingecko";
  /** ISO time the underlying data was fetched. */
  asOf: string;
}

/** Wrapped SOL, USDC and USDT: quote assets, not long-tail tokens. */
export const SOLANA_QUOTE_MINTS: ReadonlySet<string> = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

/** Top-10 holders above this share of supply count as a concentration flag. */
export const TOP10_CONCENTRATION_LIMIT = 50;

// ---------------------------------------------------------------- primitives

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** Finite number from a number or numeric string; everything else is null. */
export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function nonNegative(value: unknown): number | null {
  const parsed = toNumber(value);
  return parsed !== null && parsed >= 0 ? parsed : null;
}

function positive(value: unknown): number | null {
  const parsed = toNumber(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

export function toTriState(value: unknown): TriState {
  if (value === true || value === "yes") return "yes";
  if (value === false || value === "no") return "no";
  return "unknown";
}

/** "solana_<address>" → "<address>". */
export function addressFromId(id: unknown): string | null {
  const text = asString(id);
  if (!text) return null;
  const index = text.indexOf("_");
  return index >= 0 ? text.slice(index + 1) : text;
}

function ageDaysBetween(createdAt: string | null, asOf: string): number | null {
  if (!createdAt) return null;
  const created = Date.parse(createdAt);
  const at = Date.parse(asOf);
  if (!Number.isFinite(created) || !Number.isFinite(at) || created > at) return null;
  return Math.floor((at - created) / 86_400_000);
}

function relationshipId(resource: Json, name: string): string | null {
  const relationships = asRecord(resource.relationships);
  const rel = asRecord(relationships?.[name]);
  const data = asRecord(rel?.data);
  return asString(data?.id);
}

export function emptyRisk(): LiveRiskIndicators {
  return { mintAuthority: "unknown", freezeAuthority: "unknown", honeypot: "unknown", top10HolderPct: null, gtScore: null };
}

// ---------------------------------------------------------------- pools

/**
 * Normalises a pool list (trending_pools, new_pools, megafilter) fetched with
 * `include=base_token`. One snapshot per base token, keeping its most liquid
 * pool. Quote assets (SOL, USDC, USDT) are skipped.
 */
export function normalizePoolList(body: unknown, asOf: string): LiveTokenSnapshot[] {
  const root = asRecord(body);
  const pools = Array.isArray(root?.data) ? root.data : [];
  const included = Array.isArray(root?.included) ? root.included : [];
  const tokensById = new Map<string, Json>();
  for (const item of included) {
    const resource = asRecord(item);
    const id = asString(resource?.id);
    if (resource && id && resource.type === "token") tokensById.set(id, asRecord(resource.attributes) ?? {});
  }

  const byAddress = new Map<string, LiveTokenSnapshot>();
  for (const item of pools) {
    const pool = asRecord(item);
    const attributes = asRecord(pool?.attributes);
    if (!pool || !attributes) continue;
    const baseId = relationshipId(pool, "base_token");
    const token = baseId ? tokensById.get(baseId) : undefined;
    const address = asString(token?.address) ?? addressFromId(baseId);
    if (!address || SOLANA_QUOTE_MINTS.has(address)) continue;

    const poolName = asString(attributes.name) ?? "";
    const fallbackSymbol = poolName.split("/")[0]?.trim() || address.slice(0, 4);
    const createdAt = asString(attributes.pool_created_at);
    const changes = asRecord(attributes.price_change_percentage);
    const volume = asRecord(attributes.volume_usd);

    const snapshot: LiveTokenSnapshot = {
      address,
      symbol: asString(token?.symbol) ?? fallbackSymbol,
      name: asString(token?.name) ?? fallbackSymbol,
      imageUrl: asString(token?.image_url),
      profile: { categories: [], description: null, coingeckoId: asString(token?.coingecko_coin_id) },
      topPool: {
        address: asString(attributes.address) ?? addressFromId(pool.id) ?? "",
        name: poolName,
        // DEX ids ("raydium", "pump_fun") carry no network prefix, so use them as-is.
        dex: relationshipId(pool, "dex"),
        createdAt,
      },
      metrics: {
        price: positive(attributes.base_token_price_usd),
        change1h: toNumber(changes?.h1),
        change24h: toNumber(changes?.h24),
        change7d: null,
        marketCap: positive(attributes.market_cap_usd),
        fdv: positive(attributes.fdv_usd),
        volume24h: nonNegative(volume?.h24),
        liquidity: nonNegative(attributes.reserve_in_usd),
        holders: null,
        // A pool's age is the token's age only for tokens new enough not to be on CoinGecko's coin index.
        ageDays: asString(token?.coingecko_coin_id) ? null : ageDaysBetween(createdAt, asOf),
      },
      risk: emptyRisk(),
      source: "coingecko",
      asOf,
    };

    const existing = byAddress.get(address);
    if (!existing || (snapshot.metrics.liquidity ?? -1) > (existing.metrics.liquidity ?? -1)) {
      byAddress.set(address, snapshot);
    }
  }
  return [...byAddress.values()];
}

/**
 * Builds a snapshot from /tokens/{address}?include=top_pools — used for token
 * pages, including tokens outside the tracked list. Price changes and pool age
 * come from the most liquid included pool.
 */
export function snapshotFromTokenData(body: unknown, asOf: string): LiveTokenSnapshot | null {
  const root = asRecord(body);
  const resource = asRecord(root?.data);
  const attributes = asRecord(resource?.attributes);
  const address = asString(attributes?.address) ?? addressFromId(resource?.id);
  if (!attributes || !address) return null;
  const pools = (Array.isArray(root?.included) ? root.included : [])
    .map(asRecord)
    .filter((item): item is Json => item !== null && item.type === "pool");
  const best = pools
    .map((pool) => ({ pool, attributes: asRecord(pool.attributes) ?? {} }))
    .sort((a, b) => (nonNegative(b.attributes.reserve_in_usd) ?? -1) - (nonNegative(a.attributes.reserve_in_usd) ?? -1))[0];
  const poolAttributes = best?.attributes ?? {};
  const changes = asRecord(poolAttributes.price_change_percentage);
  const createdAt = asString(poolAttributes.pool_created_at);
  const symbol = asString(attributes.symbol) ?? address.slice(0, 4);
  const base: LiveTokenSnapshot = {
    address,
    symbol,
    name: asString(attributes.name) ?? symbol,
    imageUrl: asString(attributes.image_url),
    profile: { categories: [], description: null, coingeckoId: asString(attributes.coingecko_coin_id) },
    topPool: best
      ? {
          address: asString(poolAttributes.address) ?? addressFromId(best.pool.id) ?? "",
          name: asString(poolAttributes.name) ?? "",
          dex: relationshipId(best.pool, "dex"),
          createdAt,
        }
      : null,
    metrics: {
      price: null,
      change1h: toNumber(changes?.h1),
      change24h: toNumber(changes?.h24),
      change7d: null,
      marketCap: null,
      fdv: null,
      volume24h: null,
      liquidity: null,
      holders: null,
      ageDays: ageDaysBetween(createdAt, asOf),
    },
    risk: emptyRisk(),
    source: "coingecko",
    asOf,
  };
  return applyTokenData(base, resource);
}

// ---------------------------------------------------------------- enrichment

/** Applies token-level totals from /tokens/{address} or /tokens/multi/{addresses}. */
export function applyTokenData(snapshot: LiveTokenSnapshot, resource: unknown): LiveTokenSnapshot {
  const attributes = asRecord(asRecord(resource)?.attributes);
  if (!attributes) return snapshot;
  const volume = asRecord(attributes.volume_usd);
  // Token-level figures cover every pool; fall back to the pool's value only
  // when the token endpoint did not report one.
  const coingeckoId = asString(attributes.coingecko_coin_id) ?? snapshot.profile.coingeckoId;
  return {
    ...snapshot,
    symbol: asString(attributes.symbol) ?? snapshot.symbol,
    name: asString(attributes.name) ?? snapshot.name,
    imageUrl: asString(attributes.image_url) ?? snapshot.imageUrl,
    profile: { ...snapshot.profile, coingeckoId },
    metrics: {
      ...snapshot.metrics,
      // Coins already on CoinGecko's index are older than their main pool: pool age is not token age.
      ageDays: coingeckoId ? null : snapshot.metrics.ageDays,
      price: positive(attributes.price_usd) ?? snapshot.metrics.price,
      marketCap: positive(attributes.market_cap_usd) ?? snapshot.metrics.marketCap,
      fdv: positive(attributes.fdv_usd) ?? snapshot.metrics.fdv,
      volume24h: nonNegative(volume?.h24) ?? snapshot.metrics.volume24h,
      liquidity: nonNegative(attributes.total_reserve_in_usd) ?? snapshot.metrics.liquidity,
    },
  };
}

/** Applies holders and security facts from /tokens/{address}/info. */
export function applyTokenInfo(snapshot: LiveTokenSnapshot, resource: unknown): LiveTokenSnapshot {
  const attributes = asRecord(asRecord(resource)?.attributes);
  if (!attributes) return snapshot;
  const holders = asRecord(attributes.holders);
  const distribution = asRecord(holders?.distribution_percentage);
  const top10 = toNumber(distribution?.top_10);
  const gtScore = toNumber(attributes.gt_score);
  const categories = Array.isArray(attributes.categories)
    ? attributes.categories.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
  const description = asString(attributes.description);
  return {
    ...snapshot,
    profile: {
      ...snapshot.profile,
      categories,
      description: description ? description.trim().slice(0, 600) : null,
    },
    metrics: { ...snapshot.metrics, holders: nonNegative(holders?.count) },
    risk: {
      mintAuthority: toTriState(attributes.mint_authority),
      freezeAuthority: toTriState(attributes.freeze_authority),
      honeypot: toTriState(attributes.is_honeypot),
      top10HolderPct: top10 !== null && top10 >= 0 && top10 <= 100 ? top10 : null,
      gtScore: gtScore !== null && gtScore >= 0 && gtScore <= 100 ? gtScore : null,
    },
  };
}

const DAY_SECONDS = 86_400;

/**
 * Sets the 7-day change from daily OHLCV candles ([timestamp, o, h, l, c, v],
 * newest first): latest close vs the close exactly seven days earlier. Without
 * that candle (a young token, a gap) the change stays null.
 */
export function applyDailyOhlcv(snapshot: LiveTokenSnapshot, body: unknown): LiveTokenSnapshot {
  const list = asRecord(asRecord(asRecord(body)?.data)?.attributes)?.ohlcv_list;
  if (!Array.isArray(list) || list.length === 0) return snapshot;
  const candles = list
    .filter((row): row is unknown[] => Array.isArray(row) && row.length >= 5)
    .map((row) => ({ ts: toNumber(row[0]), close: positive(row[4]) }))
    .filter((row): row is { ts: number; close: number | null } => row.ts !== null);
  const latest = candles.reduce<(typeof candles)[number] | null>((best, row) => (!best || row.ts > best.ts ? row : best), null);
  if (!latest?.close) return snapshot;
  const weekAgo = candles.find((row) => row.ts === latest.ts - 7 * DAY_SECONDS);
  if (!weekAgo?.close) return snapshot;
  return { ...snapshot, metrics: { ...snapshot.metrics, change7d: (latest.close / weekAgo.close - 1) * 100 } };
}

// ---------------------------------------------------------------- derived

export interface RiskSummary {
  /** Confirmed problems. */
  flags: number;
  /** Facts the sources could not confirm either way. */
  unknown: number;
  reasons: string[];
}

export function riskSummary(risk: LiveRiskIndicators): RiskSummary {
  const reasons: string[] = [];
  let flags = 0;
  let unknown = 0;
  const check = (state: TriState, problem: string, label: string) => {
    if (state === "yes") {
      flags += 1;
      reasons.push(problem);
    } else if (state === "unknown") {
      unknown += 1;
      reasons.push(`${label} unknown`);
    }
  };
  check(risk.mintAuthority, "Mint authority not renounced", "Mint authority");
  check(risk.freezeAuthority, "Freeze authority not renounced", "Freeze authority");
  check(risk.honeypot, "Flagged as a possible honeypot", "Honeypot check");
  for (const warning of risk.extensionWarnings ?? []) {
    flags += 1;
    reasons.push(warning);
  }
  if (risk.top10HolderPct === null) {
    unknown += 1;
    reasons.push("Holder concentration unknown");
  } else if (risk.top10HolderPct > TOP10_CONCENTRATION_LIMIT) {
    flags += 1;
    reasons.push(`Top 10 wallets hold ${risk.top10HolderPct.toFixed(1)}% of supply`);
  }
  return { flags, unknown, reasons };
}

/** The inputs the Longtail Score needs, straight from the snapshot. */
export function scoreInputOf(snapshot: LiveTokenSnapshot): ScoreInput {
  const { price, change1h, change24h, change7d, marketCap, volume24h, liquidity } = snapshot.metrics;
  return { price, change1h, change24h, change7d, marketCap, volume24h, liquidity };
}
