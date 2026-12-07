import { MOCK_NOW, MOCK_NOW_ISO } from "@/lib/mock/clock";
import { TOKENS } from "@/lib/mock/tokens";
import { averageScore } from "@/lib/score";
import type { MarketPoint, MarketSnapshot, Sector, SectorRotation } from "@/lib/types";
import { hashString, seededRandom } from "@/lib/utils";

/** Builds 30 daily cap/volume points that end on today's totals. */
function buildCapSeries(totalCap: number, totalVolume: number): MarketPoint[] {
  const rand = seededRandom(hashString("market:cap-series"));
  const days = 30;
  const points: MarketPoint[] = [];
  const endCap = totalCap;
  const startCap = totalCap / 1.184;

  for (let i = 0; i < days; i += 1) {
    const progress = i / (days - 1);
    const trend = startCap + (endCap - startCap) * progress;
    const wave = Math.sin(progress * Math.PI * 2.4) * totalCap * 0.012;
    const noise = (rand() - 0.5) * totalCap * 0.009;
    const date = new Date(MOCK_NOW.getTime() - (days - 1 - i) * 86_400_000);
    points.push({
      date: date.toISOString().slice(0, 10),
      marketCap: Math.round(trend + wave + noise),
      volume: Math.round(totalVolume * (0.62 + rand() * 0.55)),
    });
  }

  points[days - 1] = {
    date: MOCK_NOW_ISO.slice(0, 10),
    marketCap: endCap,
    volume: totalVolume,
  };
  return points;
}

function rotationFor(): SectorRotation[] {
  const bySector = new Map<Sector, { cap: number; volume: number; count: number; change: number; up: number }>();

  for (const token of TOKENS) {
    const entry = bySector.get(token.sector) ?? { cap: 0, volume: 0, count: 0, change: 0, up: 0 };
    entry.cap += token.metrics.marketCap;
    entry.volume += token.metrics.volume24h;
    entry.count += 1;
    entry.change += token.metrics.change24h;
    if (token.metrics.change24h > 0) entry.up += 1;
    bySector.set(token.sector, entry);
  }

  const totalCap = TOKENS.reduce((acc, token) => acc + token.metrics.marketCap, 0);
  const totalVolume = TOKENS.reduce((acc, token) => acc + token.metrics.volume24h, 0);

  return Array.from(bySector.entries())
    .map(([sector, entry]) => ({
      sector,
      change24h: Number((entry.change / entry.count).toFixed(2)),
      marketShare: Number(((entry.cap / totalCap) * 100).toFixed(2)),
      volumeShare: Number(((entry.volume / totalVolume) * 100).toFixed(2)),
      breadth: Number(((entry.up / entry.count) * 100).toFixed(0)),
      tokens: entry.count,
    }))
    .sort((a, b) => b.marketShare - a.marketShare);
}

const totalMarketCap = TOKENS.reduce((acc, token) => acc + token.metrics.marketCap, 0);
const totalVolume = TOKENS.reduce((acc, token) => acc + token.metrics.volume24h, 0);
const avgScore = averageScore(TOKENS);

export const MOCK_MARKET: MarketSnapshot = {
  totalMarketCap,
  volume24h: totalVolume,
  change24h: 4.18,
  change7d: 18.4,
  solPrice: 182.4,
  solChange24h: 3.12,
  solDominance: 3.42,
  longtailHeat: 78,
  tokensTracked: 2418,
  avgScore: avgScore === null ? null : Number(avgScore.toFixed(1)),
  newPools24h: 184,
  capSeries: buildCapSeries(totalMarketCap, totalVolume),
  rotation: rotationFor(),
  asOf: MOCK_NOW_ISO,
};

/** Small helper for charts that need a down-sampled window. */
export function marketWindow(granularity: "24H" | "7D" | "30D" | "90D"): MarketPoint[] {
  const series = MOCK_MARKET.capSeries;
  if (granularity === "30D") return series;
  if (granularity === "7D") return series.slice(-7);
  if (granularity === "24H") {
    return series.slice(-2).flatMap((point, index) => {
      const base = point.marketCap;
      return Array.from({ length: 12 }, (_, hour) => {
        const drift = (1 + (index === 0 ? -1 : 1) * 0.004 * hour) * base;
        return {
          date: `${point.date}T${String(hour * 2).padStart(2, "0")}:00`,
          marketCap: Math.round(drift),
          volume: Math.round(point.volume / 24),
        };
      });
    });
  }
  // 90D: extrapolate backwards from the 30-day series.
  const rand = seededRandom(hashString("market:90d"));
  const prefix: MarketPoint[] = Array.from({ length: 60 }, (_, i) => {
    const date = new Date(MOCK_NOW.getTime() - (89 - i) * 86_400_000);
    const factor = 0.71 + (i / 60) * 0.1 + (rand() - 0.5) * 0.03;
    return {
      date: date.toISOString().slice(0, 10),
      marketCap: Math.round(series[0].marketCap * factor),
      volume: Math.round(series[0].volume * factor),
    };
  });
  return [...prefix, ...series];
}
