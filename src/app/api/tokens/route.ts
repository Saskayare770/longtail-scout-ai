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
 * GET /api/tokens?source=coingecko|mock → { packed: PackedList }
 *
 * The whole token list (list fields only, packed like the page payloads), loaded by the browser after a
 * list page's first screen and shared by the Overview, Explorer and Scanner (see src/lib/data/list-seed.ts).
 * Public market data only; nothing about the visitor.
 *
 * Like /api/palette, the URL names the source the page was rendered with, so a shared cache keyed by URL
 * never hands simulated tokens to a live page or the other way round; a request whose cookie resolves to
 * the other source is answered uncached. The server rebuilds the list at most once every 5 minutes, so a
 * minute of caching (shared and in the browser, which reuses it between pages) adds little delay.
 */
export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("source");
  if (!SOURCES.includes(requested as DataSourceId)) return jsonError(400, "Unknown data source.");

  const { provider, info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");

  try {
    const tokens = await provider.getTokens();
    return NextResponse.json(
      { packed: packList(forList(tokens)) },
      { headers: { "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=60" } },
    );
  } catch (error) {
    // Live data unavailable: the page keeps its first screen and says the rest could not be loaded.
    if (!(error instanceof CoinGeckoError)) throw error;
    return jsonError(503, "The token list is unavailable right now.");
  }
}
