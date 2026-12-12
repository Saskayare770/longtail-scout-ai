import "server-only";
import { readTokenFacts, type StoredTokenFacts } from "@/lib/data/facts/store";
import { db } from "@/lib/db/client";

/**
 * Stored token facts for the live provider (listing dates, holder counts):
 * one database read per server process every READ_EVERY_MS, shared by every
 * request; a failed read keeps the last good map and is tried again after
 * RETRY_MS. Never throws: without a database the lists show "—".
 */

const READ_EVERY_MS = 10 * 60_000;
const RETRY_MS = 2 * 60_000;

export type TokenFactsMap = ReadonlyMap<string, StoredTokenFacts>;

let cached: TokenFactsMap | null = null;
let readAt = 0;
let retryAt = 0;
let inflight: Promise<TokenFactsMap | null> | null = null;

export function storedTokenFacts(now: number = Date.now()): Promise<TokenFactsMap | null> {
  if (cached && now - readAt < READ_EVERY_MS) return Promise.resolve(cached);
  if (now < retryAt) return Promise.resolve(cached);
  inflight ??= (async () => {
    try {
      cached = await readTokenFacts(await db(), now);
      readAt = now;
    } catch (error) {
      retryAt = now + RETRY_MS;
      console.warn("[facts] stored token facts unavailable:", error instanceof Error ? error.name : "unknown");
    } finally {
      inflight = null;
    }
    return cached;
  })();
  return inflight;
}
