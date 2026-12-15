"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { WhaleFeed } from "@/lib/whales";

/**
 * The whale feed in the browser: one module store keyed by the feed URL (src/lib/whales.ts: whaleFeedUrl),
 * read with useSyncExternalStore like the shared token list. One request per URL in flight, an answer reused
 * for FEED_TTL_MS (the feed changes every few minutes) and then refreshed in the background with the old one
 * shown meanwhile; after a failure no new attempt for a while unless the page asks (`retry`).
 */

export const FEED_TTL_MS = 60_000;
const RETRY_AFTER_MS = 15_000;

interface Entry {
  feed: WhaleFeed | null;
  at: number;
  failedAt: number | null;
  loading: boolean;
}

const EMPTY: Entry = { feed: null, at: 0, failedAt: null, loading: false };
const entries = new Map<string, Entry>();
const inFlight = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

function set(url: string, next: Entry): void {
  entries.set(url, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The answer body when it has the feed's shape, else null (counted as a failed load). */
export function readFeed(body: unknown): WhaleFeed | null {
  const feed = body as Partial<WhaleFeed> | null;
  if (!feed || typeof feed !== "object") return null;
  if (typeof feed.liveOnly !== "boolean" || !Array.isArray(feed.trades) || !Array.isArray(feed.tokens) || !Array.isArray(feed.flows)) return null;
  if (feed.updatedAt !== null && typeof feed.updatedAt !== "number") return null;
  return feed as WhaleFeed;
}

function load(url: string): Promise<void> {
  const running = inFlight.get(url);
  if (running) return running;
  set(url, { ...(entries.get(url) ?? EMPTY), loading: true });
  const request = fetch(url)
    .then((response) => (response.ok ? (response.json() as Promise<unknown>) : Promise.reject(new Error(`HTTP ${response.status}`))))
    .then((body) => {
      const feed = readFeed(body);
      if (!feed) throw new Error("Unexpected feed response");
      set(url, { feed, at: Date.now(), failedAt: null, loading: false });
    })
    .catch(() => set(url, { ...(entries.get(url) ?? EMPTY), failedAt: Date.now(), loading: false }))
    .finally(() => inFlight.delete(url));
  inFlight.set(url, request);
  return request;
}

/** Test helper: forget every loaded feed. */
export function resetWhaleFeeds(): void {
  entries.clear();
  inFlight.clear();
}

export interface WhaleFeedState {
  /** The feed, or null until it has arrived. */
  feed: WhaleFeed | null;
  /** No feed, and the last load failed. */
  failed: boolean;
  /** A load is running (the shown feed, if any, may be replaced soon). */
  loading: boolean;
  retry: () => void;
}

/** The feed at `url`, loaded after render when missing or older than FEED_TTL_MS; null loads nothing. */
export function useWhaleFeed(url: string | null): WhaleFeedState {
  const entry = useSyncExternalStore(
    subscribe,
    () => (url ? (entries.get(url) ?? EMPTY) : EMPTY),
    () => EMPTY,
  );

  useEffect(() => {
    if (!url) return;
    const current = entries.get(url) ?? EMPTY;
    if (current.loading) return;
    const now = Date.now();
    if (current.feed && now - current.at < FEED_TTL_MS) return;
    if (!current.feed && current.failedAt !== null && now - current.failedAt < RETRY_AFTER_MS) return;
    void load(url);
  }, [url]);

  const retry = useCallback(() => {
    if (url) void load(url);
  }, [url]);
  return { feed: entry.feed, failed: entry.feed === null && entry.failedAt !== null && !entry.loading, loading: entry.loading, retry };
}
