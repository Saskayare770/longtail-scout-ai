"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { TokenWhaleAnswer, WalletBoardAnswer, WalletProfileAnswer } from "@/lib/data/whales/answers";
import type { WhaleFeed } from "@/lib/whales";

/**
 * Whale data in the browser: one module store keyed by URL (the feed from whaleFeedUrl in src/lib/whales.ts,
 * the wallet board, a wallet's profile, a token's lists), read with useSyncExternalStore like the shared token
 * list. One request per URL in flight, an answer reused for FEED_TTL_MS (the data changes every few minutes)
 * and then refreshed in the background with the old one shown meanwhile; after a failure no new attempt for a
 * while unless the page asks (`retry`).
 */

export const FEED_TTL_MS = 60_000;
const RETRY_AFTER_MS = 15_000;

interface Entry {
  value: unknown;
  at: number;
  failedAt: number | null;
  loading: boolean;
}

const EMPTY: Entry = { value: null, at: 0, failedAt: null, loading: false };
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The answer body when it has the feed's shape, else null (counted as a failed load). */
export function readFeed(body: unknown): WhaleFeed | null {
  const feed = body as Partial<WhaleFeed> | null;
  if (!feed || typeof feed !== "object") return null;
  if (typeof feed.liveOnly !== "boolean" || !Array.isArray(feed.trades) || !Array.isArray(feed.tokens) || !Array.isArray(feed.flows)) return null;
  if (!isRecord(feed.labels)) return null;
  if (feed.updatedAt !== null && typeof feed.updatedAt !== "number") return null;
  return feed as WhaleFeed;
}

export function readBoard(body: unknown): WalletBoardAnswer | null {
  if (!isRecord(body) || typeof body.liveOnly !== "boolean") return null;
  if (!Array.isArray(body.active) || !Array.isArray(body.smart) || !Array.isArray(body.tokens) || !isRecord(body.labels)) return null;
  return body as unknown as WalletBoardAnswer;
}

export function readProfile(body: unknown): WalletProfileAnswer | null {
  if (!isRecord(body) || typeof body.liveOnly !== "boolean") return null;
  if (body.profile !== null && (!isRecord(body.profile) || !Array.isArray(body.profile.trades) || !Array.isArray(body.profile.labels))) return null;
  if (body.lookup !== null && !isRecord(body.lookup)) return null;
  return body as unknown as WalletProfileAnswer;
}

export function readTokenWhales(body: unknown): TokenWhaleAnswer | null {
  if (!isRecord(body) || typeof body.liveOnly !== "boolean" || typeof body.followed !== "boolean") return null;
  if (!Array.isArray(body.traders) || !Array.isArray(body.holders) || !isRecord(body.labels)) return null;
  return body as unknown as TokenWhaleAnswer;
}

function load(url: string, read: (body: unknown) => unknown): Promise<void> {
  const running = inFlight.get(url);
  if (running) return running;
  set(url, { ...(entries.get(url) ?? EMPTY), loading: true });
  const request = fetch(url)
    .then((response) => (response.ok ? (response.json() as Promise<unknown>) : Promise.reject(new Error(`HTTP ${response.status}`))))
    .then((body) => {
      const value = read(body);
      if (value === null) throw new Error("Unexpected response");
      set(url, { value, at: Date.now(), failedAt: null, loading: false });
    })
    .catch(() => set(url, { ...(entries.get(url) ?? EMPTY), failedAt: Date.now(), loading: false }))
    .finally(() => inFlight.delete(url));
  inFlight.set(url, request);
  return request;
}

/** Test helper: forget every loaded answer. */
export function resetWhaleFeeds(): void {
  entries.clear();
  inFlight.clear();
}

export interface WhaleResourceState<T> {
  /** The answer, or null until it has arrived. */
  value: T | null;
  /** No answer, and the last load failed. */
  failed: boolean;
  /** A load is running (the shown answer, if any, may be replaced soon). */
  loading: boolean;
  retry: () => void;
}

/** The answer at `url` (checked by `read`), loaded after render when missing or older than FEED_TTL_MS; null loads nothing. */
export function useWhaleResource<T>(url: string | null, read: (body: unknown) => T | null): WhaleResourceState<T> {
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
    if (current.value !== null && now - current.at < FEED_TTL_MS) return;
    if (current.value === null && current.failedAt !== null && now - current.failedAt < RETRY_AFTER_MS) return;
    void load(url, read);
  }, [url, read]);

  const retry = useCallback(() => {
    if (url) void load(url, read);
  }, [url, read]);
  return { value: entry.value as T | null, failed: entry.value === null && entry.failedAt !== null && !entry.loading, loading: entry.loading, retry };
}

export interface WhaleFeedState {
  /** The feed, or null until it has arrived. */
  feed: WhaleFeed | null;
  failed: boolean;
  loading: boolean;
  retry: () => void;
}

/** The feed at `url` (see useWhaleResource). */
export function useWhaleFeed(url: string | null): WhaleFeedState {
  const { value, failed, loading, retry } = useWhaleResource(url, readFeed);
  return { feed: value, failed, loading, retry };
}
