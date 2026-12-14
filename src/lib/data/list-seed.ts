import { symbolCounts, symbolKey } from "@/lib/identity";
import { BUBBLE_PREVIEW_OPTIONS, pickBubbleTokens } from "@/lib/bubbles";
import { largestCoins, sectorsIn, sumKnown, topMovers } from "@/lib/selectors";
import { compareNullable } from "@/lib/utils";
import type { DataSourceId, Sector, Token } from "@/lib/types";

/**
 * First screen first: the Overview, Explorer and Scanner used to carry the whole ~3,000-token list in
 * their HTML (about 350 KB compressed), so nothing worked until all of it had arrived. Now a page sends
 * only what its first screen shows (the seed) and a summary of the list, and the browser loads the full
 * list once from GET /api/tokens (cached, shared by the three pages; `useTokenList`).
 *
 * The seeds hold only figures that do not depend on the user's score weights or scanner settings, so the
 * first screen is exactly what the full list will show; anything that does depend on them waits for the list.
 */

/**
 * The full list's URL for a data source. The browser store fetches it once the page runs; a preload link
 * was tried, but React inserted it again on the client (two or three requests for the same 1 MB list).
 */
export function tokenListUrl(source: DataSourceId): string {
  return `/api/tokens?source=${source}`;
}

/** Rows on the Explorer's first page (its table opens sorted by market cap, no filters). */
export const EXPLORER_FIRST_PAGE = 12;
/** Cards on the Overview built from the list without the user's weights. */
export const OVERVIEW_LARGEST = 6;
export const OVERVIEW_MOVERS = 4;
export const OVERVIEW_LAGGARDS = 3;
/** Signals the Overview's feed shows (their tokens come with the seed). */
export const OVERVIEW_SIGNALS = 5;

/** What a page says about the whole list before it has arrived. */
export interface ListSummary {
  total: number;
  sectors: Sector[];
  /** Sums of the known values over the whole list (missing figures skipped, never 0). */
  marketCap: number | null;
  volume24h: number | null;
  liquidity: number | null;
  /** How many listed tokens share each seed token's symbol, when more than one does (the ×N badge). */
  symbols: Record<string, number>;
}

/** Shared-symbol counts over `all` for the symbols of `picked` (only counts above 1). */
export function sharedSymbolCounts(
  all: ReadonlyArray<{ symbol: string }>,
  picked: ReadonlyArray<{ symbol: string }>,
): Record<string, number> {
  const counts = symbolCounts(all);
  const out: Record<string, number> = {};
  for (const token of picked) {
    const key = symbolKey(token.symbol);
    const count = counts.get(key) ?? 0;
    if (count > 1) out[key] = count;
  }
  return out;
}

export function listSummary(tokens: readonly Token[], seed: readonly Token[]): ListSummary {
  return {
    total: tokens.length,
    sectors: sectorsIn(tokens),
    marketCap: sumKnown(tokens.map((token) => token.metrics.marketCap)),
    volume24h: sumKnown(tokens.map((token) => token.metrics.volume24h)),
    liquidity: sumKnown(tokens.map((token) => token.metrics.liquidity)),
    symbols: sharedSymbolCounts(tokens, seed),
  };
}

/** The Explorer's first page: the largest market caps, in the order its table sorts them (missing caps last). */
export function explorerSeed(tokens: readonly Token[]): Token[] {
  return [...tokens]
    .sort((a, b) => compareNullable(a.metrics.marketCap, b.metrics.marketCap))
    .slice(0, EXPLORER_FIRST_PAGE);
}

/**
 * The Overview's tokens that do not depend on the user's settings: largest coins, top movers, under
 * pressure, and the tokens of the signals shown. Kept in list order, so the cards pick the same tokens
 * from the seed as from the full list.
 */
export function overviewSeed(tokens: readonly Token[], signalTokenIds: readonly string[]): Token[] {
  const ids = new Set<string>([
    ...largestCoins(tokens, OVERVIEW_LARGEST).map((token) => token.id),
    ...topMovers(tokens, "up", OVERVIEW_MOVERS).map((token) => token.id),
    ...topMovers(tokens, "down", OVERVIEW_LAGGARDS).map((token) => token.id),
    ...signalTokenIds.slice(0, OVERVIEW_SIGNALS),
    // The bubble preview card: the most traded tokens (it picks the same ones from the seed as from the list).
    ...pickBubbleTokens(tokens, BUBBLE_PREVIEW_OPTIONS).tokens.map((token) => token.id),
  ]);
  return tokens.filter((token) => ids.has(token.id));
}
