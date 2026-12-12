import type { ListToken, NewListing, OverviewToken, Token } from "@/lib/types";

/**
 * Trims tokens for list pages before they are sent to the browser.
 *
 * With 3,000+ tokens the score is a large part of the payload, so only its
 * scan time is sent: `useScoredTokens` rebuilds the full score (with the
 * user's weights) from the same metrics, `scoredAt` and `dataAsOf`, so the
 * result matches the server's exactly. Page-only detail (profile, chart
 * history, risk notes, pool, listing date, rank) is dropped too.
 */
export function forList(tokens: readonly Token[]): ListToken[] {
  return tokens.map((token) => {
    const { profile, chart, score, riskNotes, pool, listedAt, marketCapRank, chain, onchain, otherContract, ...kept } = token;
    void [profile, chart, riskNotes, pool, listedAt, marketCapRank, chain, onchain, otherContract];
    return { ...kept, scoredAt: score.scoredAt };
  });
}

/**
 * The Overview needs every token (averages, grade counts, movers and the
 * scanner highlights follow the user's weights and filters) but shows few
 * fields of each: only those are sent (`TokenSummary`, see the token table
 * and signal feed). About half the size of `forList` for the same tokens. The
 * Watchlist uses it too: the watched ids live in the browser, so it needs
 * every token, but only these fields.
 */
export function forOverview(tokens: readonly Token[]): OverviewToken[] {
  return tokens.map((token) => ({
    id: token.id,
    slug: token.slug,
    symbol: token.symbol,
    name: token.name,
    sector: token.sector,
    accent: token.accent,
    image: token.image,
    metrics: token.metrics,
    sparkline: token.sparkline,
    risk: token.risk,
    source: token.source,
    verified: token.verified,
    dataAsOf: token.dataAsOf,
    scoredAt: token.score.scoredAt,
  }));
}

/**
 * Trims new listings the same way: score factors (rebuilt by
 * `useScoredListings`), links and descriptions are not shown in lists.
 */
export function forListings(listings: readonly NewListing[]): NewListing[] {
  return listings.map((listing) => ({
    ...listing,
    links: [],
    description: null,
    score: { ...listing.score, headline: "", factors: [] },
  }));
}
