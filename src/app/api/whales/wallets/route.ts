import { NextResponse, type NextRequest } from "next/server";
import { authLimits } from "@/lib/auth/limits";
import { getDataSource } from "@/lib/data/resolve";
import type { WalletBoardAnswer } from "@/lib/data/whales/answers";
import { readWalletBoard } from "@/lib/data/whales/wallets";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError } from "@/lib/http/request";
import type { DataSourceId } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];
const REQUESTS_PER_MINUTE = 60;
const CACHE = "public, max-age=60, s-maxage=60, stale-while-revalidate=60";
/** Wallets per leaderboard. */
export const BOARD_SIZE = 50;
const LIVE_ONLY: WalletBoardAnswer = { liveOnly: true, active: [], smart: [], labels: {}, tokens: [] };

/**
 * GET /api/whales/wallets?source=coingecko|mock → WalletBoardAnswer
 *
 * The two wallet leaderboards (most whale trading over 7 days, most realized profit in the followed tokens'
 * top-trader lists) with labels, from the app database only: no upstream call. Public on-chain data about
 * addresses; nothing about the visitor. 409 when the cookie names another source.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const requested = params.get("source");
  if (!SOURCES.includes(requested as DataSourceId) || [...params.keys()].some((key) => key !== "source")) return jsonError(400, "Unknown request.");
  const hit = authLimits.hit(`whales:net:${clientNetwork(request)}`, REQUESTS_PER_MINUTE, 60_000);
  if (!hit.ok) return jsonError(429, "Too many requests. Wait a moment.", {}, hit.retryAfterSeconds);

  const { info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");
  if (info.active === "mock") return NextResponse.json(LIVE_ONLY, { headers: { "cache-control": CACHE } });
  try {
    const board = await readWalletBoard(await db(), Date.now(), BOARD_SIZE);
    return NextResponse.json({ liveOnly: false, ...board } satisfies WalletBoardAnswer, { headers: { "cache-control": CACHE } });
  } catch (error) {
    console.warn("[whales] wallet board unavailable:", error instanceof Error ? error.name : "unknown");
    return jsonError(503, "Whale wallets are unavailable right now.");
  }
}
