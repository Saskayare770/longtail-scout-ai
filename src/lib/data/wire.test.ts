import { describe, expect, it } from "vitest";
import { tokenFromMarketCoin } from "@/lib/data/coingecko/coins";
import { forList, forOverview } from "@/lib/data/slim";
import { packList, packOverview, packSparkline, unpackList, unpackOverview, unpackSparkline, type PackedList } from "@/lib/data/wire";
import { TOKENS } from "@/lib/mock/tokens";
import type { ListToken, Token } from "@/lib/types";

/** What the page sends goes through JSON (the RSC payload). */
function overTheWire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function withoutSparklines<T extends { sparkline: number[] | null }>(tokens: readonly T[]): T[] {
  return tokens.map((token) => ({ ...token, sparkline: null }));
}

function expectSparklinesClose(actual: readonly (number[] | null)[], expected: readonly (number[] | null)[]) {
  expect(actual.length).toBe(expected.length);
  expected.forEach((line, index) => {
    const got = actual[index];
    if (line === null || line.length < 2) {
      expect(got).toBeNull();
      return;
    }
    expect(got).not.toBeNull();
    const span = Math.max(...line) - Math.min(...line);
    expect(got!.length).toBe(line.length);
    expect(got![0]).toBe(line[0]);
    expect(got![line.length - 1]).toBe(line[line.length - 1]);
    line.forEach((value, at) => expect(Math.abs(got![at] - value)).toBeLessThanOrEqual(span / 63 / 2 + 1e-12));
  });
}

/** Invented CoinGecko market rows (no real API data), built the way the live provider builds list tokens. */
function liveLikeTokens(count: number): Token[] {
  const tokens: Token[] = [];
  for (let index = 0; index < count; index += 1) {
    const price = 0.0001 * (index + 1) ** 1.7 + index / 7;
    const token = tokenFromMarketCoin(
      {
        id: `coin-${index}`,
        symbol: `c${index}`,
        name: `Coin number ${index}`,
        image: `https://coin-images.coingecko.com/coins/images/${1000 + index}/small/coin-${index}.png?${1696500000 + index}`,
        current_price: price,
        market_cap: 1_000_000 * (index + 3) + index / 3,
        fully_diluted_valuation: index % 5 === 0 ? null : 2_000_000 * (index + 3),
        total_volume: 12_345.678 * (index + 1),
        price_change_percentage_1h_in_currency: index % 7 === 0 ? null : (index % 11) / 3 - 1.5,
        price_change_percentage_24h_in_currency: (index % 13) - 6.25,
        price_change_percentage_7d_in_currency: (index % 17) * 1.75 - 9,
        last_updated: new Date(Date.UTC(2026, 11, 12, 18, 0, index % 60, (index * 37) % 1000)).toISOString(),
        market_cap_rank: index + 1,
        sparkline_in_7d: { price: Array.from({ length: 168 }, (_, hour) => price * (1 + Math.sin((hour + index) / 9) / 10)) },
      },
      {
        fetchedAt: "2026-12-12T18:07:13.000Z",
        mint: index % 4 === 0 ? null : `Mint${String(index).padStart(4, "1")}xQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eW`,
        sector: index % 3 === 0 ? "Meme" : "DeFi",
        liquidity: index % 6 === 0 ? null : 91_517.22073486 * (index + 1),
        holders: index % 2 === 0 ? 1_000 + index : null,
        ageDays: index % 5 === 0 ? null : 30 + index,
      },
    );
    if (token) tokens.push(token);
  }
  return tokens;
}

describe("wire format", () => {
  it("round-trips list tokens exactly, sparklines within one step", () => {
    for (const source of [TOKENS, liveLikeTokens(120)]) {
      const list = forList(source);
      const back = unpackList(overTheWire(packList(list)));
      expect(withoutSparklines(back)).toEqual(withoutSparklines(list));
      expectSparklinesClose(
        back.map((token) => token.sparkline),
        list.map((token) => token.sparkline),
      );
    }
  });

  it("round-trips Overview tokens exactly, sparklines within one step", () => {
    for (const source of [TOKENS, liveLikeTokens(120)]) {
      const summaries = forOverview(source);
      const back = unpackOverview(overTheWire(packOverview(summaries)));
      expect(withoutSparklines(back)).toEqual(withoutSparklines(summaries));
      expectSparklinesClose(
        back.map((token) => token.sparkline),
        summaries.map((token) => token.sparkline),
      );
    }
  });

  it("keeps the values it would otherwise rebuild when they differ", () => {
    const [base] = forList(liveLikeTokens(1));
    const odd: ListToken = {
      ...base,
      id: "So11111111111111111111111111111111111111112",
      slug: "wrapped-sol",
      coingeckoId: null,
      accent: "var(--sector-meme)",
      image: "https://assets.coingecko.com/coins/images/1/small/x.png",
      metrics: { ...base.metrics, turnover: 0.5, safetyFlags: 2 },
      dataAsOf: "2026-12-12T18:00:00Z",
      dataProvider: "dexscreener",
      tags: ["meme", "pump"],
      description: "A note",
    };
    const other: ListToken = { ...base, image: null, sparkline: null, metrics: { ...base.metrics, volume24h: null, turnover: null } };
    const back = unpackList(overTheWire(packList([odd, other])));
    expect(withoutSparklines(back)).toEqual(withoutSparklines([odd, other]));
  });

  it("sends a column all tokens share once, and rebuilds derived values", () => {
    const list = forList(liveLikeTokens(40));
    const { cols } = packList(list);
    expect(cols.source).toEqual({ c: "coingecko" });
    expect(cols.description).toEqual({ c: "" });
    expect(cols["m.turnover"]).toEqual({ c: "=" });
    expect(cols.slug).toEqual({ c: 0 });
    expect(cols.accent).toEqual({ c: 0 });
    expect((cols.image as string[])[0]).toMatch(/^\/1000\/small\//);
  });

  it("is much smaller than the plain list", () => {
    const list = forList(liveLikeTokens(600));
    const plain = JSON.stringify(list).length;
    const packed = JSON.stringify(packList(list)).length;
    expect(packed).toBeLessThan(plain * 0.45);
  });

  it("refuses a payload with a missing column instead of guessing", () => {
    const packed = packList(forList(liveLikeTokens(2)));
    const broken: PackedList = { ...packed, cols: { ...packed.cols } };
    delete broken.cols.mint;
    expect(() => unpackList(broken)).toThrow(/mint/);
  });

  it("handles empty lists", () => {
    expect(unpackList(packList([]))).toEqual([]);
    expect(unpackOverview(packOverview([]))).toEqual([]);
  });
});

describe("sparkline packing", () => {
  it("keeps the low, high, first and last points exactly and the rest within half a step", () => {
    const line = [0.9991, 0.9993, 1.0004, 0.9987, 1.0012, 0.9995];
    const back = unpackSparkline(packSparkline(line))!;
    expect(back[0]).toBe(0.9991);
    expect(back[5]).toBe(0.9995);
    expect(back[3]).toBe(0.9987);
    expect(back[4]).toBe(1.0012);
    back.forEach((value, index) => expect(Math.abs(value - line[index])).toBeLessThanOrEqual((1.0012 - 0.9987) / 63 / 2 + 1e-12));
  });

  it("packs flat lines, and drops lines that cannot be drawn", () => {
    expect(unpackSparkline(packSparkline([2, 2, 2]))).toEqual([2, 2, 2]);
    expect(packSparkline(null)).toBeNull();
    expect(packSparkline([1])).toBeNull();
    expect(packSparkline([1, Number.NaN])).toBeNull();
    expect(unpackSparkline("1~2~1~2~A")).toBeNull();
    expect(unpackSparkline("x~2~1~2~AA")).toBeNull();
    expect(unpackSparkline("1~2~1~2~A*")).toBeNull();
    expect(unpackSparkline("1~2~AA")).toBeNull();
    expect(unpackSparkline(null)).toBeNull();
  });
});
