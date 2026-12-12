"use client";

import { useEffect, useState } from "react";
import type { IdentitySource } from "@/lib/identity";
import type { DataSourceId, PaletteToken } from "@/lib/types";

/** A loaded list is reused for this long before it is refreshed in the background (the server caches it for a minute). */
export const PALETTE_TTL_MS = 5 * 60_000;

/** Lists loaded in this tab, by source, so reopening the palette (or another screen that needs them) is instant. */
export const loadedLists = new Map<DataSourceId, { tokens: PaletteToken[]; at: number }>();
const inflight = new Map<DataSourceId, Promise<PaletteToken[]>>();

/** Fetches the palette's token list once per source at a time (only public token fields; see the route). */
export function loadPaletteTokens(source: DataSourceId): Promise<PaletteToken[]> {
  const pending = inflight.get(source);
  if (pending) return pending;
  const request = fetch(`/api/palette?source=${source}`, { headers: { accept: "application/json" } })
    .then(async (response) => {
      if (!response.ok) throw new Error(`Palette tokens unavailable (${response.status})`);
      const body = (await response.json()) as { tokens?: unknown };
      if (!Array.isArray(body.tokens)) throw new Error("Palette tokens: unexpected response");
      const tokens = body.tokens as PaletteToken[];
      loadedLists.set(source, { tokens, at: Date.now() });
      return tokens;
    })
    .finally(() => inflight.delete(source));
  inflight.set(source, request);
  return request;
}

type Identities = ReadonlyMap<string, IdentitySource>;

function identitiesOf(tokens: PaletteToken[], source: DataSourceId): Identities {
  // A coin's id is its CoinGecko id; on-chain tokens use their mint as id.
  return new Map(tokens.map((token) => [token.id, { mint: token.mint, coingeckoId: token.mint ? null : token.id, source }]));
}

/**
 * Mint addresses by token id, for screens whose payload leaves them out (the
 * Watchlist gets summary fields only). Loaded after the page renders, from the
 * same cached list the command palette uses; null until it arrives or if it fails.
 */
export function useTokenIdentities(source: DataSourceId | null): Identities | null {
  const [state, setState] = useState<{ source: DataSourceId; identities: Identities } | null>(() => {
    const cached = source ? loadedLists.get(source) : undefined;
    return source && cached ? { source, identities: identitiesOf(cached.tokens, source) } : null;
  });

  useEffect(() => {
    if (!source) return;
    const cached = loadedLists.get(source);
    if (cached && Date.now() - cached.at < PALETTE_TTL_MS) return;
    let active = true;
    loadPaletteTokens(source).then(
      (tokens) => {
        if (active) setState({ source, identities: identitiesOf(tokens, source) });
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [source]);

  return state && state.source === source ? state.identities : null;
}
