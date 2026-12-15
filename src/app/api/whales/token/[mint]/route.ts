import { NextResponse, type NextRequest } from "next/server";
import { authLimits } from "@/lib/auth/limits";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { getDataSource } from "@/lib/data/resolve";
import type { TokenWhaleAnswer } from "@/lib/data/whales/answers";
import { readTokenLists, walletLabelsFor } from "@/lib/data/whales/wallets";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError } from "@/lib/http/request";
import type { DataSourceId } from "@/lib/types";
import { WHALE_WINDOW_HOURS } from "@/lib/whales";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];
const REQUESTS_PER_MINUTE = 60;
const CACHE = "public, max-age=60, s-maxage=60, stale-while-revalidate=60";
/** Rows per list on the token page. */
export const LIST_SIZE = 20;
const LIVE_ONLY: TokenWhaleAnswer = { liveOnly: true, followed: false, traders: [], holders: [], labels: {} };

/**
 * GET /api/whales/token/{mint}?source=coingecko|mock → TokenWhaleAnswer
 *
 * A token's stored top traders (by realized profit) and top holders, with the labels of those wallets and of
 * the wallets behind its stored whale trades, for its token page. Database only: no upstream call. Only
 * followed tokens have lists; any other mint answers `followed: false` with what labels there are.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ mint: string }> }) {
  const { mint } = await params;
  const search = request.nextUrl.searchParams;
  const requested = search.get("source");
  if (!isSolanaAddress(mint)) return jsonError(400, "Unknown token.");
  if (!SOURCES.includes(requested as DataSourceId) || [...search.keys()].some((key) => key !== "source")) return jsonError(400, "Unknown request.");
  const hit = authLimits.hit(`whales:net:${clientNetwork(request)}`, REQUESTS_PER_MINUTE, 60_000);
  if (!hit.ok) return jsonError(429, "Too many requests. Wait a moment.", {}, hit.retryAfterSeconds);

  const { info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");
  if (info.active === "mock") return NextResponse.json(LIVE_ONLY, { headers: { "cache-control": CACHE } });
  try {
    const client = await db();
    const now = Date.now();
    const lists = await readTokenLists(client, mint, LIST_SIZE);
    const recent = await client.execute({
      sql: "SELECT DISTINCT wallet FROM whale_trades WHERE mint = ? AND at >= ? AND wallet IS NOT NULL LIMIT 200",
      args: [mint, now - WHALE_WINDOW_HOURS * 3_600_000],
    });
    const wallets = [...lists.traders.map((row) => row.wallet), ...lists.holders.map((row) => row.wallet), ...recent.rows.map((row) => String(row.wallet))];
    const labels = wallets.length > 0 ? await walletLabelsFor(client, wallets, now) : {};
    return NextResponse.json({ liveOnly: false, ...lists, labels } satisfies TokenWhaleAnswer, { headers: { "cache-control": CACHE } });
  } catch (error) {
    console.warn("[whales] token lists unavailable:", error instanceof Error ? error.name : "unknown");
    return jsonError(503, "Whale data is unavailable right now.");
  }
}
