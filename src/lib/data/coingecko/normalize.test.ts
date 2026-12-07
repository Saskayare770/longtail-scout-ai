import { describe, expect, it } from "vitest";
import {
  applyDailyOhlcv,
  applyTokenData,
  applyTokenInfo,
  normalizePoolList,
  riskSummary,
  scoreInputOf,
  toNumber,
  toTriState,
  type LiveTokenSnapshot,
} from "@/lib/data/coingecko/normalize";
import { computeScore } from "@/lib/score";

const AS_OF = "2026-12-07T12:00:00.000Z";
const MINT_A = "AAAAaaaa1111111111111111111111111111111111";
const MINT_B = "BBBBbbbb2222222222222222222222222222222222";
const WSOL = "So11111111111111111111111111111111111111112";

/** Shaped like /onchain/networks/solana/trending_pools?include=base_token (values invented). */
function pool(id: string, base: string, attributes: Record<string, unknown>, dex = "raydium") {
  return {
    id: `solana_${id}`,
    type: "pool",
    attributes: { address: id, ...attributes },
    relationships: {
      base_token: { data: { id: `solana_${base}`, type: "token" } },
      quote_token: { data: { id: `solana_${WSOL}`, type: "token" } },
      dex: { data: { id: dex, type: "dex" } },
    },
  };
}

const POOLS = {
  data: [
    pool("POOL1", MINT_A, {
      name: "ALPHA / SOL",
      base_token_price_usd: "0.0123",
      fdv_usd: "12300000",
      market_cap_usd: null,
      reserve_in_usd: "420000.5",
      pool_created_at: "2026-11-27T12:00:00Z",
      price_change_percentage: { m5: "0.1", h1: "1.5", h6: "4", h24: "-3.25" },
      volume_usd: { m5: "10", h1: "900", h6: "5000", h24: "250000" },
    }),
    // Same token, shallower pool: must not replace POOL1.
    pool("POOL2", MINT_A, { name: "ALPHA / USDC", reserve_in_usd: "1000", volume_usd: { h24: "50" } }, "orca"),
    pool("POOL3", MINT_B, {
      name: "BETA / SOL",
      base_token_price_usd: "not-a-number",
      reserve_in_usd: "-5",
      volume_usd: { h24: "0" },
      pool_created_at: "2030-01-01T00:00:00Z",
    }, "pump_fun"),
    pool("POOL4", WSOL, { name: "SOL / USDC", reserve_in_usd: "90000000" }),
  ],
  included: [
    { id: `solana_${MINT_A}`, type: "token", attributes: { address: MINT_A, name: "Alpha", symbol: "ALPHA", image_url: "https://example.invalid/a.png" } },
    { id: `solana_${MINT_B}`, type: "token", attributes: { address: MINT_B, name: "Beta", symbol: "BETA", image_url: null } },
  ],
};

function snapshot(address: string, list: LiveTokenSnapshot[]): LiveTokenSnapshot {
  const found = list.find((item) => item.address === address);
  if (!found) throw new Error(`missing ${address}`);
  return found;
}

describe("primitives", () => {
  it("toNumber accepts numbers and numeric strings only", () => {
    expect(toNumber("12.5")).toBe(12.5);
    expect(toNumber(7)).toBe(7);
    expect(toNumber("0")).toBe(0);
    expect(toNumber("")).toBeNull();
    expect(toNumber("abc")).toBeNull();
    expect(toNumber(null)).toBeNull();
    expect(toNumber(Number.NaN)).toBeNull();
    expect(toNumber(Infinity)).toBeNull();
  });

  it("toTriState never turns missing data into 'no'", () => {
    expect(toTriState("yes")).toBe("yes");
    expect(toTriState(true)).toBe("yes");
    expect(toTriState("no")).toBe("no");
    expect(toTriState(false)).toBe("no");
    expect(toTriState("unknown")).toBe("unknown");
    expect(toTriState(null)).toBe("unknown");
    expect(toTriState(undefined)).toBe("unknown");
  });
});

describe("normalizePoolList", () => {
  const list = normalizePoolList(POOLS, AS_OF);

  it("returns one snapshot per long-tail token and skips quote assets", () => {
    expect(list.map((item) => item.address).sort()).toEqual([MINT_A, MINT_B].sort());
  });

  it("keeps the most liquid pool for each token", () => {
    const alpha = snapshot(MINT_A, list);
    expect(alpha.topPool?.address).toBe("POOL1");
    expect(alpha.topPool?.dex).toBe("raydium");
    expect(alpha.metrics.liquidity).toBe(420000.5);
  });

  it("parses string numbers, keeps the source and time", () => {
    const alpha = snapshot(MINT_A, list);
    expect(alpha).toMatchObject({ symbol: "ALPHA", name: "Alpha", source: "coingecko", asOf: AS_OF });
    expect(alpha.metrics).toMatchObject({ price: 0.0123, fdv: 12_300_000, change1h: 1.5, change24h: -3.25, volume24h: 250_000, ageDays: 10 });
  });

  it("leaves missing and impossible values as null — never zero, never FDV for market cap", () => {
    const alpha = snapshot(MINT_A, list);
    expect(alpha.metrics.marketCap).toBeNull();
    expect(alpha.metrics.change7d).toBeNull();
    expect(alpha.metrics.holders).toBeNull();
    const beta = snapshot(MINT_B, list);
    expect(beta.metrics.price).toBeNull();
    expect(beta.metrics.liquidity).toBeNull();
    expect(beta.metrics.ageDays).toBeNull(); // created "in the future"
    expect(beta.metrics.volume24h).toBe(0); // a reported zero is real data
    expect(beta.topPool?.dex).toBe("pump_fun");
  });

  it("starts every risk fact as unknown", () => {
    expect(snapshot(MINT_A, list).risk).toEqual({
      mintAuthority: "unknown",
      freezeAuthority: "unknown",
      honeypot: "unknown",
      top10HolderPct: null,
      gtScore: null,
    });
  });

  it("survives empty or malformed bodies", () => {
    expect(normalizePoolList(null, AS_OF)).toEqual([]);
    expect(normalizePoolList({ data: "nope" }, AS_OF)).toEqual([]);
    expect(normalizePoolList({ data: [{}, null, 3] }, AS_OF)).toEqual([]);
  });
});

describe("enrichment", () => {
  const alpha = snapshot(MINT_A, normalizePoolList(POOLS, AS_OF));

  it("applyTokenData prefers token-level totals and keeps pool values when missing", () => {
    const enriched = applyTokenData(alpha, {
      attributes: { price_usd: "0.0125", market_cap_usd: "9000000", total_reserve_in_usd: "600000", volume_usd: { h24: null } },
    });
    expect(enriched.metrics).toMatchObject({ price: 0.0125, marketCap: 9_000_000, liquidity: 600_000, volume24h: 250_000 });
    expect(applyTokenData(alpha, null)).toBe(alpha);
  });

  it("drops pool age once the token turns out to be on CoinGecko's coin index (pool age is not token age)", () => {
    expect(alpha.metrics.ageDays).toBe(10);
    const listed = applyTokenData(alpha, { attributes: { coingecko_coin_id: "alpha-coin" } });
    expect(listed.profile.coingeckoId).toBe("alpha-coin");
    expect(listed.metrics.ageDays).toBeNull();
  });

  it("applyTokenInfo reads holders and security facts", () => {
    const enriched = applyTokenInfo(alpha, {
      attributes: {
        holders: { count: 4641, distribution_percentage: { top_10: "62.5", "11_20": "8", "21_40": "6", rest: "23.5" } },
        mint_authority: "no",
        freeze_authority: "yes",
        is_honeypot: "unknown",
        gt_score: 68.3,
      },
    });
    expect(enriched.metrics.holders).toBe(4641);
    expect(enriched.risk).toEqual({ mintAuthority: "no", freezeAuthority: "yes", honeypot: "unknown", top10HolderPct: 62.5, gtScore: 68.3 });
  });

  it("applyDailyOhlcv sets the 7-day change only when the week-old candle exists", () => {
    const day = 86_400;
    const today = 1_796_601_600;
    const full = { data: { attributes: { ohlcv_list: [[today, 1, 1, 1, 1.2, 9], [today - 3 * day, 1, 1, 1, 1.1, 9], [today - 7 * day, 1, 1, 1, 0.8, 9]] } } };
    expect(applyDailyOhlcv(alpha, full).metrics.change7d).toBeCloseTo(50, 10);
    const young = { data: { attributes: { ohlcv_list: [[today, 1, 1, 1, 1.2, 9], [today - day, 1, 1, 1, 1, 9]] } } };
    expect(applyDailyOhlcv(alpha, young).metrics.change7d).toBeNull();
    expect(applyDailyOhlcv(alpha, {}).metrics.change7d).toBeNull();
  });
});

describe("riskSummary", () => {
  it("counts confirmed problems and unknowns separately", () => {
    const summary = riskSummary({ mintAuthority: "no", freezeAuthority: "yes", honeypot: "unknown", top10HolderPct: 62.5, gtScore: null });
    expect(summary.flags).toBe(2);
    expect(summary.unknown).toBe(1);
    expect(summary.reasons).toEqual([
      "Freeze authority not renounced",
      "Honeypot check unknown",
      "Top 10 wallets hold 62.5% of supply",
    ]);
  });

  it("treats a fresh snapshot as fully unknown, not as safe", () => {
    const summary = riskSummary({ mintAuthority: "unknown", freezeAuthority: "unknown", honeypot: "unknown", top10HolderPct: null, gtScore: null });
    expect(summary.flags).toBe(0);
    expect(summary.unknown).toBe(4);
  });
});

describe("scoring live snapshots", () => {
  it("feeds the score with nulls intact, so missing market cap is reported, not zeroed", () => {
    const alpha = snapshot(MINT_A, normalizePoolList(POOLS, AS_OF));
    const score = computeScore(scoreInputOf(alpha), { now: AS_OF, asOf: alpha.asOf });
    const marketCap = score.factors.find((factor) => factor.key === "marketCap");
    expect(marketCap?.value).toBeNull();
    expect(score.status).toBe("partial");
    expect(score.total).not.toBeNull();
  });
});
