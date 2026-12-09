import "server-only";
import { base58Decode } from "@/lib/auth/crypto";
import { parseLargestAccounts, parseMintAccount, parseNetworkStatus } from "@/lib/data/solana/parse";
import { createSolanaRpc, rpcUrlFrom, SolanaRpcError, type SolanaRpcClient } from "@/lib/data/solana/rpc";
import type { LargestAccounts, OnchainMint, SolanaNetworkStatus } from "@/lib/types";

/**
 * Reads token facts and network state straight from the Solana blockchain.
 *
 * Every answer is optional: a failure, a timeout or a refused method gives
 * null and the page shows what the indexers reported instead. Nothing here
 * throws into a page.
 *
 * Cost controls (per server process):
 * - Answers are memoized (mint 10 min, largest accounts 15 min, network 30 s)
 *   and concurrent requests for the same key share one call.
 * - At most `MINT_LOOKUPS_PER_MINUTE` new mints are looked up a minute.
 * - A rate limit pauses that method for a minute; an auth error pauses every
 *   method for five.
 * - Only real mints (base58 that decodes to 32 bytes) are sent.
 */

export const MINT_TTL_MS = 10 * 60_000;
export const LARGEST_TTL_MS = 15 * 60_000;
export const NETWORK_TTL_MS = 30_000;
export const MINT_LOOKUPS_PER_MINUTE = 120;
/**
 * getTokenLargestAccounts scans every token account of the mint, so it is slow
 * on widely held tokens (JUP often needed more than 2.5 s on a free plan, checked 2026-12-09).
 * One long attempt, no retry: a retry would repeat the heaviest call.
 */
export const LARGEST_TIMEOUT_MS = 10_000;
const MAX_ENTRIES = 2_000;
const RATE_LIMIT_PAUSE_MS = 60_000;
const AUTH_PAUSE_MS = 5 * 60_000;

export interface SolanaChain {
  /** The mint account, or null (not a mint, or the chain could not be read). */
  mint(address: string): Promise<OnchainMint | null>;
  /** False when largest accounts are never read (public endpoint). */
  readonly largestAccountsEnabled: boolean;
  /** The ten largest token accounts of a mint, or null. */
  largestAccounts(mint: OnchainMint): Promise<LargestAccounts | null>;
  /** Network throughput and epoch, or null. */
  network(): Promise<SolanaNetworkStatus | null>;
}

export interface SolanaChainOptions {
  now?: () => number;
  log?: (message: string) => void;
}

/** A real mint address: base58 that decodes to exactly 32 bytes. */
export function isMintAddress(value: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value) && base58Decode(value)?.length === 32;
}

interface Entry<T> {
  value: T;
  expires: number;
}

/** Small TTL memo with a size cap (oldest entries go first) and shared in-flight loads. */
class Memo<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly inflight = new Map<string, Promise<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number,
  ) {}

  get(key: string): { hit: true; value: T } | { hit: false } {
    const entry = this.entries.get(key);
    if (!entry) return { hit: false };
    if (entry.expires <= this.now()) {
      this.entries.delete(key);
      return { hit: false };
    }
    return { hit: true, value: entry.value };
  }

  load(key: string, loader: () => Promise<{ value: T; keep: boolean }>): Promise<T> {
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const promise = loader()
      .then(({ value, keep }) => {
        if (keep) {
          this.entries.delete(key);
          this.entries.set(key, { value, expires: this.now() + this.ttlMs });
          while (this.entries.size > MAX_ENTRIES) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined) break;
            this.entries.delete(oldest);
          }
        }
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, promise);
    return promise;
  }
}

export function createSolanaChain(rpc: SolanaRpcClient, options: SolanaChainOptions = {}): SolanaChain {
  const now = options.now ?? Date.now;
  const log = options.log ?? ((message: string) => console.warn(message));
  const mints = new Memo<OnchainMint | null>(MINT_TTL_MS, now);
  const largest = new Memo<LargestAccounts | null>(LARGEST_TTL_MS, now);
  const networkMemo = new Memo<SolanaNetworkStatus | null>(NETWORK_TTL_MS, now);
  const pausedUntil = new Map<string, number>();
  let lookupWindow = 0;
  let lookups = 0;
  const lastLogged = new Map<string, number>();

  function paused(method: string): boolean {
    const until = Math.max(pausedUntil.get(method) ?? 0, pausedUntil.get("*") ?? 0);
    return until > now();
  }

  function report(method: string, error: unknown): void {
    if (error instanceof SolanaRpcError) {
      if (error.kind === "rate_limited") pausedUntil.set(method, now() + RATE_LIMIT_PAUSE_MS);
      if (error.kind === "unauthorized") pausedUntil.set("*", now() + AUTH_PAUSE_MS);
    }
    // Kind and method only: the endpoint URL may carry an API key.
    const kind = error instanceof SolanaRpcError ? error.kind : "unexpected";
    const key = `${method}:${kind}`;
    if ((lastLogged.get(key) ?? 0) > now() - 60_000) return;
    lastLogged.set(key, now());
    log(`[solana-rpc] ${kind}: ${method}${error instanceof SolanaRpcError && error.code !== null ? ` (${error.code})` : ""}`);
  }

  function takeLookup(): boolean {
    const window = Math.floor(now() / 60_000);
    if (window !== lookupWindow) {
      lookupWindow = window;
      lookups = 0;
    }
    if (lookups >= MINT_LOOKUPS_PER_MINUTE) return false;
    lookups += 1;
    return true;
  }

  return {
    largestAccountsEnabled: !rpc.isPublic,

    async mint(address) {
      if (!isMintAddress(address)) return null;
      const cached = mints.get(address);
      if (cached.hit) return cached.value;
      if (paused("getAccountInfo")) return null;
      return mints.load(address, async () => {
        if (!takeLookup()) return { value: null, keep: false };
        try {
          const answer = await rpc.call<unknown>("getAccountInfo", [address, { encoding: "jsonParsed", commitment: "confirmed" }]);
          // "Not a mint" is an answer too, so it is remembered like a mint.
          return { value: parseMintAccount(address, answer.result, answer.fetchedAt), keep: true };
        } catch (error) {
          report("getAccountInfo", error);
          return { value: null, keep: false };
        }
      });
    },

    async largestAccounts(mint) {
      // The public endpoint answers this method with 429 every time (checked 2026-12-09): skip it there.
      if (rpc.isPublic || !isMintAddress(mint.address)) return null;
      const cached = largest.get(mint.address);
      if (cached.hit) return cached.value;
      if (paused("getTokenLargestAccounts")) return null;
      return largest.load(mint.address, async () => {
        try {
          const answer = await rpc.call<unknown>("getTokenLargestAccounts", [mint.address, { commitment: "confirmed" }], {
            timeoutMs: LARGEST_TIMEOUT_MS,
            maxRetries: 0,
          });
          const parsed = parseLargestAccounts(answer.result, mint, answer.fetchedAt);
          return { value: parsed, keep: parsed !== null };
        } catch (error) {
          report("getTokenLargestAccounts", error);
          return { value: null, keep: false };
        }
      });
    },

    async network() {
      const cached = networkMemo.get("network");
      if (cached.hit) return cached.value;
      if (paused("getEpochInfo") && paused("getRecentPerformanceSamples")) return null;
      return networkMemo.load("network", async () => {
        const [samples, epoch] = await Promise.all([
          paused("getRecentPerformanceSamples")
            ? null
            : rpc.call<unknown>("getRecentPerformanceSamples", [5]).catch((error: unknown) => {
                report("getRecentPerformanceSamples", error);
                return null;
              }),
          paused("getEpochInfo")
            ? null
            : rpc.call<unknown>("getEpochInfo", [{ commitment: "confirmed" }]).catch((error: unknown) => {
                report("getEpochInfo", error);
                return null;
              }),
        ]);
        const fetchedAt = epoch?.fetchedAt ?? samples?.fetchedAt ?? new Date(now()).toISOString();
        const status = parseNetworkStatus(samples?.result ?? null, epoch?.result ?? null, fetchedAt);
        // Only a complete answer is remembered; a partial one is shown once and retried next time.
        return { value: status, keep: samples !== null && epoch !== null && status !== null };
      });
    },
  };
}

let chain: SolanaChain | null | undefined;

/**
 * The process-wide chain reader from `SOLANA_RPC_URL` (public endpoint when
 * unset), or null when it is "off" or invalid.
 */
export function solanaChainFromEnv(): SolanaChain | null {
  if (chain !== undefined) return chain;
  const url = rpcUrlFrom(process.env.SOLANA_RPC_URL);
  if (!url) {
    if ((process.env.SOLANA_RPC_URL ?? "").trim().toLowerCase() !== "off") {
      console.warn("[solana-rpc] SOLANA_RPC_URL is not a valid https URL; on-chain checks are off");
    }
    chain = null;
    return chain;
  }
  chain = createSolanaChain(createSolanaRpc(url));
  return chain;
}
