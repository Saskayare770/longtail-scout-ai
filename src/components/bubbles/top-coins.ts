"use client";

import { sharedList } from "@/components/providers/shared-list";
import { unpackList, type PackedList } from "@/lib/data/wire";
import type { DataSourceId, ListToken } from "@/lib/types";

/**
 * The market's largest coins across all chains (BTC, ETH, BNB, …) for the Bubbles screen, loaded after
 * render from GET /api/bubbles/top-coins and reused for 5 minutes (the server refreshes them no faster).
 * They are not Solana tokens: no mint, no token page, never in the token list.
 */
const topCoins = sharedList<ListToken>({
  url: (source) => `/api/bubbles/top-coins?source=${source}`,
  read: (body) => {
    const packed = (body as { packed?: PackedList } | null)?.packed;
    return packed ? unpackList(packed) : null;
  },
  ttlMs: 5 * 60_000,
});

export const resetTopCoins = topCoins.reset;

export interface TopCoinsState {
  /** The coins, or null until they have arrived (or while not asked for). */
  coins: ListToken[] | null;
  failed: boolean;
  retry: () => void;
}

/** Null `source` loads nothing (the visitor turned the top coins off, or the page shows simulated data). */
export function useTopCoins(source: DataSourceId | null): TopCoinsState {
  const { items, failed, retry } = topCoins.use(source);
  return { coins: items, failed, retry };
}
