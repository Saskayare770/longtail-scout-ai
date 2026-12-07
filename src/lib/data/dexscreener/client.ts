import "server-only";
import { observedAt } from "@/lib/data/observed-at";

/**
 * Server-only DexScreener API client (free, no key).
 *
 * - Fixed base URL; no credentials of any kind are sent (in particular never
 *   the CoinGecko key).
 * - Timeout per attempt, one retry with backoff on 5xx/timeout/network
 *   (never on 429, which would only add load while rate-limited).
 * - Responses are cached by Next's fetch cache. DexScreener documents a limit
 *   of 60 requests/minute on its profile endpoints, so callers keep the
 *   cache lifetime at a minute or more.
 * - Terms: free for commercial and non-commercial use; the data may not be
 *   resold or used to build a direct DexScreener competitor.
 */

export const DEXSCREENER_BASE = "https://api.dexscreener.com";

export type DexScreenerErrorKind = "rate_limited" | "not_found" | "bad_request" | "upstream" | "timeout" | "network" | "invalid_response";

// A 429 is not retried: retrying at once would only add load while the limit applies.
const RETRYABLE: ReadonlySet<DexScreenerErrorKind> = new Set(["upstream", "timeout", "network"]);

export class DexScreenerError extends Error {
  readonly kind: DexScreenerErrorKind;
  readonly status: number | null;

  constructor(kind: DexScreenerErrorKind, message: string, status: number | null = null) {
    super(message);
    this.name = "DexScreenerError";
    this.kind = kind;
    this.status = status;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export interface DexScreenerClientOptions {
  timeoutMs?: number;
  maxRetries?: number;
  backoffMs?: number;
  revalidateSeconds?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface DexScreenerResult<T> {
  data: T;
  fetchedAt: string;
}

export interface DexScreenerClient {
  get<T>(path: string, options?: { revalidateSeconds?: number }): Promise<DexScreenerResult<T>>;
}

function errorFor(status: number, path: string): DexScreenerError {
  if (status === 429) return new DexScreenerError("rate_limited", `DexScreener rate limit reached (${path})`, status);
  if (status === 404) return new DexScreenerError("not_found", `Not found on DexScreener (${path})`, status);
  if (status >= 500) return new DexScreenerError("upstream", `DexScreener server error ${status} (${path})`, status);
  return new DexScreenerError("bad_request", `DexScreener returned ${status} (${path})`, status);
}

export function createDexScreenerClient(options: DexScreenerClientOptions = {}): DexScreenerClient {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRetries = options.maxRetries ?? 1;
  const backoffMs = options.backoffMs ?? 750;
  const defaultRevalidate = options.revalidateSeconds ?? 120;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  async function attempt<T>(path: string, revalidate: number): Promise<DexScreenerResult<T>> {
    let response: Response;
    try {
      response = await fetchImpl(DEXSCREENER_BASE + path, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
        next: { revalidate },
      } as RequestInit);
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw new DexScreenerError("timeout", `DexScreener timed out (${path})`);
      throw new DexScreenerError("network", `Could not reach DexScreener (${path})`);
    }
    if (!response.ok) throw errorFor(response.status, path);
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch {
      throw new DexScreenerError("invalid_response", `DexScreener returned a non-JSON body (${path})`, response.status);
    }
    if (body === null || typeof body !== "object") {
      throw new DexScreenerError("invalid_response", `DexScreener returned an unexpected body (${path})`, response.status);
    }
    return { data: body as T, fetchedAt: observedAt(response.headers, now()) };
  }

  return {
    async get<T>(path: string, requestOptions?: { revalidateSeconds?: number }) {
      if (!path.startsWith("/")) throw new DexScreenerError("bad_request", `DexScreener path must start with "/": ${path}`);
      const revalidate = requestOptions?.revalidateSeconds ?? defaultRevalidate;
      for (let retry = 0; ; retry += 1) {
        try {
          return await attempt<T>(path, revalidate);
        } catch (error) {
          const normalised = error instanceof DexScreenerError ? error : new DexScreenerError("network", `DexScreener request failed (${path})`);
          if (!normalised.retryable || retry >= maxRetries) throw normalised;
          await sleep(backoffMs * 2 ** retry);
        }
      }
    },
  };
}
