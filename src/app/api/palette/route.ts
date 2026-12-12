import { NextResponse, type NextRequest } from "next/server";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import { jsonError } from "@/lib/http/request";
import type { DataSourceId, PaletteToken } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];

/**
 * GET /api/palette?source=coingecko|mock → { tokens: PaletteToken[] }
 *
 * The command palette's token list, loaded the first time the palette opens
 * instead of riding along with every page (3,000+ entries). Only the few public
 * fields the palette shows; no secrets, nothing about the visitor.
 *
 * The data source still comes from `getDataSource()` (key + `ltsai.source`
 * cookie). `source` names the source the page was rendered with and is part of
 * the URL, so a shared cache keyed by URL can never hand simulated tokens to a
 * live page or the other way round; a request whose cookie resolves to the
 * other source is answered uncached.
 */
export async function GET(request: NextRequest) {
  const requested = request.nextUrl.searchParams.get("source");
  if (!SOURCES.includes(requested as DataSourceId)) return jsonError(400, "Unknown data source.");

  const { provider, info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");

  try {
    const tokens = await provider.getTokens();
    const body: PaletteToken[] = tokens.map((token) => ({
      id: token.id,
      slug: token.slug,
      symbol: token.symbol,
      name: token.name,
      sector: token.sector,
      accent: token.accent,
      mint: token.mint,
      change24h: token.metrics.change24h,
    }));
    return NextResponse.json(
      { tokens: body },
      {
        // The URL already names the source, so the cached copy is the same for every visitor.
        headers: { "cache-control": "public, max-age=0, s-maxage=60, stale-while-revalidate=60" },
      },
    );
  } catch (error) {
    // Live data unavailable: the palette still offers navigation and says token search is down.
    if (!(error instanceof CoinGeckoError)) throw error;
    return jsonError(503, "Token search is unavailable right now.");
  }
}
