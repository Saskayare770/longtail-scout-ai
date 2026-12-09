import "server-only";
import { observedAt } from "@/lib/data/observed-at";

/**
 * Server-only Solana JSON-RPC client.
 *
 * - The endpoint comes from `SOLANA_RPC_URL` (https only; a provider such as
 *   Helius puts its API key in the URL), else the public mainnet endpoint.
 *   The URL is never logged or put in an error message: only the method.
 * - `redirect: "error"`: fetch would otherwise send the request, and the key
 *   in its URL, on to wherever a redirect points.
 * - Timeout per attempt; one retry with backoff on 5xx, timeouts and network
 *   errors, never on a rate limit (that would only add load). A call can set
 *   its own timeout and retries (slow methods such as getTokenLargestAccounts).
 * - Nothing is cached here (JSON-RPC errors arrive with HTTP 200 and must not
 *   be stored); the chain service (`chain.ts`) memoizes the answers.
 */

export const PUBLIC_SOLANA_RPC = "https://api.mainnet-beta.solana.com";

export type SolanaRpcErrorKind =
  | "rate_limited"
  | "unauthorized"
  | "upstream"
  | "timeout"
  | "network"
  | "invalid_response"
  | "rpc_error";

const RETRYABLE: ReadonlySet<SolanaRpcErrorKind> = new Set(["upstream", "timeout", "network"]);

export class SolanaRpcError extends Error {
  readonly kind: SolanaRpcErrorKind;
  /** HTTP status or JSON-RPC error code, when there was one. */
  readonly code: number | null;

  constructor(kind: SolanaRpcErrorKind, message: string, code: number | null = null) {
    super(message);
    this.name = "SolanaRpcError";
    this.kind = kind;
    this.code = code;
  }

  get retryable(): boolean {
    return RETRYABLE.has(this.kind);
  }
}

export interface SolanaRpcResult<T> {
  result: T;
  /** When the node produced the answer (ISO). */
  fetchedAt: string;
}

/** Per-call overrides, for methods that are slow on large tokens. */
export interface SolanaCallOptions {
  timeoutMs?: number;
  maxRetries?: number;
}

export interface SolanaRpcClient {
  /** True for the public endpoint (strict rate limits; some methods are refused there). */
  readonly isPublic: boolean;
  call<T>(method: string, params?: readonly unknown[], options?: SolanaCallOptions): Promise<SolanaRpcResult<T>>;
}

export interface SolanaRpcOptions {
  timeoutMs?: number;
  maxRetries?: number;
  backoffMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * The endpoint to use: `SOLANA_RPC_URL` when it is an https URL without
 * user info, the public endpoint when it is unset, and null (no RPC) when it
 * is "off" or not a valid https URL.
 */
export function rpcUrlFrom(value: string | undefined): URL | null {
  const text = value?.trim() ?? "";
  if (text === "") return new URL(PUBLIC_SOLANA_RPC);
  if (text.toLowerCase() === "off") return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  return url;
}

const METHOD = /^[A-Za-z]{3,40}$/;

function httpError(status: number, method: string): SolanaRpcError {
  if (status === 429) return new SolanaRpcError("rate_limited", `Solana RPC rate limit reached (${method})`, status);
  if (status === 401 || status === 403) return new SolanaRpcError("unauthorized", `Solana RPC refused the request (${method})`, status);
  if (status >= 500) return new SolanaRpcError("upstream", `Solana RPC server error ${status} (${method})`, status);
  return new SolanaRpcError("rpc_error", `Solana RPC returned ${status} (${method})`, status);
}

/** JSON-RPC error codes: 429 and -32429 are rate limits; -32005 (node behind) and -32603 (internal) are worth one retry. */
function rpcError(code: number | null, method: string): SolanaRpcError {
  if (code === 429 || code === -32429) return new SolanaRpcError("rate_limited", `Solana RPC rate limit reached (${method})`, code);
  if (code === -32005 || code === -32603) return new SolanaRpcError("upstream", `Solana RPC node error ${code} (${method})`, code);
  return new SolanaRpcError("rpc_error", `Solana RPC error ${code ?? "?"} (${method})`, code);
}

export function createSolanaRpc(endpoint: URL, options: SolanaRpcOptions = {}): SolanaRpcClient {
  const url = endpoint.toString();
  const isPublic = endpoint.origin === new URL(PUBLIC_SOLANA_RPC).origin;
  const timeoutMs = options.timeoutMs ?? 6_000;
  const maxRetries = options.maxRetries ?? 1;
  const backoffMs = options.backoffMs ?? 400;
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;

  async function attempt<T>(method: string, params: readonly unknown[], timeout: number): Promise<SolanaRpcResult<T>> {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(timeout),
        redirect: "error",
        cache: "no-store",
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw new SolanaRpcError("timeout", `Solana RPC timed out (${method})`);
      throw new SolanaRpcError("network", `Could not reach the Solana RPC (${method})`);
    }
    if (!response.ok) throw httpError(response.status, method);
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch {
      throw new SolanaRpcError("invalid_response", `Solana RPC returned a non-JSON body (${method})`);
    }
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      throw new SolanaRpcError("invalid_response", `Solana RPC returned an unexpected body (${method})`);
    }
    const record = body as { result?: unknown; error?: unknown };
    if (record.error !== undefined && record.error !== null) {
      const code = (record.error as { code?: unknown }).code;
      throw rpcError(typeof code === "number" && Number.isFinite(code) ? code : null, method);
    }
    if (!("result" in record)) throw new SolanaRpcError("invalid_response", `Solana RPC answer has no result (${method})`);
    return { result: record.result as T, fetchedAt: observedAt(response.headers, now()) };
  }

  return {
    isPublic,
    async call<T>(method: string, params: readonly unknown[] = [], callOptions: SolanaCallOptions = {}) {
      if (!METHOD.test(method)) throw new SolanaRpcError("rpc_error", "Invalid Solana RPC method name");
      const timeout = callOptions.timeoutMs ?? timeoutMs;
      const retries = callOptions.maxRetries ?? maxRetries;
      for (let retry = 0; ; retry += 1) {
        try {
          return await attempt<T>(method, params, timeout);
        } catch (error) {
          const normalised = error instanceof SolanaRpcError ? error : new SolanaRpcError("network", `Solana RPC request failed (${method})`);
          if (!normalised.retryable || retry >= retries) throw normalised;
          await sleep(backoffMs * 2 ** retry);
        }
      }
    },
  };
}
