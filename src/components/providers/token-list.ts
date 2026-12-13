"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { tokenListUrl } from "@/lib/data/list-seed";
import { unpackList, type PackedList } from "@/lib/data/wire";
import type { DataSourceId, ListToken } from "@/lib/types";

/**
 * The full token list in the browser, loaded once from GET /api/tokens and shared by the Overview, Explorer
 * and Scanner (each page's HTML carries only its first screen; see src/lib/data/list-seed.ts). A module
 * store read with useSyncExternalStore, like the preferences and the watchlist.
 */

/** A loaded list is reused between pages for this long, then refreshed in the background (old one shown meanwhile). */
export const TOKEN_LIST_TTL_MS = 60_000;
/** After a failed load, a page opened within this time does not try again on its own (it can retry). */
const RETRY_AFTER_MS = 15_000;

interface ListState {
  tokens: ListToken[] | null;
  /** When `tokens` arrived (epoch ms). */
  at: number;
  /** When the last load failed, if it did and no list has arrived since. */
  failedAt: number | null;
  loading: boolean;
}

const EMPTY: ListState = { tokens: null, at: 0, failedAt: null, loading: false };
const states = new Map<DataSourceId, ListState>();
const inFlight = new Map<DataSourceId, Promise<void>>();
const listeners = new Set<() => void>();

function set(source: DataSourceId, next: ListState): void {
  states.set(source, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Loads (or reloads) the list for `source`; concurrent callers share one request. Never rejects. */
export function loadTokenList(source: DataSourceId): Promise<void> {
  const running = inFlight.get(source);
  if (running) return running;
  set(source, { ...(states.get(source) ?? EMPTY), loading: true });
  const request = fetch(tokenListUrl(source))
    .then((response) =>
      response.ok ? (response.json() as Promise<{ packed: PackedList }>) : Promise.reject(new Error(`HTTP ${response.status}`)),
    )
    .then(
      (body) => set(source, { tokens: unpackList(body.packed), at: Date.now(), failedAt: null, loading: false }),
      // A list already shown stays (it is at most a few minutes older); only a page without one says it failed.
      () => set(source, { ...(states.get(source) ?? EMPTY), failedAt: Date.now(), loading: false }),
    )
    .finally(() => inFlight.delete(source));
  inFlight.set(source, request);
  return request;
}

/** Test helper: forget every loaded list. */
export function resetTokenLists(): void {
  states.clear();
  inFlight.clear();
}

export interface TokenListState {
  /** The full list, or null until it has arrived. */
  tokens: ListToken[] | null;
  /** No list, and the last load failed. */
  failed: boolean;
  retry: () => void;
}

export function useTokenList(source: DataSourceId): TokenListState {
  const state = useSyncExternalStore(
    subscribe,
    () => states.get(source) ?? EMPTY,
    () => EMPTY,
  );

  useEffect(() => {
    const current = states.get(source) ?? EMPTY;
    if (current.loading) return;
    const now = Date.now();
    if (current.tokens && now - current.at < TOKEN_LIST_TTL_MS) return;
    if (!current.tokens && current.failedAt !== null && now - current.failedAt < RETRY_AFTER_MS) return;
    void loadTokenList(source);
  }, [source]);

  const retry = useCallback(() => void loadTokenList(source), [source]);
  return { tokens: state.tokens, failed: state.tokens === null && state.failedAt !== null && !state.loading, retry };
}
