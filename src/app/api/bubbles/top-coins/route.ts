import { NextResponse, type NextRequest } from "next/server";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";
import { packList } from "@/lib/data/wire";
import { jsonError } from "@/lib/http/request";
import type { DataSourceId } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];

/**
 * GET /api/bubbles/top-coins?source=coingecko|mock → { packed: PackedList }
 *
 * The market's largest coins across all chains (BTC, ETH, BNB, …) for the Bubbles screen, packed like the
 * token list. Public market data only; nothing about the visitor. The URL names the page's source like
 * /api/tokens, so a shared cache never mixes live coins into the simulated dataset (which has none). The
 * server asks CoinGecko at most once every 5 minutes (one call), and a minute of shared caching keeps a
 * burst of visitors from reaching the server at all.
 */
export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("source");
  if (!SOURCES.includes(requested as DataSourceId)) return jsonError(400, "Unknown data source.");

  const { provider, info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");

  try {
    const coins = await provider.getTopCoins();
    return NextResponse.json(
      { packed: packList(forList(coins)) },
      { headers: { "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=60" } },
    );
  } catch (error) {
    if (!(error instanceof CoinGeckoError)) throw error;
    return jsonError(503, "The top coins are unavailable right now.");
  }
}
