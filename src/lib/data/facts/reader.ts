import "server-only";
import { readTokenFacts, type StoredTokenFacts } from "@/lib/data/facts/store";
import { db } from "@/lib/db/client";

/**
 * Stored token facts for the live provider (listing dates, holder counts):
 * one database read per server process every READ_EVERY_MS, shared by every
 * request; a failed read keeps the last good map and is tried again after
 * RETRY_MS. Never throws: without a database the lists show "—".
 *
 * The memo lives on globalThis: Next loads this module separately for pages and
 * route handlers, and each copy would otherwise read the table on its own.
 */

const READ_EVERY_MS = 10 * 60_000;
const RETRY_MS = 2 * 60_000;

export type TokenFactsMap = ReadonlyMap<string, StoredTokenFacts>;

interface ReaderState {
  cached: TokenFactsMap | null;
  readAt: number;
  retryAt: number;
  inflight: Promise<TokenFactsMap | null> | null;
}

const STATE_KEY = Symbol.for("longtail-scout.facts.reader");

function readerState(): ReaderState {
  const holder = globalThis as unknown as Record<symbol, ReaderState | undefined>;
  return (holder[STATE_KEY] ??= { cached: null, readAt: 0, retryAt: 0, inflight: null });
}

export function storedTokenFacts(now: number = Date.now()): Promise<TokenFactsMap | null> {
  const state = readerState();
  if (state.cached && now - state.readAt < READ_EVERY_MS) return Promise.resolve(state.cached);
  if (now < state.retryAt) return Promise.resolve(state.cached);
  state.inflight ??= (async () => {
    try {
      state.cached = await readTokenFacts(await db(), now);
      state.readAt = now;
    } catch (error) {
      state.retryAt = now + RETRY_MS;
      console.warn("[facts] stored token facts unavailable:", error instanceof Error ? error.name : "unknown");
    } finally {
      state.inflight = null;
    }
    return state.cached;
  })();
  return state.inflight;
}
