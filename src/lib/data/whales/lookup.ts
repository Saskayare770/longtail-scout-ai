import "server-only";
import type { Client } from "@libsql/client";
import { CoinGeckoError, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { coinGeckoPausedFor } from "@/lib/data/coingecko/guard";
import type { WalletLookupAnswer, WalletLookupPart } from "@/lib/data/whales/answers";
import { returnWhaleCredits, takeWhaleCredits } from "@/lib/data/whales/budget";
import { walletLookupFrom } from "@/lib/data/whales/parse";
import { saveWalletLookup, storedWalletLookup } from "@/lib/data/whales/wallets";

/**
 * A visitor's full wallet lookup (owner decision 2026-12-15): CoinGecko's wallet PnL, balances and trades on
 * Solana, LOOKUP_CREDITS credits from the daily "wallet" cap (./budget.ts), stored 30 minutes so a second
 * visitor (or a reload) costs nothing. The address is public on-chain data; nothing about the visitor is
 * sent or stored. Callers rate-limit per network first.
 */

export const LOOKUP_CREDITS = 3;
const CALL_TIMEOUT_MS = 8_000;
const PARTS: readonly WalletLookupPart[] = ["pnl", "balances", "trades"];

export type LookupOutcome =
  | { ok: true; answer: WalletLookupAnswer }
  | { ok: false; status: 429 | 503; error: string };

/** A lookup made in the last 30 minutes, or null (no credits). */
export async function reusedLookup(client: Client, wallet: string, now: number): Promise<WalletLookupAnswer | null> {
  const stored = await storedWalletLookup(client, wallet, now);
  return stored ? { lookup: stored, missing: [], reused: true } : null;
}

export async function runWalletLookup(client: Client, coingecko: CoinGeckoClient, wallet: string, now: number): Promise<LookupOutcome> {
  const reused = await reusedLookup(client, wallet, now);
  if (reused) return { ok: true, answer: reused };
  if (coinGeckoPausedFor() > 0) return { ok: false, status: 503, error: "Wallet lookups are paused for a moment. Try again in a few minutes." };

  const credits = await takeWhaleCredits(client, "wallet", LOOKUP_CREDITS, now);
  if (credits.granted < LOOKUP_CREDITS) {
    await returnWhaleCredits(client, "wallet", credits.granted, credits.day);
    return { ok: false, status: 429, error: "Today's wallet lookups are used up. Try again after midnight UTC." };
  }
  const deadline = Date.now() + 2 * CALL_TIMEOUT_MS;
  const options = { revalidateSeconds: 0, timeoutMs: CALL_TIMEOUT_MS, deadline, maxRetries: 0 } as const;
  const answers = await Promise.allSettled([
    coingecko.get<unknown>(`/onchain/wallets/${wallet}/pnl`, { networks: "solana", per_page: 50 }, options),
    coingecko.get<unknown>(`/onchain/wallets/${wallet}/balances`, { networks: "solana", sort: "value_usd_desc", per_page: 50 }, options),
    coingecko.get<unknown>(`/onchain/networks/solana/wallets/${wallet}/trades`, { per_page: 50 }, options),
  ]);
  const missing = PARTS.filter((_, index) => answers[index].status === "rejected");
  const bodies = answers.map((answer) => (answer.status === "fulfilled" ? answer.value.data : null));
  if (missing.length === PARTS.length) {
    const kinds = answers.flatMap((answer) => (answer.status === "rejected" && answer.reason instanceof CoinGeckoError ? [answer.reason.kind] : []));
    console.warn("[whales] wallet lookup failed:", kinds.join(",") || "unknown");
    // Nothing came back for these credits: a refused plan or key is not worth retrying soon.
    return {
      ok: false,
      status: 503,
      error: kinds.includes("plan_restricted") || kinds.includes("forbidden") ? "Wallet lookups are not available right now." : "The wallet could not be looked up right now. Try again later.",
    };
  }
  const lookup = walletLookupFrom(bodies[0], bodies[1], bodies[2], now);
  // Only a complete lookup is reused; a partial one is shown once.
  if (missing.length === 0) await saveWalletLookup(client, wallet, lookup);
  return { ok: true, answer: { lookup, missing, reused: false } };
}
