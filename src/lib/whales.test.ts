import { describe, expect, it } from "vitest";
import {
  DUE_GRACE_MS,
  dueWhaleMints,
  HOT_TRADES,
  isRoutingToken,
  isSkippedListed,
  minLabel,
  netFlow,
  parseWhaleQuery,
  pickFromPools,
  sortFlows,
  WARM_TRADES,
  watchedWhaleMints,
  WHALE_WATCH_MAX,
  WHALE_INTERVAL_MS,
  whaleFeedUrl,
  whaleInterval,
  type PoolToken,
  type TopPool,
  type WhaleCandidate,
  type WhaleSchedule,
} from "@/lib/whales";

const MINT_A = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const MINT_C = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WSOL = "So11111111111111111111111111111111111111112";

function token(
  mint: string,
  volume: number | null,
  metrics: Partial<WhaleCandidate["metrics"]> = {},
  sector: WhaleCandidate["sector"] = "Meme",
): WhaleCandidate {
  return {
    mint,
    slug: mint.slice(0, 6).toLowerCase(),
    symbol: mint.slice(0, 3),
    name: mint,
    image: null,
    sector,
    metrics: { volume24h: volume, liquidity: 1e6, price: 2, change24h: 4, change7d: -8, ...metrics } as WhaleCandidate["metrics"],
  };
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function mintOf(index: number): string {
  return `${BASE58[Math.floor(index / BASE58.length) % BASE58.length]}${BASE58[index % BASE58.length]}`.padEnd(44, "z");
}

function poolToken(mint: string, symbol: string, priceUsd: number | null = 2, name = `${symbol} token`, coinId: string | null = symbol.toLowerCase()): PoolToken {
  return { mint, symbol, name, image: null, priceUsd, coinId };
}

const SOL = poolToken(WSOL, "SOL", 200, "Wrapped SOL");
const USD = poolToken(USDC, "USDC", 1, "USD Coin");

function pool(volume24h: number | null, base: PoolToken, quote: PoolToken = SOL, liquidityUsd: number | null = 1e7): TopPool {
  return { volume24h, liquidityUsd, base, quote };
}

describe("pickFromPools", () => {
  it("ranks tokens by the summed 24h volume of their pools, leaving out quote, stable and staked-SOL tokens", () => {
    const a = poolToken(MINT_A, "AAA");
    const b = poolToken(MINT_B, "BBB");
    const picks = pickFromPools(
      [
        pool(9e9, SOL, USD), // SOL/USDC: nothing to follow
        pool(5e6, a),
        pool(4e6, b),
        pool(3e6, a, USD), // A's second pool: 8e6 in all
        pool(9e8, poolToken(mintOf(1), "USDX", 1.001, "Some Dollar")), // stablecoin by price and name
        pool(9e8, poolToken(mintOf(2), "hSOL", 230)), // staked SOL by symbol and price
        pool(9e8, poolToken(mintOf(3), "jitoSOL", 230), USD),
        pool(null, poolToken(mintOf(4), "NOV")), // unknown volume
        pool(0, poolToken(mintOf(5), "ZERO")),
        pool(9e8, poolToken(mintOf(7), "NOLIQ"), SOL, 0), // bot-traded copy without liquidity
        pool(9e8, poolToken(mintOf(8), "THIN"), SOL, 200_000), // 4,500× its liquidity
        pool(9e8, poolToken(mintOf(9), "UNK"), SOL, null),
        pool(9e8, poolToken(mintOf(10), "COPY", 2, "Unlisted copy", null)), // not on CoinGecko
        pool(9e8, poolToken(mintOf(11), "SLUSD", 1.09, "Some Chain USD")), // "USD" in the symbol
        pool(9e8, poolToken("not-a-mint", "BAD")),
      ],
      new Map(),
      10,
    );
    expect(picks.map((pick) => pick.mint)).toEqual([MINT_A, MINT_B]);
    expect(picks[0]).toEqual({ mint: MINT_A, slug: MINT_A, symbol: "AAA", name: "AAA token", image: null, volume24h: 8e6 });
  });

  it("names listed tokens as the list does and drops the list's pegged, stablecoin and LST tokens", () => {
    const listed = new Map<string, WhaleCandidate>([
      [MINT_A, { ...token(MINT_A, 1), slug: "alpha", symbol: "ALPHA", name: "Alpha", image: "https://coin-images.coingecko.com/a.png" }],
      [MINT_B, token(MINT_B, 1, {}, "LST")],
      [MINT_C, token(MINT_C, 1, { price: 1, change24h: 0.01, change7d: 0.02 })],
      [mintOf(6), token(mintOf(6), 1, {}, "Payments")],
    ]);
    const picks = pickFromPools(
      [pool(5e6, poolToken(MINT_A, "A?")), pool(4e6, poolToken(MINT_B, "BBB")), pool(3e6, poolToken(MINT_C, "CCC")), pool(2e6, poolToken(mintOf(6), "PAY"))],
      listed,
      10,
    );
    expect(picks).toEqual([{ mint: MINT_A, slug: "alpha", symbol: "ALPHA", name: "Alpha", image: "https://coin-images.coingecko.com/a.png", volume24h: 5e6 }]);
  });

  it("keeps the count, highest volume first", () => {
    const pools = Array.from({ length: 30 }, (_, index) => pool(1_000 + index, poolToken(mintOf(index), `T${index}`)));
    const picks = pickFromPools(pools, new Map(), 5);
    expect(picks.map((pick) => pick.mint)).toEqual([29, 28, 27, 26, 25].map(mintOf));
    expect(pickFromPools(pools, new Map(), 0)).toEqual([]);
  });
});

describe("watchedWhaleMints", () => {
  const mintOf = (id: string) => (id === "bonk" ? MINT_C : null);

  it("counts each account once per token, places watchlist coin ids, and puts the most watched first", () => {
    const watched = watchedWhaleMints(
      [
        { tokens: [MINT_A, MINT_B], watchIds: [MINT_A, "bonk"] }, // MINT_A twice for one account: once
        { tokens: [], watchIds: ["bonk", "unknown-coin", MINT_B] },
        { tokens: [MINT_C], watchIds: [] },
      ],
      mintOf,
    );
    expect(watched).toEqual([
      { mint: MINT_C, users: 3 },
      { mint: MINT_B, users: 2 },
      { mint: MINT_A, users: 1 },
    ]);
  });

  it("leaves out routing mints, malformed ids, refused tokens and anything past the limit", () => {
    const watched = watchedWhaleMints(
      [{ tokens: [USDC, WSOL, "not a mint", MINT_A, MINT_B], watchIds: ["solana"] }],
      (id) => (id === "solana" ? WSOL : null),
      (mint) => mint === MINT_B,
    );
    expect(watched).toEqual([{ mint: MINT_A, users: 1 }]);
    const many = Array.from({ length: WHALE_WATCH_MAX + 5 }, (_, index) => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[index] + MINT_A.slice(1));
    expect(watchedWhaleMints([{ tokens: many, watchIds: [] }], () => null)).toHaveLength(WHALE_WATCH_MAX);
    expect(watchedWhaleMints([], mintOf)).toEqual([]);
  });

  it("never follows a listed stablecoin, staked SOL or pegged token", () => {
    expect(isSkippedListed(token(MINT_A, 1, {}, "Payments"))).toBe(true);
    expect(isSkippedListed(token(MINT_A, 1, {}, "LST"))).toBe(true);
    expect(isSkippedListed(token(MINT_A, 1))).toBe(false);
  });
});

describe("isRoutingToken", () => {
  it("knows the main routing mints and spots stablecoins and staked SOL by price and name", () => {
    expect(isRoutingToken(USD, 200)).toBe(true);
    expect(isRoutingToken(poolToken(mintOf(1), "EURx", 1.01, "Euro coin"), 200)).toBe(true);
    expect(isRoutingToken(poolToken(mintOf(1), "ONE", 1.0, "One token"), 200)).toBe(false);
    expect(isRoutingToken(poolToken(mintOf(1), "xUSD", 1.4, "Odd dollar"), 200)).toBe(true);
    expect(isRoutingToken(poolToken(mintOf(1), "bbSOL", 210), 200)).toBe(true);
    // A "…SOL" meme far from the SOL price, or without a SOL price to compare, is not staked SOL.
    expect(isRoutingToken(poolToken(mintOf(1), "MOONSOL", 0.0001), 200)).toBe(false);
    expect(isRoutingToken(poolToken(mintOf(1), "bbSOL", 210), null)).toBe(false);
    expect(isRoutingToken(poolToken(mintOf(1), "AAA", null), 200)).toBe(false);
  });
});

describe("whale schedule", () => {
  const MIN = 60_000;
  const NOW = Date.UTC(2026, 11, 15, 12);

  it("reads busy tokens every 10 minutes, warm ones every 20 and quiet ones every hour", () => {
    expect(whaleInterval(HOT_TRADES)).toBe(WHALE_INTERVAL_MS.hot);
    expect(whaleInterval(HOT_TRADES - 1)).toBe(WHALE_INTERVAL_MS.warm);
    expect(whaleInterval(WARM_TRADES)).toBe(WHALE_INTERVAL_MS.warm);
    expect(whaleInterval(0)).toBe(WHALE_INTERVAL_MS.quiet);
    expect(whaleInterval(0, true)).toBe(WHALE_INTERVAL_MS.warm);
    expect(whaleInterval(HOT_TRADES, true)).toBe(WHALE_INTERVAL_MS.hot);
  });

  it("takes never-read tokens first, then the most overdue, within the limit", () => {
    const schedule: WhaleSchedule[] = [
      { mint: "quiet-fresh", checkedAt: NOW - 30 * MIN, trades24h: 0, watched: false }, // 0.5 of its hour
      { mint: "quiet-due", checkedAt: NOW - 61 * MIN, trades24h: 0, watched: false },
      { mint: "hot-due", checkedAt: NOW - 25 * MIN, trades24h: 50, watched: false }, // 2.5 × its 10 minutes
      { mint: "hot-almost", checkedAt: NOW - 9 * MIN, trades24h: 50, watched: false }, // within the grace
      { mint: "warm-fresh", checkedAt: NOW - 5 * MIN, trades24h: 4, watched: false },
      { mint: "new", checkedAt: null, trades24h: 0, watched: false },
      { mint: "new-2", checkedAt: null, trades24h: 0, watched: false },
    ];
    // hot-almost: (9 + 1.5) / 10 = 1.05 of its interval; quiet-due: (61 + 1.5) / 60 ≈ 1.04.
    expect(dueWhaleMints(schedule, NOW, 10)).toEqual(["new", "new-2", "hot-due", "hot-almost", "quiet-due"]);
    expect(dueWhaleMints(schedule, NOW, 3)).toEqual(["new", "new-2", "hot-due"]);
    expect(dueWhaleMints(schedule, NOW, 0)).toEqual([]);
    expect(DUE_GRACE_MS).toBeLessThan(5 * MIN);
    // A watched token goes first on a tie, and a quiet watched one is read every 20 minutes, not 60.
    const watched: WhaleSchedule[] = [
      { mint: "a-new", checkedAt: null, trades24h: 0, watched: false },
      { mint: "z-new-watched", checkedAt: null, trades24h: 0, watched: true },
      { mint: "quiet-watched", checkedAt: NOW - 21 * MIN, trades24h: 0, watched: true },
      { mint: "quiet", checkedAt: NOW - 21 * MIN, trades24h: 0, watched: false },
    ];
    expect(dueWhaleMints(watched, NOW, 10)).toEqual(["z-new-watched", "a-new", "quiet-watched"]);
  });
});

describe("parseWhaleQuery", () => {
  const parse = (query: string) => parseWhaleQuery(new URLSearchParams(query));

  it("has defaults and accepts only the listed values", () => {
    expect(parse("source=coingecko")).toEqual({ min: 50_000, side: "all", mint: null, limit: 100, smart: false });
    expect(parse(`source=coingecko&min=500000&side=sell&mint=${MINT_A}&limit=5`)).toEqual({ min: 500_000, side: "sell", mint: MINT_A, limit: 5, smart: false });
    expect(parse("source=coingecko&smart=1")).toMatchObject({ smart: true });
    for (const bad of ["min=20000", "min=abc", "side=both", "mint=0xabc", "limit=1000", "limit=-5", "extra=1", "min=", "smart=0", "smart=yes"]) {
      expect(parse(`source=coingecko&${bad}`)).toBeNull();
    }
  });

  it("round-trips through the feed URL, leaving defaults out", () => {
    expect(whaleFeedUrl("coingecko")).toBe("/api/whales?source=coingecko");
    const url = whaleFeedUrl("coingecko", { min: 10_000, side: "buy", mint: MINT_B, limit: 300, smart: true });
    expect(url).toContain("smart=1");
    expect(parseWhaleQuery(new URL(url, "https://example.com").searchParams)).toEqual({ min: 10_000, side: "buy", mint: MINT_B, limit: 300, smart: true });
    expect(whaleFeedUrl("mock", { min: 50_000, side: "all", mint: null, limit: 100 })).toBe("/api/whales?source=mock");
  });
});

describe("flows", () => {
  it("nets buys against sells and orders by the total moved", () => {
    const counts = { buyers: 1, sellers: 1, smartBuyUsd: 0, smartSellUsd: 0 };
    const a = { mint: MINT_A, buyUsd: 100, sellUsd: 300, buys: 1, sells: 2, ...counts };
    const b = { mint: MINT_B, buyUsd: 900, sellUsd: 0, buys: 3, sells: 0, ...counts };
    expect(netFlow(a)).toBe(-200);
    expect(sortFlows([a, b]).map((flow) => flow.mint)).toEqual([MINT_B, MINT_A]);
  });

  it("labels minimum sizes", () => {
    expect(minLabel(10_000)).toBe("$10K+");
    expect(minLabel(500_000)).toBe("$500K+");
    expect(minLabel(1_000_000)).toBe("$1M+");
  });
});
