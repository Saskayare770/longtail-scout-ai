import "server-only";

import { cookies } from "next/headers";
import { coinGeckoFromEnv, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { createCoinGeckoProvider, knownMintOf, warmKnownLiveIds } from "@/lib/data/coingecko/provider";
import { createDexScreenerClient, type DexScreenerClient } from "@/lib/data/dexscreener/client";
import { storedTokenFacts } from "@/lib/data/facts/reader";
import type { TrackedCoin } from "@/lib/data/facts/store";
import { mockProvider } from "@/lib/data/mock-provider";
import { solanaChainFromEnv } from "@/lib/data/solana/chain";
import type { DataProvider } from "@/lib/data/provider";
import { SOURCE_COOKIE, type SourceInfo } from "@/lib/data/source";
import type { WhaleCandidate } from "@/lib/whales";

/**
 * The single place that decides where data comes from.
 *
 * - With `COINGECKO_API_KEY` set on the server, live CoinGecko data is the
 *   default; the user can opt into the simulated dataset in Settings (cookie).
 * - Without a key, the simulated dataset is used and labelled as such.
 * - Live failures are never papered over with simulated data.
 *
 * Each mode has one provider per server process. The live provider's
 * request-scoped caches (React cache) are keyed by its client, so a new
 * provider per call would make generateMetadata and the page load (and pay
 * for) the same token twice.
 */

let liveClient: CoinGeckoClient | null | undefined;

function getLiveClient(): CoinGeckoClient | null {
  if (liveClient === undefined) liveClient = coinGeckoFromEnv();
  return liveClient;
}

let dexClient: DexScreenerClient | undefined;

function getDexClient(): DexScreenerClient {
  dexClient ??= createDexScreenerClient();
  return dexClient;
}

let liveProvider: DataProvider | undefined;

function getLiveProvider(client: CoinGeckoClient): DataProvider {
  liveProvider ??= createCoinGeckoProvider(client, getDexClient(), solanaChainFromEnv(), storedTokenFacts);
  return liveProvider;
}

export async function getDataSource(): Promise<{ provider: DataProvider; info: SourceInfo }> {
  const client = getLiveClient();
  const choice = (await cookies()).get(SOURCE_COOKIE)?.value;
  if (client && choice !== "mock") {
    return { provider: getLiveProvider(client), info: { active: "coingecko", liveAvailable: true, error: null } };
  }
  return { provider: mockProvider, info: { active: "mock", liveAvailable: client !== null, error: null } };
}

/**
 * The coins on the live list (CoinGecko id + Solana mint), for scheduled jobs
 * that run outside a page request (the token-facts refresh). Null without a
 * live key or when the list cannot be built.
 */
export async function liveTrackedCoins(): Promise<TrackedCoin[] | null> {
  const client = getLiveClient();
  if (!client) return null;
  try {
    const tokens = await getLiveProvider(client).getTokens();
    return tokens.flatMap((token) => (token.coingeckoId ? [{ id: token.coingeckoId, mint: token.mint || null }] : []));
  } catch {
    return null;
  }
}

/**
 * The Solana mints of coin ids (watchlist ids of accounts with whale alerts),
 * for the whale refresh: from memory, loading the daily coin→mint map first
 * (one /coins/list call a day, shared with the pages) when some id is not
 * known yet, waiting at most `waitMs`. Ids without a known mint are left out.
 * Never throws.
 */
export async function liveMintsFor(coinIds: readonly string[], waitMs: number): Promise<Map<string, string>> {
  const client = getLiveClient();
  if (!client || coinIds.length === 0) return new Map();
  try {
    if (coinIds.some((id) => knownMintOf(id) === null)) await warmKnownLiveIds(client, waitMs);
    return new Map(coinIds.flatMap((id) => {
      const mint = knownMintOf(id);
      return mint ? [[id, mint] as const] : [];
    }));
  } catch {
    return new Map();
  }
}

/**
 * The live list's tokens for the whale refresh's pick, which only uses them
 * to name tokens and leave out stablecoins and staked SOL: the list this
 * process built last when it is recent, never a build (about 0.7 s of
 * billed CPU every 15 minutes for names the pool list also gives). Null
 * without a live key or a recent list.
 */
export async function liveWhaleCandidates(): Promise<WhaleCandidate[] | null> {
  const client = getLiveClient();
  if (!client) return null;
  try {
    return getLiveProvider(client).peekTokens();
  } catch {
    return null;
  }
}
