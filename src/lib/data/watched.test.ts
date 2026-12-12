import { describe, expect, it } from "vitest";
import { TOKENS } from "@/lib/mock/tokens";
import { unpackOverview } from "@/lib/data/wire";
import { forOverview } from "@/lib/data/slim";
import { parseWatchedRequest, watchedTokens, WATCHED_IDS_MAX } from "@/lib/data/watched";

describe("watched tokens", () => {
  it("returns only the saved tokens the list has, packed, with shared-symbol counts over the whole list", () => {
    const [a, b, c] = TOKENS;
    const twin = { ...c, id: "twin-coin", slug: "twin-coin", symbol: `$${c.symbol.toLowerCase()}` };
    const list = [a, b, c, twin];
    const result = watchedTokens(list, [c.id, a.id, "gone-coin"]);
    // List order, unknown ids left out; the same summary the Overview list would carry (sparklines are
    // drawn from 63 levels, see wire.test.ts, so they are compared there).
    const withoutSparkline = <T extends { sparkline: unknown }>(token: T) => ({ ...token, sparkline: null });
    const unpacked = unpackOverview(JSON.parse(JSON.stringify(result.packed)));
    expect(unpacked.map(withoutSparkline)).toEqual(forOverview([a, c]).map(withoutSparkline));
    expect(unpacked.every((token) => token.sparkline !== null)).toBe(true);
    expect(result.symbols).toEqual({ [c.symbol.toUpperCase()]: 2 });
  });

  it("returns an empty packed list when none of the ids are listed", () => {
    const result = watchedTokens(TOKENS, ["gone-coin"]);
    expect(unpackOverview(result.packed)).toEqual([]);
    expect(result.symbols).toEqual({});
  });

  it("accepts a known source with 1–300 well-formed ids, without repeats", () => {
    expect(parseWatchedRequest({ source: "coingecko", ids: ["bonk", "bonk", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"] })).toEqual({
      source: "coingecko",
      ids: ["bonk", "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"],
    });
    expect(parseWatchedRequest({ source: "mock", ids: Array.from({ length: WATCHED_IDS_MAX }, (_, i) => `coin-${i}`) })?.ids).toHaveLength(300);
    for (const bad of [
      null,
      "bonk",
      { source: "other", ids: ["bonk"] },
      { source: "coingecko", ids: [] },
      { source: "coingecko", ids: "bonk" },
      { source: "coingecko", ids: ["../etc"] },
      { source: "coingecko", ids: [42] },
      { source: "coingecko", ids: ["x".repeat(81)] },
      { source: "coingecko", ids: Array.from({ length: WATCHED_IDS_MAX + 1 }, (_, i) => `coin-${i}`) },
    ]) {
      expect(parseWatchedRequest(bad)).toBeNull();
    }
  });
});
