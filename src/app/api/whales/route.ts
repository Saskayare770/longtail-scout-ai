import { NextResponse, type NextRequest } from "next/server";
import { authLimits } from "@/lib/auth/limits";
import { getDataSource } from "@/lib/data/resolve";
import { readWhaleFeed } from "@/lib/data/whales/store";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError } from "@/lib/http/request";
import type { DataSourceId } from "@/lib/types";
import { parseWhaleQuery, type WhaleFeed } from "@/lib/whales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];
/** Per network a minute (per process): a page changes filters a few times; shared caches answer the rest. */
const REQUESTS_PER_MINUTE = 60;
const CACHE = "public, max-age=60, s-maxage=60, stale-while-revalidate=60";

/** The simulated dataset has no whale trades: nothing simulated is shown as live. */
const LIVE_ONLY: WhaleFeed = { liveOnly: true, trades: [], tokens: [], flows: [], labels: {}, updatedAt: null };

/**
 * GET /api/whales?source=coingecko|mock[&min=&side=&mint=&limit=&smart=1] → WhaleFeed
 *
 * The whale feed (src/lib/whales.ts) from the app database, which the scheduled refresh fills: no upstream
 * call here. Public on-chain trade data only; nothing about the visitor. Every parameter comes from a short
 * fixed list (unknown parameters are refused), so a shared cache holds a bounded number of answers. The URL
 * names the page's source like /api/tokens: 409 when the cookie says otherwise.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const requested = params.get("source");
  if (!SOURCES.includes(requested as DataSourceId)) return jsonError(400, "Unknown data source.");
  const query = parseWhaleQuery(params);
  if (!query) return jsonError(400, "Unknown filter.");

  const hit = authLimits.hit(`whales:net:${clientNetwork(request)}`, REQUESTS_PER_MINUTE, 60_000);
  if (!hit.ok) return jsonError(429, "Too many requests. Wait a moment.", {}, hit.retryAfterSeconds);

  const { info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");
  if (info.active === "mock") return NextResponse.json(LIVE_ONLY, { headers: { "cache-control": CACHE } });

  let feed: WhaleFeed;
  try {
    feed = await readWhaleFeed(await db(), query, Date.now());
  } catch (error) {
    console.warn("[whales] feed unavailable:", error instanceof Error ? error.name : "unknown");
    return jsonError(503, "Whale trades are unavailable right now.");
  }
  return NextResponse.json(feed, { headers: { "cache-control": CACHE } });
}
