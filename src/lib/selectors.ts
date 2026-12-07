import type { MarketPoint, Token } from "@/lib/types";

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
    if (token.score.total < filters.minScore) return false;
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

/** Derives a token-level chart from its normalised sparkline. */
export function priceSeries(token: Token, points = 40): MarketPoint[] {
  const anchor = token.metrics.price;
  const spread = token.metrics.change7d / 100;
  return Array.from({ length: points }, (_, index) => {
    const progress = index / (points - 1);
    const target = anchor * (1 + spread * (progress - 1));
    const wave = Math.sin(progress * Math.PI * 2.1 + token.symbol.length) * anchor * 0.028;
    return {
      date: `T-${points - index}`,
      marketCap: Math.max(target + wave, anchor * 0.2),
      volume: 0,
    };
  });
}
