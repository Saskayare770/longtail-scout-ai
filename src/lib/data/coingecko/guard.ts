import "server-only";
import { CoinGeckoError, coinGeckoFromEnv, type CoinGeckoClient, type CoinGeckoErrorKind } from "@/lib/data/coingecko/client";

/**
 * Circuit breaker shared by everything in this server process that calls
 * CoinGecko (market data, exchange rates, alert prices): after an auth
 * failure or a rate limit that outlasted the client's retries, every caller
 * pauses briefly instead of piling up requests.
 */
let pausedUntil = 0;
const PAUSE_MS: Partial<Record<CoinGeckoErrorKind, number>> = { unauthorized: 5 * 60_000, rate_limited: 60_000 };

/** Milliseconds left in the current pause (0 when calls are allowed). */
export function coinGeckoPausedFor(now = Date.now()): number {
  return Math.max(0, pausedUntil - now);
}

/** Wraps a client so it honours and extends the shared pause; `onError` sees every CoinGecko error (for logging). */
export function guardClient(client: CoinGeckoClient, onError?: (error: CoinGeckoError) => void): CoinGeckoClient {
  return {
    async get<T>(...args: Parameters<CoinGeckoClient["get"]>) {
      if (Date.now() < pausedUntil) {
        throw new CoinGeckoError("rate_limited", `CoinGecko calls paused after repeated errors (${args[0]})`);
      }
      try {
        return await client.get<T>(...args);
      } catch (error) {
        if (error instanceof CoinGeckoError) {
          const pause = PAUSE_MS[error.kind];
          if (pause) pausedUntil = Math.max(pausedUntil, Date.now() + pause);
          onError?.(error);
        }
        throw error;
      }
    },
  };
}

/** The guarded client from `COINGECKO_API_KEY`, or null without a key. Use this outside the provider. */
export function guardedCoinGeckoFromEnv(onError?: (error: CoinGeckoError) => void): CoinGeckoClient | null {
  const client = coinGeckoFromEnv();
  return client ? guardClient(client, onError) : null;
}

/** Test hook: clears the shared pause. */
export function resetCoinGeckoPauseForTests(): void {
  pausedUntil = 0;
}
