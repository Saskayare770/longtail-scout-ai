import type { MarketPoint, Sector, Token } from "@/lib/types";

/** Sectors present in a token list, sorted. Works for any provider's data. */
export function sectorsIn(tokens: ReadonlyArray<Pick<Token, "sector">>): Sector[] {
  return Array.from(new Set(tokens.map((token) => token.sector))).sort();
}

/** Returns tokens that pass the longtail scanner filters. */
export function filterLongtail(
  tokens: Token[],
  filters: {
    minLiquidity: number;
    maxAgeDays: number;
    minHolders: number;
    minScore: number;
    sectors: string[];
    includeHighRisk: boolean;
  },
): Token[] {
  return tokens.filter((token) => {
    if (token.metrics.liquidity < filters.minLiquidity) return false;
    if (token.metrics.ageDays > filters.maxAgeDays) return false;
    if (token.metrics.holders < filters.minHolders) return false;
    // An unscored token (not enough data) never passes a score floor above 0.
    if (filters.minScore > 0 && (token.score.total === null || token.score.total < filters.minScore)) return false;
    if (filters.sectors.length > 0 && !filters.sectors.includes(token.sector)) return false;
    if (!filters.includeHighRisk && token.risk === "high") return false;
    return true;
  });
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
  const growth = Math.max(1 + token.metrics.change7d / 100, 0.01);
  const start = anchor / growth;
  return Array.from({ length: points }, (_, index) => {
    const progress = points > 1 ? index / (points - 1) : 1;
    const trend = start * Math.pow(growth, progress);
    // The wiggle fades out so the last point matches the quoted price.
    const wave = Math.sin(progress * Math.PI * 2.1 + token.symbol.length) * trend * 0.028 * (1 - progress);
    return {
      date: `T-${points - index}`,
      marketCap: Math.max(trend + wave, 0),
      volume: 0,
    };
  });
}
