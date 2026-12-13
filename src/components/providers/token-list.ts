"use client";

import { sharedList } from "@/components/providers/shared-list";
import { tokenListUrl } from "@/lib/data/list-seed";
import { unpackList, type PackedList } from "@/lib/data/wire";
import type { DataSourceId, ListToken } from "@/lib/types";

/**
 * The full token list in the browser, loaded once from GET /api/tokens and shared by the Overview, Explorer
 * and Scanner (each page's HTML carries only its first screen; see src/lib/data/list-seed.ts).
 */

/** A loaded list is reused between pages for this long, then refreshed in the background (old one shown meanwhile). */
export const TOKEN_LIST_TTL_MS = 60_000;

const tokenList = sharedList<ListToken>({
  url: tokenListUrl,
  read: (body) => {
    const packed = (body as { packed?: PackedList } | null)?.packed;
    return packed ? unpackList(packed) : null;
  },
  ttlMs: TOKEN_LIST_TTL_MS,
});

export const loadTokenList = tokenList.load;
export const resetTokenLists = tokenList.reset;
const useListState = tokenList.use;

export interface TokenListState {
  /** The full list, or null until it has arrived. */
  tokens: ListToken[] | null;
  /** No list, and the last load failed. */
  failed: boolean;
  retry: () => void;
}

export function useTokenList(source: DataSourceId | null): TokenListState {
  const { items, failed, retry } = useListState(source);
  return { tokens: items, failed, retry };
}
