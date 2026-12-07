import "server-only";

import { cookies } from "next/headers";
import { coinGeckoFromEnv, type CoinGeckoClient } from "@/lib/data/coingecko/client";
import { createCoinGeckoProvider } from "@/lib/data/coingecko/provider";
import { createDexScreenerClient, type DexScreenerClient } from "@/lib/data/dexscreener/client";
import { mockProvider } from "@/lib/data/mock-provider";
import type { DataProvider } from "@/lib/data/provider";
import { SOURCE_COOKIE, type SourceInfo } from "@/lib/data/source";

/**
 * The single place that decides where data comes from.
 *
 * - With `COINGECKO_API_KEY` set on the server, live CoinGecko data is the
 *   default; the user can opt into the simulated dataset in Settings (cookie).
 * - Without a key, the simulated dataset is used and labelled as such.
 * - Live failures are never papered over with simulated data.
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

export async function getDataSource(): Promise<{ provider: DataProvider; info: SourceInfo }> {
  const client = getLiveClient();
  const choice = (await cookies()).get(SOURCE_COOKIE)?.value;
  if (client && choice !== "mock") {
    return { provider: createCoinGeckoProvider(client, getDexClient()), info: { active: "coingecko", liveAvailable: true, error: null } };
  }
  return { provider: mockProvider, info: { active: "mock", liveAvailable: client !== null, error: null } };
}
