import "server-only";
import { observedAt } from "@/lib/data/observed-at";

/**
 * Server-only CoinGecko Pro API client.
 *
 * - The key is read from the server environment (`COINGECKO_API_KEY`) and sent
 *   only in the `x-cg-pro-api-key` header — never in a URL, log line or error.
 * - Every request has a timeout. Rate limits (429), timeouts, network failures
 *   and 5xx responses are retried with exponential backoff; Retry-After wins.
 *   A request `deadline` (see withBudget) caps attempts and waits: a wait that
 *   would end past it fails at once instead.
 * - Errors are normalised into `CoinGeckoError` with a stable `kind`.
 * - Responses are cached by Next's fetch cache (`revalidate`) so pages do not
 *   spend credits on every request.
 */

export const COINGECKO_PRO_BASE = "https://pro-api.coingecko.com/api/v3";

export type CoinGeckoErrorKind =
  | "not_configured"
  | "unauthorized"
  | "forbidden"
  | "plan_restricted"
  | "rate_limited"
  | "not_found"
  | "bad_request"
  | "upstream"
  | "timeout"
  | "network"
  | "invalid_response";

const RETRYABLE: ReadonlySet<CoinGeckoErrorKind> = new Set(["rate_limited", "upstream", "timeout", "network"]);

export class CoinGeckoError extends Error {
  readonly kind: CoinGeckoErrorKind;
  readonly status: number | null;
  /** CoinGecko's own error code (e.g. 10005 = plan restricted), when present. */
  readonly code: number | null;
  readonly retryAfterMs: number | null;

  constructor(
    kind: CoinGeckoErrorKind,
    message: string,
    details: { status?: number | null; code?: number | null; retryAfterMs?: number | null } = {},
  ) {
    super(message);
    this.name = "CoinGeckoError";
    this.kind = kind;
    this.status = details.status ?? null;
    this.code = details.code ?? null;
    this.retryAfterMs = details.retryAfterMs ?? null;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export interface CoinGeckoClientOptions {
  apiKey: string;
  baseUrl?: string;
  /** Per-attempt timeout. Default 10s. */
  timeoutMs?: number;
  /** Extra attempts after the first for retryable failures. Default 2. */
  maxRetries?: number;
  /** First backoff delay; doubles each retry, capped at 8s. Default 500ms. */
  backoffMs?: number;
  /** Next.js fetch-cache lifetime in seconds. Default 300 (5 minutes). */
  revalidateSeconds?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface CoinGeckoResult<T> {
  data: T;
  /** When CoinGecko produced the response (ISO), from its Date/Age headers; see observedAt. */
  fetchedAt: string;
}

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  /** Cache lifetime for this request, overriding the client default. 0 = do not cache. */
  revalidateSeconds?: number;
  /** Per-attempt timeout for slow endpoints (e.g. 250-coin market pages). */
  timeoutMs?: number;
  /**
   * Answer only from Next's Data Cache (set by the guard during a pause). The
   * request keeps its cache key (same URL, headers and `next.revalidate`) but
   * carries an already-aborted signal: Next returns a cached entry without
   * touching the signal, while a cache miss reaches the network layer and
   * fails at once. Uncached (`revalidateSeconds: 0`) requests fail without a
   * fetch. One attempt, no retries.
   */
  cacheOnly?: boolean;
  /** Latest time (epoch ms) this request may still run, retries and Retry-After waits included. */
  deadline?: number;
  /** Retries after the first attempt for this request, overriding the client default. */
  maxRetries?: number;
}

export interface CoinGeckoClient {
  get<T>(path: string, query?: Record<string, QueryValue>, options?: RequestOptions): Promise<CoinGeckoResult<T>>;
}

/** A client whose requests all end by `deadline` (see withBudget). */
export interface BudgetedClient extends CoinGeckoClient {
  readonly deadline: number;
}

/**
 * Wraps a client so every request finishes by `deadline` (epoch ms) and is
 * retried at most `maxRetries` times. Used for page requests, which must stay
 * inside the host's function time limit: Retry-After and backoff waits are
 * never longer than the time that is left.
 */
export function withBudget(client: CoinGeckoClient, deadline: number, maxRetries = 1): BudgetedClient {
  return {
    deadline,
    get<T>(path: string, query?: Record<string, QueryValue>, options?: RequestOptions) {
      return client.get<T>(path, query, {
        ...options,
        deadline: Math.min(options?.deadline ?? Number.POSITIVE_INFINITY, deadline),
        maxRetries: Math.min(options?.maxRetries ?? maxRetries, maxRetries),
      });
    },
  };
}

/** Message of the error a cache-only request gets on a cache miss (the guard's pause). */
export const PAUSED_MESSAGE = "CoinGecko calls are paused after repeated errors and this response is not cached";

const MAX_BACKOFF_MS = 8_000;

function buildUrl(baseUrl: string, path: string, query: Record<string, QueryValue> = {}): string {
  if (!path.startsWith("/")) throw new CoinGeckoError("bad_request", `CoinGecko path must start with "/": ${path}`);
  const url = new URL(baseUrl.replace(/\/$/, "") + path);
  for (const [key, value] of Object.entries(query)) {
    if (value === null || value === undefined) continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 60_000);
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, Math.min(date - Date.now(), 60_000)) : null;
}

/** Pulls CoinGecko's error code/message out of the known body shapes. */
function readErrorBody(body: unknown): { code: number | null; message: string | null } {
  if (typeof body !== "object" || body === null) return { code: null, message: null };
  const record = body as Record<string, unknown>;
  const status = (typeof record.status === "object" && record.status !== null ? record.status : record) as Record<
    string,
    unknown
  >;
  const code = typeof status.error_code === "number" ? status.error_code : null;
  const message =
    typeof status.error_message === "string"
      ? status.error_message
      : typeof record.error === "string"
        ? record.error
        : null;
  return { code, message };
}

/** Maps an HTTP failure to a stable error. The path is safe to include; the key never is. */
export function errorFromResponse(status: number, body: unknown, path: string, retryAfter: string | null): CoinGeckoError {
  const { code, message } = readErrorBody(body);
  const detail = message ? `: ${message.slice(0, 160)}` : "";
  const meta = { status, code, retryAfterMs: parseRetryAfter(retryAfter) };
  if (code === 10005) return new CoinGeckoError("plan_restricted", `Endpoint not available on this plan (${path})${detail}`, meta);
  if (code === 10002 || code === 10010 || code === 10011 || status === 401) {
    return new CoinGeckoError("unauthorized", `CoinGecko rejected the API key (${path})${detail}`, meta);
  }
  if (status === 429) return new CoinGeckoError("rate_limited", `CoinGecko rate limit reached (${path})`, meta);
  if (status === 403) return new CoinGeckoError("forbidden", `CoinGecko blocked the request (${path})${detail}`, meta);
  if (status === 404) return new CoinGeckoError("not_found", `Not found on CoinGecko (${path})`, meta);
  if (status === 408) return new CoinGeckoError("timeout", `CoinGecko timed out (${path})`, meta);
  if (status >= 500) return new CoinGeckoError("upstream", `CoinGecko server error ${status} (${path})`, meta);
  return new CoinGeckoError("bad_request", `CoinGecko returned ${status} (${path})${detail}`, meta);
}

function errorFromThrown(error: unknown, path: string): CoinGeckoError {
  if (error instanceof CoinGeckoError) return error;
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") return new CoinGeckoError("timeout", `CoinGecko request timed out (${path})`);
  return new CoinGeckoError("network", `Could not reach CoinGecko (${path})`);
}

export function createCoinGeckoClient(options: CoinGeckoClientOptions): CoinGeckoClient {
  const apiKey = options.apiKey.trim();
  if (!apiKey) throw new CoinGeckoError("not_configured", "COINGECKO_API_KEY is empty.");
  const baseUrl = options.baseUrl ?? COINGECKO_PRO_BASE;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maxRetries = options.maxRetries ?? 2;
  const backoffMs = options.backoffMs ?? 500;
  const revalidate = options.revalidateSeconds ?? 300;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  async function attempt<T>(
    url: string,
    path: string,
    revalidateSeconds: number,
    attemptTimeoutMs: number,
    cacheOnly: boolean,
  ): Promise<CoinGeckoResult<T>> {
    const paused = () => new CoinGeckoError("rate_limited", `${PAUSED_MESSAGE} (${path})`);
    // Nothing to read from the cache for an uncached request: fail without a fetch.
    if (cacheOnly && revalidateSeconds <= 0) throw paused();
    let response: Response;
    try {
      response = await fetchImpl(url, {
        headers: { accept: "application/json", "x-cg-pro-api-key": apiKey },
        // fetch would forward the custom key header to wherever a redirect points: never follow one.
        redirect: "error",
        // The signal is not part of Next's cache key, so a cache-only request still finds the cached entry.
        signal: cacheOnly ? AbortSignal.abort() : AbortSignal.timeout(Math.max(1, Math.ceil(attemptTimeoutMs))),
        ...(revalidateSeconds > 0 ? { next: { revalidate: revalidateSeconds } } : { cache: "no-store" }),
      } as RequestInit);
    } catch (error) {
      if (cacheOnly) throw paused();
      throw errorFromThrown(error, path);
    }
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!response.ok) throw errorFromResponse(response.status, body, path, response.headers.get("retry-after"));
    if (body === null || typeof body !== "object") {
      throw new CoinGeckoError("invalid_response", `CoinGecko returned a non-JSON body (${path})`, { status: response.status });
    }
    return { data: body as T, fetchedAt: observedAt(response.headers, now()) };
  }

  return {
    async get<T>(path: string, query?: Record<string, QueryValue>, requestOptions?: RequestOptions) {
      const url = buildUrl(baseUrl, path, query);
      const revalidateSeconds = requestOptions?.revalidateSeconds ?? revalidate;
      const attemptTimeoutMs = requestOptions?.timeoutMs ?? timeoutMs;
      const cacheOnly = requestOptions?.cacheOnly === true;
      const retries = cacheOnly ? 0 : Math.max(0, requestOptions?.maxRetries ?? maxRetries);
      const deadline = requestOptions?.deadline ?? Number.POSITIVE_INFINITY;
      for (let retry = 0; ; retry += 1) {
        const left = deadline - now();
        if (left <= 0) throw new CoinGeckoError("timeout", `CoinGecko request ran out of time (${path})`);
        try {
          return await attempt<T>(url, path, revalidateSeconds, Math.min(attemptTimeoutMs, left), cacheOnly);
        } catch (thrown) {
          const error = errorFromThrown(thrown, path);
          if (!error.retryable || retry >= retries) throw error;
          const wait = error.retryAfterMs ?? Math.min(backoffMs * 2 ** retry, MAX_BACKOFF_MS);
          // Never wait past the budget only to fail afterwards: give up now.
          if (now() + wait >= deadline) throw error;
          await sleep(wait);
        }
      }
    },
  };
}

/**
 * Returns a client when `COINGECKO_API_KEY` is set on the server, otherwise null.
 * The base URL is fixed to the Pro API on purpose: no setting can redirect the
 * key to another host.
 */
export function coinGeckoFromEnv(env: Record<string, string | undefined> = process.env): CoinGeckoClient | null {
  const apiKey = env.COINGECKO_API_KEY?.trim();
  if (!apiKey) return null;
  return createCoinGeckoClient({ apiKey });
}
