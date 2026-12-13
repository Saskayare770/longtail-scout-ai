import { describe, expect, it } from "vitest";
import {
  filterLongtail,
  isPegged,
  largestCoins,
  listContext,
  MOVER_MIN_LIQUIDITY,
  MOVER_MIN_VOLUME,
  priceSeries,
  resample,
  rotationOf,
  scannerPicks,
  sectorChange,
  sectorsIn,
  sumKnown,
  topMovers,
  unverifiedChecks,
} from "@/lib/selectors";
import { MOCK_MARKET, marketWindow } from "@/lib/mock/market";
import { TOKENS } from "@/lib/mock/tokens";
import { computeScore } from "@/lib/score";
import type { Token } from "@/lib/types";

const permissive = {
  minLiquidity: 0,
  maxAgeDays: 100_000,
  minHolders: 0,
  minScore: 0,
  sectors: [] as string[],
  includeHighRisk: true,
};

describe("filterLongtail", () => {
  it("returns every token with a permissive filter set", () => {
    expect(filterLongtail(TOKENS, permissive)).toHaveLength(TOKENS.length);
  });

  it("excludes high-risk tokens by default", () => {
    const result = filterLongtail(TOKENS, { ...permissive, includeHighRisk: false });
    expect(result.every((token) => token.risk !== "high")).toBe(true);
    expect(result.length).toBeLessThan(TOKENS.length);
  });

  it("applies a liquidity floor", () => {
    const result = filterLongtail(TOKENS, { ...permissive, minLiquidity: 1_000_000 });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((token) => token.metrics.liquidity !== null && token.metrics.liquidity >= 1_000_000)).toBe(true);
  });

  it("applies a score floor", () => {
    const result = filterLongtail(TOKENS, { ...permissive, minScore: 80 });
    expect(result.every((token) => token.score.total !== null && token.score.total >= 80)).toBe(true);
  });

  it("keeps unscored tokens out of a score floor but in an open filter", () => {
    const base = TOKENS[0];
    const unscored: Token = {
      ...base,
      id: "unscored",
      score: computeScore({ price: base.metrics.price }, { now: base.score.scoredAt, asOf: base.score.dataAsOf }),
    };
    expect(unscored.score.total).toBeNull();
    expect(filterLongtail([unscored], { ...permissive, minScore: 10 })).toHaveLength(0);
    expect(filterLongtail([unscored], { ...permissive, minScore: 0 })).toHaveLength(1);
  });

  it("applies an age ceiling", () => {
    const result = filterLongtail(TOKENS, { ...permissive, maxAgeDays: 100 });
    result.forEach((token) => expect(token.metrics.ageDays).toBeLessThanOrEqual(100));
  });

  it("restricts to an allow-list of sectors", () => {
    const result = filterLongtail(TOKENS, { ...permissive, sectors: ["Meme"] });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((token) => token.sector === "Meme")).toBe(true);
  });

  it("combines constraints rather than OR-ing them", () => {
    const result = filterLongtail(TOKENS, {
      ...permissive,
      sectors: ["Meme"],
      minScore: 70,
      minLiquidity: 500_000,
    });
    result.forEach((token) => {
      expect(token.sector).toBe("Meme");
      expect(token.score.total).toBeGreaterThanOrEqual(70);
      expect(token.metrics.liquidity).toBeGreaterThanOrEqual(500_000);
    });
  });

  it("can return an empty set", () => {
    expect(filterLongtail(TOKENS, { ...permissive, minLiquidity: 1e12 })).toEqual([]);
  });

  it("does not mutate the source array", () => {
    const snapshot = TOKENS.map((token: Token) => token.id);
    filterLongtail(TOKENS, permissive);
    expect(TOKENS.map((token) => token.id)).toEqual(snapshot);
  });
});

describe("Overview picks", () => {
  const withMetrics = (token: Token, metrics: Partial<Token["metrics"]>, total: number | null = token.score.total): Token => ({
    ...token,
    metrics: { ...token.metrics, ...metrics },
    score: { ...token.score, total },
  });

  it("ranks scanner highlights by score before cutting, like the Scanner, unscored last", () => {
    // Market-cap order would put the biggest coin first; the picks follow the score instead.
    const [a, b, c, d] = TOKENS;
    const tokens = [withMetrics(a, { marketCap: 9e9 }, 40), withMetrics(b, { marketCap: 5e9 }, null), withMetrics(c, { marketCap: 1e6 }, 90), withMetrics(d, { marketCap: 2e6 }, 70)];
    expect(scannerPicks(tokens, permissive, 3).map((token) => token.score.total)).toEqual([90, 70, 40]);
    expect(scannerPicks(tokens, permissive, 10).at(-1)?.score.total).toBeNull();
  });

  it("recognises stablecoins and pegged tokens by price, not by sector", () => {
    const token = TOKENS[0];
    expect(isPegged(withMetrics(token, { price: 0.9998, change7d: 0.02 }))).toBe(true);
    expect(isPegged(withMetrics(token, { price: 1.001, change7d: null, change24h: 0.1 }))).toBe(true);
    expect(isPegged(withMetrics(token, { price: 1.01, change7d: 14 }))).toBe(false); // a $1 token that moves
    expect(isPegged(withMetrics(token, { price: 1.17, change7d: 0.1 }))).toBe(false); // EUR stablecoin in USD
    expect(isPegged(withMetrics(token, { price: null }))).toBe(false);
    expect(isPegged(withMetrics(token, { price: 1, change7d: null, change24h: null }))).toBe(false);
    // A yield-bearing dollar token above $1 that barely moves, vs a big coin that moved.
    expect(isPegged(withMetrics(token, { price: 1.15, change24h: 0.04, change7d: 0.2 }))).toBe(true);
    expect(isPegged(withMetrics(token, { price: 3704, change24h: 1.3, change7d: 0.4 }))).toBe(false);
  });

  it("lists the largest coins by market cap without stablecoins or unknown caps", () => {
    const [a, b, c, d] = TOKENS;
    const tokens = [
      withMetrics(a, { marketCap: 2e9, price: 50, change7d: 3 }),
      withMetrics(b, { marketCap: 9e9, price: 1, change7d: 0 }),
      withMetrics(c, { marketCap: null, price: 3, change7d: 1 }),
      withMetrics(d, { marketCap: 4e9, price: 0.2, change7d: -5 }),
    ];
    expect(largestCoins(tokens, 5).map((token) => token.id)).toEqual([d.id, a.id]);
    expect(largestCoins(tokens, 1)).toHaveLength(1);
  });

  it("ranks movers only among tokens with real trading, unknown figures left out", () => {
    const [a, b, c, d, e, f] = TOKENS;
    const traded = { volume24h: MOVER_MIN_VOLUME, liquidity: MOVER_MIN_LIQUIDITY };
    const tokens = [
      withMetrics(a, { ...traded, change24h: 40 }),
      withMetrics(b, { ...traded, change24h: -30 }),
      withMetrics(c, { volume24h: 13, liquidity: 0, change24h: 250 }), // a few dollars moved the price
      withMetrics(d, { volume24h: 5e6, liquidity: null, change24h: 900 }), // liquidity unknown
      withMetrics(e, { ...traded, change24h: null }),
      withMetrics(f, { volume24h: 2e6, liquidity: 4e5, change24h: 12 }),
    ];
    expect(topMovers(tokens, "up", 4).map((token) => token.id)).toEqual([a.id, f.id, b.id]);
    expect(topMovers(tokens, "down", 1).map((token) => token.id)).toEqual([b.id]);
  });
});

describe("resample", () => {
  it("returns the input when it already fits", () => {
    const short = [1, 2, 3];
    expect(resample(short, 10)).toBe(short);
  });

  it("downsamples to the requested count", () => {
    const long = Array.from({ length: 100 }, (_, index) => index);
    expect(resample(long, 24)).toHaveLength(24);
  });

  it("keeps the original endpoints", () => {
    const long = Array.from({ length: 64 }, (_, index) => index * 2);
    const result = resample(long, 8);
    expect(result[0]).toBe(0);
    expect(result[result.length - 1]).toBe(126);
  });

  it("stays monotonic for monotonic input", () => {
    const long = Array.from({ length: 50 }, (_, index) => index);
    const result = resample(long, 12);
    for (let index = 1; index < result.length; index += 1) {
      expect(result[index]).toBeGreaterThanOrEqual(result[index - 1]);
    }
  });
});

describe("mock market snapshot", () => {
  it("ends the series on today's totals", () => {
    const last = MOCK_MARKET.capSeries[MOCK_MARKET.capSeries.length - 1];
    expect(last.marketCap).toBe(MOCK_MARKET.totalMarketCap);
    expect(last.volume).toBe(MOCK_MARKET.volume24h);
  });

  it("totals the token universe", () => {
    const summed = TOKENS.reduce((acc, token) => acc + (token.metrics.marketCap as number), 0);
    expect(MOCK_MARKET.totalMarketCap).toBe(summed);
  });

  it("has a strictly positive market cap everywhere", () => {
    MOCK_MARKET.capSeries.forEach((point) => {
      expect(point.marketCap).toBeGreaterThan(0);
      expect(Number.isFinite(point.marketCap)).toBe(true);
    });
  });

  it("sector shares sum to roughly 100%", () => {
    const share = MOCK_MARKET.rotation.reduce((acc, item) => acc + (item.marketShare ?? 0), 0);
    expect(share).toBeGreaterThan(99);
    expect(share).toBeLessThan(101);
  });

  it("keeps breadth within 0–100", () => {
    MOCK_MARKET.rotation.forEach((item) => {
      expect(item.breadth).toBeGreaterThanOrEqual(0);
      expect(item.breadth).toBeLessThanOrEqual(100);
    });
  });
});

describe("marketWindow", () => {
  it("returns 7 points for the 7D window", () => {
    expect(marketWindow("7D")).toHaveLength(7);
  });

  it("returns the full 30-day series for 30D", () => {
    expect(marketWindow("30D")).toHaveLength(MOCK_MARKET.capSeries.length);
  });

  it("expands 90D beyond the stored series", () => {
    expect(marketWindow("90D").length).toBeGreaterThan(MOCK_MARKET.capSeries.length);
  });

  it("produces 24 hourly points for 24H", () => {
    expect(marketWindow("24H")).toHaveLength(24);
  });

  it("never returns non-finite values", () => {
    (["24H", "7D", "30D", "90D"] as const).forEach((window) => {
      marketWindow(window).forEach((point) => {
        expect(Number.isFinite(point.marketCap)).toBe(true);
        expect(Number.isFinite(point.volume)).toBe(true);
      });
    });
  });
});

describe("priceSeries", () => {
  const withChange = (change7d: number): Token => {
    const base = TOKENS[0];
    return { ...base, metrics: { ...base.metrics, change7d } };
  };

  it("ends exactly at the quoted price", () => {
    TOKENS.forEach((token) => {
      const series = priceSeries(token, 40);
      expect(series.at(-1)?.marketCap).toBeCloseTo(token.metrics.price as number, 10);
    });
  });

  it("starts at the price implied by the 7-day change", () => {
    const token = withChange(50);
    const first = priceSeries(token, 40)[0].marketCap;
    const implied = (token.metrics.price as number) / 1.5;
    expect(Math.abs(first - implied) / implied).toBeLessThan(0.03);
  });

  it("stays positive and never flattens to a floor after a large gain", () => {
    const series = priceSeries(withChange(189.4), 40).map((point) => point.marketCap);
    expect(series.every((value) => value > 0)).toBe(true);
    const distinct = new Set(series.slice(0, 20).map((value) => value.toPrecision(6)));
    expect(distinct.size).toBe(20);
  });

  it("handles losses and flat weeks", () => {
    [-60, -3.4, 0].forEach((change) => {
      const series = priceSeries(withChange(change), 28);
      expect(series).toHaveLength(28);
      expect(series.every((point) => Number.isFinite(point.marketCap) && point.marketCap > 0)).toBe(true);
    });
  });

  it("returns a single finite point when asked for one", () => {
    const series = priceSeries(TOKENS[0], 1);
    expect(series).toHaveLength(1);
    expect(series[0].marketCap).toBeCloseTo(TOKENS[0].metrics.price as number, 10);
  });

  it("draws nothing when the price or 7-day change is missing", () => {
    expect(priceSeries({ ...TOKENS[0], metrics: { ...TOKENS[0].metrics, change7d: null } })).toEqual([]);
    expect(priceSeries({ ...TOKENS[0], metrics: { ...TOKENS[0].metrics, price: null } })).toEqual([]);
  });
});

describe("missing data in filters and totals", () => {
  const base = TOKENS[0];
  const withMetrics = (patch: Partial<Token["metrics"]>): Token => ({ ...base, metrics: { ...base.metrics, ...patch } });

  it("in strict mode, never lets an unverifiable value pass an active threshold", () => {
    const strict = { ...permissive, requireVerified: true };
    expect(filterLongtail([withMetrics({ liquidity: null })], { ...strict, minLiquidity: 1 })).toHaveLength(0);
    expect(filterLongtail([withMetrics({ liquidity: null })], { ...strict, minLiquidity: 0 })).toHaveLength(1);
    expect(filterLongtail([withMetrics({ holders: null })], { ...strict, minHolders: 1 })).toHaveLength(0);
    expect(filterLongtail([withMetrics({ ageDays: null })], strict)).toHaveLength(0);
  });

  it("by default keeps tokens with missing values and reports them as unverified", () => {
    const lenient = { ...permissive, minLiquidity: 1, minHolders: 1 };
    const token = withMetrics({ liquidity: null, holders: null, ageDays: null });
    expect(filterLongtail([token], lenient)).toHaveLength(1);
    expect(unverifiedChecks(token, lenient)).toEqual(["liquidity", "age", "holders"]);
    expect(unverifiedChecks(base, lenient)).toEqual([]);
    // A known value still has to pass on its merits.
    expect(filterLongtail([withMetrics({ liquidity: 0 })], lenient)).toHaveLength(0);
  });

  it("sumKnown skips missing values and reports none as null", () => {
    expect(sumKnown([1, null, 2, undefined, Number.NaN])).toBe(3);
    expect(sumKnown([null, undefined])).toBeNull();
    expect(sumKnown([])).toBeNull();
    expect(sumKnown([0])).toBe(0);
  });

  it("rotationOf uses known values only", () => {
    const rows = rotationOf([
      withMetrics({ marketCap: 100, volume24h: 10, change24h: 5 }),
      withMetrics({ marketCap: null, volume24h: null, change24h: null }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ marketShare: 100, volumeShare: 100, change24h: 5, breadth: 100, tokens: 2 });
  });

  it("never reports a flat 0% change or 0% breadth for a sector with no known 24h change", () => {
    const known = { ...withMetrics({ marketCap: 300, volume24h: 30, change24h: -2 }), sector: "Meme" as const };
    const unknown = { ...withMetrics({ marketCap: 100, volume24h: 10, change24h: null }), sector: "AI" as const };
    const rows = rotationOf([known, unknown]);
    expect(rows.map((row) => row.sector)).toEqual(["Meme", "AI"]);
    expect(rows[0]).toMatchObject({ change24h: -2, breadth: 0, marketShare: 75, volumeShare: 75 });
    // The sector stays listed with its shares; what nobody reported is null ("—"), not 0%.
    expect(rows[1]).toMatchObject({ change24h: null, breadth: null, marketShare: 25, volumeShare: 25, tokens: 1 });
    expect(sectorChange([unknown])).toBeNull();
    expect(sectorChange([known, unknown])).toEqual({ change24h: -2, breadth: 0 });
  });

  it("leaves a share null when no token in the sector reported it, and sorts it last", () => {
    const capped = { ...withMetrics({ marketCap: 300, volume24h: null, change24h: 1 }), sector: "Meme" as const };
    const blank = { ...withMetrics({ marketCap: null, volume24h: 10, change24h: 2 }), sector: "AI" as const };
    const rows = rotationOf([blank, capped]);
    expect(rows.map((row) => row.sector)).toEqual(["Meme", "AI"]);
    expect(rows[0]).toMatchObject({ marketShare: 100, volumeShare: null });
    expect(rows[1]).toMatchObject({ marketShare: null, volumeShare: 100 });
  });

  it("draws price paths without inventing a traded volume", () => {
    const [token] = TOKENS;
    expect(priceSeries(token).every((point) => point.volume === null)).toBe(true);
  });

  it("sectorsIn lists each sector once, sorted", () => {
    expect(sectorsIn([{ sector: "Meme" }, { sector: "DeFi" }, { sector: "Meme" }])).toEqual(["DeFi", "Meme"]);
  });
});

describe("listContext (a token page's rank, peers and shared symbols)", () => {
  const item = (id: string, patch: { symbol?: string; sector?: (typeof TOKENS)[number]["sector"]; marketCap?: number | null; mint?: string; coingeckoId?: string | null } = {}) => ({
    id,
    slug: id,
    name: `Name ${id}`,
    symbol: patch.symbol ?? id.toUpperCase(),
    mint: patch.mint ?? `Mint${id}`,
    coingeckoId: patch.coingeckoId === undefined ? id : patch.coingeckoId,
    sector: patch.sector ?? "Meme",
    metrics: { marketCap: patch.marketCap === undefined ? 1_000 : patch.marketCap },
  });
  const list = [
    item("small", { marketCap: 10 }),
    item("big", { marketCap: 9_000 }),
    item("unknown-cap", { marketCap: null }),
    item("mid", { marketCap: 500, symbol: "TWIN" }),
    item("other-twin", { marketCap: 800, symbol: "twin", sector: "DeFi" }),
    item("defi", { sector: "DeFi" }),
  ];

  it("ranks by market cap within the list's sector for the token, unknown caps last", () => {
    const context = listContext(list, { id: "mid", mint: "Mintmid", coingeckoId: "mid", symbol: "TWIN", sector: "Meme" });
    expect(context.sector).toBe("Meme");
    expect(context.rank).toBe(2);
    expect(context.sectorSize).toBe(4);
    expect(context.peers.map((peer) => peer.id)).toEqual(["big", "small", "unknown-cap"]);
    expect(context.sameSymbol).toEqual([{ slug: "other-twin", name: "Name other-twin", mint: "Mintother-twin" }]);
  });

  it("finds the token by mint or CoinGecko id and uses the list's sector", () => {
    // Opened by mint, with another sector on the page: the list's view wins, so rank, peers and badge agree.
    const byMint = listContext(list, { id: "Mintdefi", mint: "Mintdefi", coingeckoId: null, symbol: "DEFI", sector: "Other" });
    expect(byMint.sector).toBe("DeFi");
    expect(byMint.rank).toBe(1);
    expect(byMint.peers.map((peer) => peer.id)).toEqual(["other-twin"]);
    const byCoinId = listContext(list, { id: "SomeMint", mint: "SomeMint", coingeckoId: "big", symbol: "BIG", sector: "Meme" });
    expect(byCoinId.rank).toBe(1);
  });

  it("says rank 0 for a token the list does not have, with peers from its own sector", () => {
    const context = listContext(list, { id: "NewMint", mint: "NewMint", coingeckoId: null, symbol: "NEW", sector: "Meme" }, 2);
    expect(context.rank).toBe(0);
    expect(context.sectorSize).toBe(4);
    expect(context.peers.map((peer) => peer.id)).toEqual(["big", "mid"]);
    expect(context.sameSymbol).toEqual([]);
  });

  it("gives the browser's list tokens the same answer as the server's full tokens", () => {
    const token = TOKENS[3];
    const server = listContext(TOKENS, token);
    const browser = listContext(
      TOKENS.map(({ score, ...rest }) => ({ ...rest, scoredAt: score.scoredAt })),
      token,
    );
    expect(browser.rank).toBe(server.rank);
    expect(browser.sectorSize).toBe(server.sectorSize);
    expect(browser.peers.map((peer) => peer.id)).toEqual(server.peers.map((peer) => peer.id));
    expect(browser.sameSymbol).toEqual(server.sameSymbol);
  });
});
