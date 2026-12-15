import { describe, expect, it } from "vitest";
import {
  minLabel,
  netFlow,
  parseWhaleQuery,
  pickWhaleTokens,
  sortFlows,
  whaleFeedUrl,
  whaleShortlist,
  type WhaleCandidate,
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

describe("whaleShortlist", () => {
  it("keeps real mints with known volume and liquidity, leaving out pegged ones, wrapped SOL, stablecoins and staked SOL", () => {
    const shortlist = whaleShortlist(
      [
        token(MINT_A, 5e6),
        token(MINT_B, 9e6),
        token(USDC, 9e9, { price: 1, change24h: 0.01, change7d: 0.02 }),
        token(WSOL, 8e9),
        token("simulated-mint", 7e9),
        token(MINT_C, null),
        token(mintOf(1), 6e9, { liquidity: null }),
        token(mintOf(2), 6e9, {}, "Payments"),
        token(mintOf(3), 6e9, {}, "LST"),
        token(MINT_A, 1), // the same mint twice counts once
      ],
      10,
    );
    expect(shortlist.map((pick) => pick.mint)).toEqual([MINT_B, MINT_A]);
  });

  it("takes half by volume and fills the rest with the deepest pools", () => {
    // Index 0–9: huge volume, shallow pools; 10–19: little volume, deep pools.
    const tokens = Array.from({ length: 20 }, (_, index) =>
      token(mintOf(index), index < 10 ? 1e9 - index : 1e3, { liquidity: index < 10 ? 1e3 : 1e8 + index }),
    );
    const shortlist = whaleShortlist(tokens, 6);
    expect(shortlist.map((pick) => pick.mint)).toEqual([0, 1, 2, 19, 18, 17].map(mintOf));
  });
});

describe("pickWhaleTokens", () => {
  it("ranks the shortlist by on-chain volume, unknown last by pool depth", () => {
    const shortlist = [
      token(MINT_A, 9e9, { liquidity: 10 }),
      token(MINT_B, 1, { liquidity: 20 }),
      token(MINT_C, 1, { liquidity: 30 }),
      token(mintOf(4), 1, { liquidity: 40 }),
    ];
    const onchain = new Map([
      [MINT_A, 100],
      [MINT_B, 5_000],
    ]);
    const picks = pickWhaleTokens(shortlist, onchain, 3);
    expect(picks.map((pick) => pick.mint)).toEqual([MINT_B, MINT_A, mintOf(4)]);
    // The stored volume is the on-chain one (null when unknown), never the list's.
    expect(picks.map((pick) => pick.volume24h)).toEqual([5_000, 100, null]);
    expect(picks[0]).toEqual({ mint: MINT_B, slug: MINT_B.slice(0, 6).toLowerCase(), symbol: "JUP", name: MINT_B, image: null, volume24h: 5_000 });
    // With no on-chain volume at all the pick is by pool depth.
    expect(pickWhaleTokens(shortlist, new Map(), 2).map((pick) => pick.mint)).toEqual([mintOf(4), MINT_C]);
  });
});

describe("parseWhaleQuery", () => {
  const parse = (query: string) => parseWhaleQuery(new URLSearchParams(query));

  it("has defaults and accepts only the listed values", () => {
    expect(parse("source=coingecko")).toEqual({ min: 50_000, side: "all", mint: null, limit: 100 });
    expect(parse(`source=coingecko&min=500000&side=sell&mint=${MINT_A}&limit=5`)).toEqual({ min: 500_000, side: "sell", mint: MINT_A, limit: 5 });
    for (const bad of ["min=20000", "min=abc", "side=both", "mint=0xabc", "limit=1000", "limit=-5", "extra=1", "min="]) {
      expect(parse(`source=coingecko&${bad}`)).toBeNull();
    }
  });

  it("round-trips through the feed URL, leaving defaults out", () => {
    expect(whaleFeedUrl("coingecko")).toBe("/api/whales?source=coingecko");
    const url = whaleFeedUrl("coingecko", { min: 10_000, side: "buy", mint: MINT_B, limit: 300 });
    expect(parseWhaleQuery(new URL(url, "https://example.com").searchParams)).toEqual({ min: 10_000, side: "buy", mint: MINT_B, limit: 300 });
    expect(whaleFeedUrl("mock", { min: 50_000, side: "all", mint: null, limit: 100 })).toBe("/api/whales?source=mock");
  });
});

describe("flows", () => {
  it("nets buys against sells and orders by the total moved", () => {
    const a = { mint: MINT_A, buyUsd: 100, sellUsd: 300, buys: 1, sells: 2 };
    const b = { mint: MINT_B, buyUsd: 900, sellUsd: 0, buys: 3, sells: 0 };
    expect(netFlow(a)).toBe(-200);
    expect(sortFlows([a, b]).map((flow) => flow.mint)).toEqual([MINT_B, MINT_A]);
  });

  it("labels minimum sizes", () => {
    expect(minLabel(10_000)).toBe("$10K+");
    expect(minLabel(500_000)).toBe("$500K+");
    expect(minLabel(1_000_000)).toBe("$1M+");
  });
});
