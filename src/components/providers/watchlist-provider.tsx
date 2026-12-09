"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import type { WatchItem } from "@/lib/types";

const STORAGE_KEY = "ltsai.watchlist.v1";

/**
 * A fresh browser starts with an empty watchlist. The server snapshot is the same
 * stable empty list, so SSR never flashes example tokens that aren't the user's.
 */
const EMPTY: WatchItem[] = [];

let state: WatchItem[] = EMPTY;
let hydrated = false;
const listeners = new Set<() => void>();

/** Optional labels saved with an item so it stays recognisable outside the current token list. */
export interface WatchMeta {
  symbol?: string;
  name?: string;
}

/** Longest note kept; the note field enforces the same limit. */
export const WATCH_NOTE_MAX = 500;
/** Most tokens kept, so a synced list always fits the account limit. */
export const WATCHLIST_MAX = 300;

function optionalText(value: unknown, max = 80): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.slice(0, max) : undefined;
}

function priceOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function parse(raw: string): WatchItem[] | null {
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    return value
      .filter(
        (item): item is WatchItem =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as WatchItem).tokenId === "string" &&
          (item as WatchItem).tokenId.length > 0 &&
          (item as WatchItem).tokenId.length <= 200,
      )
      .slice(0, WATCHLIST_MAX)
      .map((item): WatchItem => {
        // Every field is checked: synced lists come from other devices too. Labels render as text.
        const cleanSymbol = optionalText(item.symbol);
        const cleanName = optionalText(item.name);
        return {
          tokenId: item.tokenId,
          addedAt: typeof item.addedAt === "string" ? item.addedAt.slice(0, 40) : new Date(0).toISOString(),
          alertAbove: priceOrNull(item.alertAbove),
          alertBelow: priceOrNull(item.alertBelow),
          note: typeof item.note === "string" ? item.note.slice(0, WATCH_NOTE_MAX) : "",
          ...(cleanSymbol ? { symbol: cleanSymbol } : {}),
          ...(cleanName ? { name: cleanName } : {}),
        };
      });
  } catch {
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function getServerSnapshot(): WatchItem[] {
  return EMPTY;
}

function getSnapshot(): WatchItem[] {
  if (!hydrated) {
    hydrated = true;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const saved = raw ? parse(raw) : null;
      if (saved) state = saved;
    } catch {
      // Ignore blocked storage; the list starts empty.
    }
  }
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    hydrated = false;
    // Another tab cleared the list: start from empty rather than keeping stale items.
    if (event.newValue === null) state = EMPTY;
    getSnapshot();
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function commit(next: WatchItem[]) {
  // Every write path (add, toggle, a merge with another device's list) stays within the cap.
  state = next.length > WATCHLIST_MAX ? next.slice(0, WATCHLIST_MAX) : next;
  hydrated = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota / private-mode failures; state stays in memory.
  }
  emit();
}

function newItem(tokenId: string, meta: WatchMeta = {}): WatchItem {
  const symbol = optionalText(meta.symbol);
  const name = optionalText(meta.name);
  return {
    tokenId,
    addedAt: new Date().toISOString(),
    alertAbove: null,
    alertBelow: null,
    note: "",
    ...(symbol ? { symbol } : {}),
    ...(name ? { name } : {}),
  };
}

/** What a toggle did: added, removed, or nothing because the list is full. */
export type ToggleResult = "added" | "removed" | "full";

interface WatchlistContextValue {
  items: WatchItem[];
  ready: boolean;
  has: (tokenId: string) => boolean;
  toggle: (tokenId: string, meta?: WatchMeta) => ToggleResult;
  remove: (tokenId: string) => void;
  updateItem: (tokenId: string, patch: Partial<Omit<WatchItem, "tokenId">>) => void;
  /** False when the list is already full (WATCHLIST_MAX). */
  add: (tokenId: string, meta?: WatchMeta) => boolean;
  count: number;
}

const WatchlistContext = createContext<WatchlistContextValue | null>(null);

export function WatchlistProvider({ children }: { children: React.ReactNode }) {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const add = useCallback((tokenId: string, meta?: WatchMeta) => {
    const current = getSnapshot();
    if (current.some((item) => item.tokenId === tokenId)) return true;
    if (current.length >= WATCHLIST_MAX) return false;
    commit([newItem(tokenId, meta), ...current]);
    return true;
  }, []);

  const remove = useCallback((tokenId: string) => {
    commit(getSnapshot().filter((item) => item.tokenId !== tokenId));
  }, []);

  const toggle = useCallback((tokenId: string, meta?: WatchMeta): ToggleResult => {
    const current = getSnapshot();
    if (current.some((item) => item.tokenId === tokenId)) {
      commit(current.filter((item) => item.tokenId !== tokenId));
      return "removed";
    }
    // A full list is never trimmed to make room: the visitor decides what to drop.
    if (current.length >= WATCHLIST_MAX) return "full";
    commit([newItem(tokenId, meta), ...current]);
    return "added";
  }, []);

  const updateItem = useCallback((tokenId: string, patch: Partial<Omit<WatchItem, "tokenId">>) => {
    commit(getSnapshot().map((item) => (item.tokenId === tokenId ? { ...item, ...patch } : item)));
  }, []);

  const value = useMemo<WatchlistContextValue>(
    () => ({
      items,
      ready: true,
      add,
      remove,
      toggle,
      updateItem,
      count: items.length,
      has: (tokenId: string) => items.some((item) => item.tokenId === tokenId),
    }),
    [items, add, remove, toggle, updateItem],
  );

  return <WatchlistContext.Provider value={value}>{children}</WatchlistContext.Provider>;
}

export function useWatchlist(): WatchlistContextValue {
  const context = useContext(WatchlistContext);
  if (!context) throw new Error("useWatchlist must be used inside WatchlistProvider");
  return context;
}

/** Account sync: read, validate, replace and watch the watchlist outside React. */
export const watchlistStore = {
  get: (): WatchItem[] => getSnapshot(),
  /** Same validation as localStorage; null when the data is not a valid watchlist. */
  parse: (saved: unknown): WatchItem[] | null => parse(JSON.stringify(saved ?? [])),
  replace: (items: WatchItem[]): void => commit(items),
  watch: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
