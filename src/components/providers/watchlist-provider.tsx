"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { DEFAULT_WATCHLIST } from "@/lib/mock/defaults";
import type { WatchItem } from "@/lib/types";

const STORAGE_KEY = "ltsai.watchlist.v1";

let state: WatchItem[] = DEFAULT_WATCHLIST;
let hydrated = false;
const listeners = new Set<() => void>();

function parse(raw: string): WatchItem[] | null {
  try {
    const value = JSON.parse(raw);
    if (!Array.isArray(value)) return null;
    return value.filter(
      (item): item is WatchItem =>
        typeof item === "object" && item !== null && typeof (item as WatchItem).tokenId === "string",
    );
  } catch {
    return null;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function getServerSnapshot(): WatchItem[] {
  return DEFAULT_WATCHLIST;
}

function getSnapshot(): WatchItem[] {
  if (!hydrated) {
    hydrated = true;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const saved = raw ? parse(raw) : null;
      if (saved) state = saved;
    } catch {
      // Ignore blocked storage; fall back to the seeded default list.
    }
  }
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    hydrated = false;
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

function newItem(tokenId: string): WatchItem {
  return {
    tokenId,
    addedAt: new Date().toISOString(),
    alertAbove: null,
    alertBelow: null,
    note: "",
  };
}

interface WatchlistContextValue {
  items: WatchItem[];
  ready: boolean;
  has: (tokenId: string) => boolean;
  toggle: (tokenId: string) => void;
  remove: (tokenId: string) => void;
  updateItem: (tokenId: string, patch: Partial<Omit<WatchItem, "tokenId">>) => void;
  add: (tokenId: string) => void;
  count: number;
}

const WatchlistContext = createContext<WatchlistContextValue | null>(null);

export function WatchlistProvider({ children }: { children: React.ReactNode }) {
  const items = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const add = useCallback((tokenId: string) => {
    const current = getSnapshot();
    if (current.some((item) => item.tokenId === tokenId)) return;
    commit([newItem(tokenId), ...current]);
  }, []);

  const remove = useCallback((tokenId: string) => {
    commit(getSnapshot().filter((item) => item.tokenId !== tokenId));
  }, []);

  const toggle = useCallback((tokenId: string) => {
    const current = getSnapshot();
    commit(
      current.some((item) => item.tokenId === tokenId)
        ? current.filter((item) => item.tokenId !== tokenId)
        : [newItem(tokenId), ...current],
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
