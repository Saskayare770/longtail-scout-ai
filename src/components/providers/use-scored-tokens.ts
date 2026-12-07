"use client";

import { useMemo } from "react";
import { usePreferences } from "@/components/providers/preferences-provider";
import { isDefaultWeights, rescoreToken } from "@/lib/score";
import type { Token } from "@/lib/types";

/**
 * Applies the user's Longtail Score weights. Server-rendered tokens carry the
 * default-weight score; during hydration the preferences snapshot is the
 * default too, so markup matches and custom weights apply right after.
 */
export function useScoredTokens(tokens: Token[]): Token[] {
  const { preferences } = usePreferences();
  const weights = preferences.scoreWeights;
  return useMemo(
    () => (isDefaultWeights(weights) ? tokens : tokens.map((token) => rescoreToken(token, weights))),
    [tokens, weights],
  );
}

export function useScoredToken(token: Token): Token {
  const { preferences } = usePreferences();
  const weights = preferences.scoreWeights;
  return useMemo(() => (isDefaultWeights(weights) ? token : rescoreToken(token, weights)), [token, weights]);
}
