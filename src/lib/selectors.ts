import type { MarketPoint, Sector, SectorRotation, Token } from "@/lib/types";
import { compareNullable } from "@/lib/utils";

/** Sum of the known values, or null when none is known. Missing values are skipped, not counted as 0. */
export function sumKnown(values: ReadonlyArray<number | null | undefined>): number | null {
  let total = 0;
  let any = false;
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      total += value;
      any = true;
    }
  }
  return any ? total : null;
}

/** A sector's average 24h change and breadth (% of tokens up), from the tokens that reported a change; null when none did. */
export function sectorChange(group: ReadonlyArray<Token>): { change24h: number; breadth: number } | null {
  const changes = group.map((token) => token.metrics.change24h).filter((value): value is number => value !== null && Number.isFinite(value));
  if (changes.length === 0) return null;
  return {
    change24h: Number((changes.reduce((a, b) => a + b, 0) / changes.length).toFixed(2)),
    breadth: Number(((changes.filter((value) => value > 0).length / changes.length) * 100).toFixed(0)),
  };
}

/**
 * Sector rotation from whatever data is known. Shares are of the known totals;
 * averages and breadth use only tokens that reported a 24h change. What no
 * token in a sector reported stays null (shown as "—"), never 0%.
 */
export function rotationOf(tokens: ReadonlyArray<Token>): SectorRotation[] {
  const totalCap = sumKnown(tokens.map((token) => token.metrics.marketCap)) ?? 0;
  const totalVolume = sumKnown(tokens.map((token) => token.metrics.volume24h)) ?? 0;
  const bySector = new Map<Sector, Token[]>();
  for (const token of tokens) bySector.set(token.sector, [...(bySector.get(token.sector) ?? []), token]);
  return Array.from(bySector.entries())
    .map(([sector, group]): SectorRotation => {
      const change = sectorChange(group);
      const cap = sumKnown(group.map((token) => token.metrics.marketCap));
      const volume = sumKnown(group.map((token) => token.metrics.volume24h));
      return {
        sector,
        change24h: change?.change24h ?? null,
        marketShare: cap !== null && totalCap > 0 ? Number(((cap / totalCap) * 100).toFixed(2)) : null,
        volumeShare: volume !== null && totalVolume > 0 ? Number(((volume / totalVolume) * 100).toFixed(2)) : null,
        breadth: change?.breadth ?? null,
        tokens: group.length,
      };
    })
    .sort((a, b) => compareNullable(a.marketShare, b.marketShare) || compareNullable(a.volumeShare, b.volumeShare));
}

/** Sectors present in a token list, sorted. Works for any provider's data. */
export function sectorsIn(tokens: ReadonlyArray<Pick<Token, "sector">>): Sector[] {
  return Array.from(new Set(tokens.map((token) => token.sector))).sort();
}

/** Returns tokens that pass the longtail scanner filters. */
export function filterLongtail<T extends Pick<Token, "metrics" | "score" | "sector" | "risk">>(
  tokens: readonly T[],
  filters: {
    minLiquidity: number;
    maxAgeDays: number;
    minHolders: number;
    minScore: number;
    sectors: string[];
    includeHighRisk: boolean;
    /** Exclude tokens whose value for an active threshold is missing. Default false. */
    requireVerified?: boolean;
  },
): T[] {
  const strict = filters.requireVerified ?? false;
  return tokens.filter((token) => {
    const { liquidity, ageDays, holders } = token.metrics;
    // A missing value is never treated as passing *on its merits*: in strict mode it
    // excludes the token; otherwise the token stays and is reported as unverified.
    if (filters.minLiquidity > 0 && (liquidity === null ? strict : liquidity < filters.minLiquidity)) return false;
    if (ageDays === null ? strict : ageDays > filters.maxAgeDays) return false;
    if (filters.minHolders > 0 && (holders === null ? strict : holders < filters.minHolders)) return false;
    // An unscored token (not enough data) never passes a score floor above 0.
    if (filters.minScore > 0 && (token.score.total === null || token.score.total < filters.minScore)) return false;
    if (filters.sectors.length > 0 && !filters.sectors.includes(token.sector)) return false;
    if (!filters.includeHighRisk && token.risk === "high") return false;
    return true;
  });
}

/** Threshold checks a token could not be verified against (its value is missing). */
export function unverifiedChecks(
  token: Pick<Token, "metrics">,
  filters: { minLiquidity: number; minHolders: number },
): Array<"liquidity" | "age" | "holders"> {
  const missing: Array<"liquidity" | "age" | "holders"> = [];
  if (filters.minLiquidity > 0 && token.metrics.liquidity === null) missing.push("liquidity");
  if (token.metrics.ageDays === null) missing.push("age");
  if (filters.minHolders > 0 && token.metrics.holders === null) missing.push("holders");
  return missing;
}

/** Resamples a price series onto a fixed point count for sparklines. */
export function resample(series: number[], points = 24): number[] {
  if (series.length <= points) return series;
  const step = (series.length - 1) / (points - 1);
  return Array.from({ length: points }, (_, index) => {
    const position = index * step;
    const low = Math.floor(position);
    const high = Math.min(Math.ceil(position), series.length - 1);
    const weight = position - low;
    return series[low] * (1 - weight) + series[high] * weight;
  });
}

/**
 * Derives a token-level price chart that starts at the price implied by the
 * 7-day change and ends exactly at the quoted price. The path is geometric, so
 * large gains never push the early part of the chart below zero (a linear path
 * did, which flattened charts for tokens up more than ~80% on the week).
 */
export function priceSeries(token: Token, points = 40): MarketPoint[] {
  const anchor = token.metrics.price;
  const change7d = token.metrics.change7d;
  // Without both inputs there is nothing honest to draw.
  if (anchor === null || change7d === null) return [];
  const growth = Math.max(1 + change7d / 100, 0.01);
  const start = anchor / growth;
  return Array.from({ length: points }, (_, index) => {
    const progress = points > 1 ? index / (points - 1) : 1;
    const trend = start * Math.pow(growth, progress);
    // The wiggle fades out so the last point matches the quoted price.
    const wave = Math.sin(progress * Math.PI * 2.1 + token.symbol.length) * trend * 0.028 * (1 - progress);
    return {
      date: `T-${points - index}`,
      marketCap: Math.max(trend + wave, 0),
      // A drawn price path has no traded volume.
      volume: null,
    };
  });
}
