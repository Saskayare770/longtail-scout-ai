import { describe, expect, it } from "vitest";
import {
  candlesFrom,
  isSolanaAddress,
  marketChartPoints,
  marketChartWindows,
  sectorFromCategories,
  signalsFrom,
  tierFor,
  toToken,
  tokenChartWindows,
  tradesFrom,
} from "@/lib/data/coingecko/derive";
import { snapshotFromTokenData, type LiveTokenSnapshot } from "@/lib/data/coingecko/normalize";

const AS_OF = "2026-12-07T12:00:00.000Z";
const MINT = "AAAAaaaa1111111111111111111111111111111111";
const WSOL = "So11111111111111111111111111111111111111112";

function snapshot(patch: Partial<LiveTokenSnapshot["metrics"]> = {}, extra: Partial<LiveTokenSnapshot> = {}): LiveTokenSnapshot {
  return {
    address: MINT,
    symbol: "alpha",
    name: "Alpha",
    imageUrl: null,
    profile: { categories: ["Meme", "Solana Ecosystem"], description: "A test token.", coingeckoId: null },
    topPool: { address: "POOL1", name: "ALPHA / SOL", dex: "raydium", createdAt: "2026-11-27T12:00:00Z" },
    metrics: {
      price: 0.0123,
      change1h: 1.5,
      change24h: -3.25,
      change7d: null,
      marketCap: 10_000_000,
      fdv: 12_000_000,
      volume24h: 2_500_000,
      liquidity: 420_000,
      holders: 4641,
      ageDays: 10,
      ...patch,
    },
    risk: { mintAuthority: "no", freezeAuthority: "no", honeypot: "unknown", top10HolderPct: 21.7, gtScore: 68 },
    source: "coingecko",
    asOf: AS_OF,
    ...extra,
  };
}

describe("isSolanaAddress", () => {
  it("accepts base58 mints and rejects anything that could reach the API path", () => {
    expect(isSolanaAddress(WSOL)).toBe(true);
    expect(isSolanaAddress(MINT)).toBe(true);
    expect(isSolanaAddress("jup")).toBe(false);
    expect(isSolanaAddress("../../key")).toBe(false);
    expect(isSolanaAddress(`${MINT}/info`)).toBe(false);
    expect(isSolanaAddress("0OIl" + MINT.slice(4))).toBe(false); // 0, O, I, l are not base58
  });
});

describe("sectorFromCategories", () => {
  it("maps known categories and falls back to Other", () => {
    expect(sectorFromCategories(["Meme", "Solana Ecosystem"])).toBe("Meme");
    expect(sectorFromCategories(["Cat-Themed"])).toBe("Meme");
    expect(sectorFromCategories(["AI Agents"])).toBe("AI");
    expect(sectorFromCategories(["Decentralized Exchange (DEX)"])).toBe("DeFi");
    expect(sectorFromCategories(["Liquid Staking Tokens"])).toBe("LST");
    expect(sectorFromCategories(["Solana Ecosystem"])).toBe("Other");
    expect(sectorFromCategories([])).toBe("Other");
  });

  it("does not match words that only contain a keyword", () => {
    expect(sectorFromCategories(["Verification"])).toBe("Other"); // contains "cat"
    expect(sectorFromCategories(["Player Owned"])).toBe("Other"); // contains "layer"
  });
});

describe("tierFor", () => {
  it("buckets by market cap, then FDV, and defaults to long tail", () => {
    expect(tierFor(2_000_000_000, null)).toBe("major");
    expect(tierFor(null, 300_000_000)).toBe("mid");
    expect(tierFor(5_000_000, 900_000_000)).toBe("longtail");
    expect(tierFor(null, null)).toBe("longtail");
  });
});

describe("toToken", () => {
  it("builds a live token with provenance, score and separate risk", () => {
    const token = toToken(snapshot());
    expect(token).toMatchObject({
      id: MINT,
      slug: MINT,
      symbol: "ALPHA",
      sector: "Meme",
      tier: "longtail",
      source: "coingecko",
      dataAsOf: AS_OF,
      mint: MINT,
      pool: "ALPHA / SOL · raydium",
      verified: false,
      listedAt: "2026-11-27T12:00:00Z",
      sparkline: null,
    });
    expect(token.metrics.turnover).toBeCloseTo(0.25, 10);
    expect(token.metrics.socialVelocity).toBeNull();
    expect(token.score.scoredAt).toBe(AS_OF);
    expect(token.score.total).not.toBeNull();
    // Honeypot unknown → one unconfirmed check → never "low".
    expect(token.riskUnknown).toBe(1);
    expect(token.risk).toBe("medium");
    expect(token.riskNotes).toContain("Honeypot check unknown");
  });

  it("leaves turnover unknown without a market cap and marks CoinGecko-listed tokens verified", () => {
    const token = toToken(snapshot({ marketCap: null }, { profile: { categories: [], description: null, coingeckoId: "alpha" } }));
    expect(token.metrics.turnover).toBeNull();
    expect(token.verified).toBe(true);
    expect(token.sector).toBe("Other");
    expect(token.score.factors.find((factor) => factor.key === "marketCap")?.value).toBeNull();
  });

  it("raises risk on confirmed flags", () => {
    const token = toToken(
      snapshot({}, { risk: { mintAuthority: "yes", freezeAuthority: "yes", honeypot: "yes", top10HolderPct: 80, gtScore: null } }),
    );
    expect(token.metrics.safetyFlags).toBe(4);
    expect(token.risk).toBe("high");
  });
});

describe("charts", () => {
  const day = 86_400;
  const hour = 3_600;
  const now = 1_796_601_600;
  const daily = { data: { attributes: { ohlcv_list: Array.from({ length: 40 }, (_, i) => [now - i * day, 1, 1, 1, 1 + i / 100, 10]) } } };
  const hourly = { data: { attributes: { ohlcv_list: Array.from({ length: 200 }, (_, i) => [now - i * hour, 1, 1, 1, 2 + i / 1000, 5]) } } };

  it("candlesFrom sorts oldest first and drops bad rows", () => {
    const candles = candlesFrom({ data: { attributes: { ohlcv_list: [[now, 1, 1, 1, 2, 3], [now - day, 1, 1, 1, 1, 3], ["x"], [now - 2 * day, 1, 1, 1, 0, 1]] } } });
    expect(candles.map((c) => c.close)).toEqual([1, 2]);
    expect(candlesFrom(null)).toEqual([]);
  });

  it("tokenChartWindows fills each window from real candles only", () => {
    const windows = tokenChartWindows(daily, hourly);
    expect(windows["24H"]).toHaveLength(24);
    expect(windows["7D"]).toHaveLength(8);
    expect(windows["30D"]).toHaveLength(30);
    expect(windows["90D"]).toHaveLength(40);
    // Daily points carry a date; hourly points carry a UTC time.
    expect(windows["7D"]?.at(-1)?.date).toBe(new Date(now * 1000).toISOString().slice(0, 10));
    expect(windows["24H"]?.at(-1)?.date).toBe(new Date(now * 1000).toISOString().slice(0, 16));
    expect(tokenChartWindows(null, null)).toEqual({});
  });

  it("marketChartPoints pairs prices with volumes", () => {
    const points = marketChartPoints({ prices: [[2000, 61.2], [1000, 60]], total_volumes: [[1000, 5], [2000, 7]] }, "hour");
    expect(points).toEqual([
      { date: new Date(1000).toISOString().slice(0, 16), marketCap: 60, volume: 5 },
      { date: new Date(2000).toISOString().slice(0, 16), marketCap: 61.2, volume: 7 },
    ]);
    expect(marketChartPoints({ prices: [[86_400_000, 60]] }, "day")[0].date).toBe("1970-01-02");
    // A price without a matching volume keeps an unknown volume, never 0.
    expect(marketChartPoints({ prices: [[1000, 60]], total_volumes: [[2000, 7]] }, "hour")[0].volume).toBeNull();
    const [candle] = tokenChartWindows(null, { data: { attributes: { ohlcv_list: [[1, 1, 1, 1, 0.5], [2, 1, 1, 1, 0.6, 9]] } } })["24H"] ?? [];
    expect(candle?.volume).toBeNull();
    expect(marketChartPoints({}, "day")).toEqual([]);
    expect(marketChartWindows([], [])).toEqual({});
  });
});

describe("tradesFrom", () => {
  const trade = (attributes: Record<string, unknown>) => ({ type: "trade", attributes });
  const body = {
    data: [
      trade({ kind: "buy", tx_hash: "t1", volume_in_usd: "120.5", price_to_in_usd: "0.0123", to_token_address: MINT, from_token_address: WSOL, tx_from_address: "W1", block_timestamp: "2026-12-07T11:00:00Z" }),
      trade({ kind: "sell", tx_hash: "t2", volume_in_usd: "80", price_from_in_usd: "0.0122", from_token_address: MINT, to_token_address: WSOL, tx_from_address: "W2", block_timestamp: "2026-12-07T11:30:00Z" }),
      trade({ kind: "buy", tx_hash: "t3", volume_in_usd: "1", price_to_in_usd: "1", to_token_address: MINT, block_timestamp: "2026-12-07T11:40:00Z", is_anomalous: true }),
      trade({ kind: "buy", tx_hash: "t4", volume_in_usd: "1", price_to_in_usd: "61", to_token_address: WSOL, block_timestamp: "2026-12-07T11:45:00Z" }),
      trade({ kind: "swap", tx_hash: "t5" }),
    ],
  };

  it("keeps real trades of this token, newest first, with the right side and price", () => {
    const trades = tradesFrom(body, MINT);
    expect(trades.map((t) => t.id)).toEqual(["t2", "t1"]);
    expect(trades[0]).toMatchObject({ side: "sell", amountUsd: 80, price: 0.0122, wallet: "W2" });
    expect(trades[1]).toMatchObject({ side: "buy", amountUsd: 120.5, price: 0.0123 });
    expect(tradesFrom(null, MINT)).toEqual([]);
  });
});

describe("signalsFrom", () => {
  it("fires only the rules the data supports, with the measured value", () => {
    const busy = toToken(snapshot({ volume24h: 15_000_000, change1h: 12, liquidity: 2_000_000, ageDays: 1 }));
    const kinds = signalsFrom([busy]).map((signal) => signal.id.split(":")[1]).sort();
    expect(kinds).toEqual(["depth", "move1h", "new", "turnover"]);
    const turnover = signalsFrom([busy]).find((signal) => signal.id.endsWith(":turnover"));
    expect(turnover?.detail).toBe("24h volume is 150% of market cap.");
  });

  it("ranks deeper pools higher and ignores pools worth more than the whole market cap", () => {
    const depth = (liquidity: number) => signalsFrom([toToken(snapshot({ liquidity, volume24h: 0, change1h: 0, ageDays: 30 }))]).find((s) => s.id.endsWith(":depth"));
    // The snapshot's market cap is $10M.
    expect(depth(1_000_000)?.strength).toBe(46);
    expect(depth(5_000_000)?.strength).toBe(70);
    expect(depth(10_000_000)?.detail).toBe("Pool liquidity is 100.0% of market cap.");
    // Wrapped SOL style: pools far above the cap mean the figures describe different supplies.
    expect(depth(190_000_000)).toBeUndefined();
    expect(depth(500_000)).toBeUndefined();
  });

  it("stays silent when the inputs are missing", () => {
    const quiet = toToken(snapshot({ volume24h: null, change1h: null, liquidity: null, ageDays: null, marketCap: null }));
    expect(signalsFrom([quiet])).toEqual([]);
  });

  it("labels young pools as such and carries the data time instead of a fake 'just now'", () => {
    const young = toToken(snapshot({ ageDays: 1 }));
    const signal = signalsFrom([young]).find((item) => item.id.endsWith(":new"));
    expect(signal?.kind).toBe("young_pool");
    for (const item of signalsFrom([young])) expect(item.asOf).toBe(young.dataAsOf);
  });
});

describe("snapshotFromTokenData", () => {
  it("reads token totals and takes price changes from the deepest included pool", () => {
    const body = {
      data: {
        id: `solana_${MINT}`,
        type: "token",
        attributes: { address: MINT, name: "Alpha", symbol: "ALPHA", price_usd: "0.02", market_cap_usd: null, fdv_usd: "9000000", total_reserve_in_usd: "500000", volume_usd: { h24: "750000" }, coingecko_coin_id: null },
      },
      included: [
        { id: "solana_P1", type: "pool", attributes: { address: "P1", name: "ALPHA / USDC", reserve_in_usd: "1000", price_change_percentage: { h1: "9", h24: "90" } } },
        { id: "solana_P2", type: "pool", attributes: { address: "P2", name: "ALPHA / SOL", reserve_in_usd: "480000", pool_created_at: "2026-12-01T12:00:00Z", price_change_percentage: { h1: "1.1", h24: "-4" } }, relationships: { dex: { data: { id: "orca" } } } },
      ],
    };
    const snap = snapshotFromTokenData(body, AS_OF);
    expect(snap?.topPool).toMatchObject({ address: "P2", dex: "orca" });
    expect(snap?.metrics).toMatchObject({ price: 0.02, marketCap: null, fdv: 9_000_000, liquidity: 500_000, volume24h: 750_000, change1h: 1.1, change24h: -4, ageDays: 6 });
    expect(snapshotFromTokenData({ data: null }, AS_OF)).toBeNull();
  });
});
