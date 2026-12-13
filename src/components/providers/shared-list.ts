"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { DataSourceId } from "@/lib/types";

/**
 * A list the browser loads once after a page's first screen and shares between screens (the full token
 * list of the Overview, Explorer and Scanner; the AI research picker's list). A module store read with
 * useSyncExternalStore, like the preferences and the watchlist: one request in flight per source, a loaded
 * list reused for `ttlMs` and then refreshed in the background (the old one shown meanwhile), and after a
 * failure no new attempt for a while unless the page asks (`retry`).
 */

/** After a failed load, a page opened within this time does not try again on its own (it can retry). */
const RETRY_AFTER_MS = 15_000;

interface Entry<T> {
  items: T[] | null;
  /** When `items` arrived (epoch ms). */
  at: number;
  /** When the last load failed, if it did and no list has arrived since. */
  failedAt: number | null;
  loading: boolean;
}

export interface SharedListState<T> {
  /** The list, or null until it has arrived. */
  items: T[] | null;
  /** No list, and the last load failed. */
  failed: boolean;
  retry: () => void;
}

export interface SharedList<T> {
  /** Loads (or reloads) the list for `source`; concurrent callers share one request. Never rejects. */
  load: (source: DataSourceId) => Promise<void>;
  /** Test helper: forget every loaded list. */
  reset: () => void;
  /** The list for `source`, loaded after render when missing or older than the TTL; null loads nothing. */
  use: (source: DataSourceId | null) => SharedListState<T>;
}

export function sharedList<T>(options: {
  url: (source: DataSourceId) => string;
  /** Reads the response body; null when it is not the expected shape (counted as a failed load). */
  read: (body: unknown) => T[] | null;
  ttlMs: number;
}): SharedList<T> {
  const empty: Entry<T> = { items: null, at: 0, failedAt: null, loading: false };
  const entries = new Map<DataSourceId, Entry<T>>();
  const inFlight = new Map<DataSourceId, Promise<void>>();
  const listeners = new Set<() => void>();

  const set = (source: DataSourceId, next: Entry<T>) => {
    entries.set(source, next);
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const load = (source: DataSourceId): Promise<void> => {
    const running = inFlight.get(source);
    if (running) return running;
    set(source, { ...(entries.get(source) ?? empty), loading: true });
    const request = fetch(options.url(source))
      .then((response) => (response.ok ? (response.json() as Promise<unknown>) : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then((body) => {
        const items = options.read(body);
        if (!items) throw new Error("Unexpected list response");
        set(source, { items, at: Date.now(), failedAt: null, loading: false });
      })
      // A list already shown stays (it is at most a few minutes older); only a page without one says it failed.
      .catch(() => set(source, { ...(entries.get(source) ?? empty), failedAt: Date.now(), loading: false }))
      .finally(() => inFlight.delete(source));
    inFlight.set(source, request);
    return request;
  };

  const reset = () => {
    entries.clear();
    inFlight.clear();
  };

  function useSharedList(source: DataSourceId | null): SharedListState<T> {
    const entry = useSyncExternalStore(
      subscribe,
      () => (source ? (entries.get(source) ?? empty) : empty),
      () => empty,
    );

    useEffect(() => {
      if (!source) return;
      const current = entries.get(source) ?? empty;
      if (current.loading) return;
      const now = Date.now();
      if (current.items && now - current.at < options.ttlMs) return;
      if (!current.items && current.failedAt !== null && now - current.failedAt < RETRY_AFTER_MS) return;
      void load(source);
    }, [source]);

    const retry = useCallback(() => {
      if (source) void load(source);
    }, [source]);
    return { items: entry.items, failed: entry.items === null && entry.failedAt !== null && !entry.loading, retry };
  }

  return { load, reset, use: useSharedList };
}
