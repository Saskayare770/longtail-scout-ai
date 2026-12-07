import type { NewListing, Token } from "@/lib/types";

/**
 * Trims tokens for list pages before they are sent to the browser.
 *
 * With 1,500+ tokens, the per-factor score breakdown is the largest part of
 * the payload. It is dropped here and rebuilt in the browser by
 * `useScoredTokens`, which re-runs the deterministic `computeScore` from the
 * same metrics and timestamps (scoredAt, dataAsOf) — so the result is
 * identical, just not shipped.
 * Page-only detail (profile, chart history) is dropped too.
 */
export function forList(tokens: readonly Token[]): Token[] {
  return tokens.map(({ profile: _profile, chart: _chart, ...token }) => {
    void _profile;
    void _chart;
    return {
      ...token,
      score: { ...token.score, headline: "", factors: [] },
    };
  });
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
