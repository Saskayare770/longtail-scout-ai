import { describe, expect, it } from "vitest";
import { BUBBLE_PREVIEW_OPTIONS, pickBubbleTokens } from "@/lib/bubbles";
import { TOKENS } from "@/lib/mock/tokens";
import { largestCoins, MOVER_MIN_LIQUIDITY, MOVER_MIN_VOLUME, sectorsIn, sumKnown, topMovers } from "@/lib/selectors";
import { compareNullable } from "@/lib/utils";
import {
  EXPLORER_FIRST_PAGE,
  explorerSeed,
  listSummary,
  OVERVIEW_LAGGARDS,
  OVERVIEW_LARGEST,
  OVERVIEW_MOVERS,
  overviewSeed,
  sharedSymbolCounts,
  tokenListUrl,
} from "@/lib/data/list-seed";
import type { Token } from "@/lib/types";

const withMetrics = (token: Token, metrics: Partial<Token["metrics"]>): Token => ({ ...token, metrics: { ...token.metrics, ...metrics } });

describe("first-screen seeds", () => {
  it("gives the Explorer exactly the first page its table shows over the full list", () => {
    const tokens = TOKENS.map((token, index) => (index === 0 ? withMetrics(token, { marketCap: null }) : token));
    const seed = explorerSeed(tokens);
    const firstPage = [...tokens].sort((a, b) => compareNullable(a.metrics.marketCap, b.metrics.marketCap)).slice(0, EXPLORER_FIRST_PAGE);
    expect(seed).toEqual(firstPage);
    expect(seed).toHaveLength(EXPLORER_FIRST_PAGE);
    // A missing cap sorts last, so it is not on the first page.
    expect(seed.some((token) => token.id === tokens[0].id)).toBe(false);
  });

  it("gives the Overview the tokens its settings-free cards pick, so they match the full list", () => {
    const traded = { volume24h: MOVER_MIN_VOLUME, liquidity: MOVER_MIN_LIQUIDITY };
    const tokens = TOKENS.map((token, index) => withMetrics(token, { ...traded, change24h: index * 3 - 30 }));
    const signalToken = tokens[tokens.length - 1];
    const seed = overviewSeed(tokens, [signalToken.id, "not-listed"]);
    expect(largestCoins(seed, OVERVIEW_LARGEST)).toEqual(largestCoins(tokens, OVERVIEW_LARGEST));
    expect(topMovers(seed, "up", OVERVIEW_MOVERS)).toEqual(topMovers(tokens, "up", OVERVIEW_MOVERS));
    expect(topMovers(seed, "down", OVERVIEW_LAGGARDS)).toEqual(topMovers(tokens, "down", OVERVIEW_LAGGARDS));
    expect(seed.map((token) => token.id)).toContain(signalToken.id);
    // The bubble preview card draws the same tokens from the seed as from the full list.
    expect(pickBubbleTokens(seed, BUBBLE_PREVIEW_OPTIONS).tokens).toEqual(pickBubbleTokens(tokens, BUBBLE_PREVIEW_OPTIONS).tokens);
    // List order, no repeats, never more than the cards need.
    expect(seed).toEqual(tokens.filter((token) => seed.includes(token)));
    expect(seed.length).toBeLessThanOrEqual(OVERVIEW_LARGEST + OVERVIEW_MOVERS + OVERVIEW_LAGGARDS + 1 + BUBBLE_PREVIEW_OPTIONS.count);
  });

  it("summarises the whole list: count, sectors, known totals and shared symbols of the seed", () => {
    const [a, b, c] = TOKENS;
    const twin = { ...a, id: "twin", slug: "twin", symbol: `$${a.symbol.toLowerCase()}`, metrics: { ...a.metrics, liquidity: null } };
    const tokens = [a, b, c, twin];
    const summary = listSummary(tokens, [a, b]);
    expect(summary).toEqual({
      total: 4,
      sectors: sectorsIn(tokens),
      marketCap: sumKnown(tokens.map((token) => token.metrics.marketCap)),
      volume24h: sumKnown(tokens.map((token) => token.metrics.volume24h)),
      liquidity: sumKnown(tokens.map((token) => token.metrics.liquidity)),
      symbols: { [a.symbol.toUpperCase()]: 2 },
    });
    expect(sharedSymbolCounts(tokens, [])).toEqual({});
  });

  it("names the source in the list URL", () => {
    expect(tokenListUrl("coingecko")).toBe("/api/tokens?source=coingecko");
    expect(tokenListUrl("mock")).toBe("/api/tokens?source=mock");
  });
});
