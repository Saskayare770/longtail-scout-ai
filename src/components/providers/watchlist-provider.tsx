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

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function parse(raw: string): WatchItem[] | null {
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    return value
      .filter(
        (item): item is WatchItem =>
          typeof item === "object" && item !== null && typeof (item as WatchItem).tokenId === "string",
      )
      .map((item) => {
        // Labels are rendered as text, so anything that isn't a string is dropped.
        const { symbol, name, ...rest } = item;
        const cleanSymbol = optionalText(symbol);
        const cleanName = optionalText(name);
        return {
          ...rest,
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
  state = next;
  hydrated = true;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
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

interface WatchlistContextValue {
  items: WatchItem[];
  ready: boolean;
  has: (tokenId: string) => boolean;
  toggle: (tokenId: string, meta?: WatchMeta) => void;
  remove: (tokenId: string) => void;
  updateItem: (tokenId: string, patch: Partial<Omit<WatchItem, "tokenId">>) => void;
  add: (tokenId: string, meta?: WatchMeta) => void;
  count: number;
}

const WatchlistContext = createContext<WatchlistContextValue | null>(null);

export function WatchlistProvider({ children }: { children: React.ReactNode }) {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const add = useCallback((tokenId: string, meta?: WatchMeta) => {
    const current = getSnapshot();
    if (current.some((item) => item.tokenId === tokenId)) return;
    commit([newItem(tokenId, meta), ...current]);
  }, []);

  const remove = useCallback((tokenId: string) => {
    commit(getSnapshot().filter((item) => item.tokenId !== tokenId));
  }, []);

  const toggle = useCallback((tokenId: string, meta?: WatchMeta) => {
    const current = getSnapshot();
    commit(
      current.some((item) => item.tokenId === tokenId)
        ? current.filter((item) => item.tokenId !== tokenId)
        : [newItem(tokenId, meta), ...current],
    );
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
