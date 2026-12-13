import { NextResponse, type NextRequest } from "next/server";
import { pickerList } from "@/components/research/composer-logic";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import { jsonError } from "@/lib/http/request";
import type { DataSourceId } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];

/**
 * GET /api/research/tokens?source=coingecko|mock → { tokens: ResearchPickerToken[] }
 *
 * The AI research picker's list (id, symbol, name, logo, sector of every tracked token), loaded after the
 * page's first screen instead of riding along in its HTML (about 100 KB compressed). Public market data
 * only; nothing about the visitor.
 *
 * Like /api/palette and /api/tokens, the URL names the source the page was rendered with, so a shared
 * cache keyed by URL never mixes simulated and live tokens; a request whose cookie resolves to the other
 * source is answered uncached.
 */
export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("source");
  if (!SOURCES.includes(requested as DataSourceId)) return jsonError(400, "Unknown data source.");

  const { provider, info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");

  try {
    const tokens = pickerList(await provider.getTokens());
    return NextResponse.json(
      { tokens },
      { headers: { "cache-control": "public, max-age=60, s-maxage=60, stale-while-revalidate=60" } },
    );
  } catch (error) {
    // Live data unavailable: the picker says token search is down; a pasted address still works.
    if (!(error instanceof CoinGeckoError)) throw error;
    return jsonError(503, "Token search is unavailable right now.");
  }
}
