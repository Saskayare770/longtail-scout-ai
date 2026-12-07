"use client";

import { useMemo } from "react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { rescoreListing, rescoreToken } from "@/lib/score";
import type { NewListing, Token } from "@/lib/types";

/**
 * Scores tokens with the user's Longtail Score weights.
 *
 * Always recomputes the full breakdown (including the per-factor reasons that
 * list pages strip from the payload — see `forList`). `computeScore` is pure
 * and uses only the token's metrics and timestamps, so server render and
 * hydration produce the same markup; custom weights apply once stored
 * preferences load.
 */
export function useScoredTokens(tokens: Token[]): Token[] {
  const { preferences } = usePreferences();
  const weights = preferences.scoreWeights;
  return useMemo(() => tokens.map((token) => rescoreToken(token, weights)), [tokens, weights]);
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
