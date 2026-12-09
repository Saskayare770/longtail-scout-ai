"use client";

import { useMemo } from "react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { rescoreListing, rescoreToken, scoreListToken } from "@/lib/score";
import type { NewListing, Scored, ScoreSource, Token } from "@/lib/types";

/**
 * Scores list tokens with the user's Longtail Score weights.
 *
 * List pages receive tokens without a score (`forList` / `forOverview`);
 * this rebuilds the full breakdown, per-factor reasons included.
 * `computeScore` is pure and uses only the token's metrics and timestamps, so
 * server render and hydration produce the same markup; custom weights apply
 * once stored preferences load.
 */
export function useScoredTokens<T extends ScoreSource>(tokens: readonly T[]): Array<Scored<T>> {
  const { preferences } = usePreferences();
  const weights = preferences.scoreWeights;
  return useMemo(() => tokens.map((token) => scoreListToken(token, weights)), [tokens, weights]);
}

export function useScoredToken(token: Token): Token {
  const { preferences } = usePreferences();
  const weights = preferences.scoreWeights;
  return useMemo(() => rescoreToken(token, weights), [token, weights]);
}

/** New listings scored with the user's weights (same inputs and timestamps as the server). */
export function useScoredListings(listings: NewListing[]): NewListing[] {
  const { preferences } = usePreferences();
  const weights = preferences.scoreWeights;
  return useMemo(() => listings.map((listing) => rescoreListing(listing, weights)), [listings, weights]);
}
