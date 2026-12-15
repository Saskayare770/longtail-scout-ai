import { NextResponse, type NextRequest } from "next/server";
import { authLimits } from "@/lib/auth/limits";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { getDataSource } from "@/lib/data/resolve";
import type { WalletProfileAnswer } from "@/lib/data/whales/answers";
import { reusedLookup, runWalletLookup } from "@/lib/data/whales/lookup";
import { whaleCoinGecko } from "@/lib/data/whales/refresh";
import { readWalletProfile } from "@/lib/data/whales/wallets";
import { db } from "@/lib/db/client";
import { clientNetwork, jsonError, readJsonRequest } from "@/lib/http/request";
import type { DataSourceId } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];
const REQUESTS_PER_MINUTE = 60;
/** New full lookups per network an hour (per process; the daily credit cap holds across instances). */
export const LOOKUPS_PER_HOUR = 10;
const CACHE = "public, max-age=60, s-maxage=60, stale-while-revalidate=60";
const LIVE_ONLY: WalletProfileAnswer = { liveOnly: true, profile: null, lookup: null };

/**
 * GET /api/whales/wallet/{address}?source=coingecko|mock → WalletProfileAnswer
 *
 * What the app knows about a Solana wallet (labels with reasons, its whale trades of 7 days, its place in
 * followed tokens' top-trader and top-holder lists, its age) plus a full lookup from the last 30 minutes.
 * Database only: no upstream call.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const search = request.nextUrl.searchParams;
  const requested = search.get("source");
  if (!isSolanaAddress(address)) return jsonError(400, "Not a Solana address.");
  if (!SOURCES.includes(requested as DataSourceId) || [...search.keys()].some((key) => key !== "source")) return jsonError(400, "Unknown request.");
  const hit = authLimits.hit(`whales:net:${clientNetwork(request)}`, REQUESTS_PER_MINUTE, 60_000);
  if (!hit.ok) return jsonError(429, "Too many requests. Wait a moment.", {}, hit.retryAfterSeconds);

  const { info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");
  if (info.active === "mock") return NextResponse.json(LIVE_ONLY, { headers: { "cache-control": CACHE } });
  try {
    const client = await db();
    const now = Date.now();
    const [profile, reused] = await Promise.all([readWalletProfile(client, address, now), reusedLookup(client, address, now)]);
    return NextResponse.json({ liveOnly: false, profile, lookup: reused?.lookup ?? null } satisfies WalletProfileAnswer, {
      headers: { "cache-control": CACHE },
    });
  } catch (error) {
    console.warn("[whales] wallet profile unavailable:", error instanceof Error ? error.name : "unknown");
    return jsonError(503, "Wallet data is unavailable right now.");
  }
}

/**
 * POST /api/whales/wallet/{address} {source} → WalletLookupAnswer
 *
 * A full lookup (CoinGecko wallet PnL, balances and trades on Solana): reused for 30 minutes, else
 * LOOKUPS_PER_HOUR new ones per network and a daily cap for the whole site. Same-origin JSON only.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isSolanaAddress(address)) return jsonError(400, "Not a Solana address.");
  const body = await readJsonRequest(request, 1_024);
  if (!body.ok) return body.response;
  const requested = (body.value as { source?: unknown } | null)?.source;
  if (!SOURCES.includes(requested as DataSourceId)) return jsonError(400, "Unknown data source.");
  const network = clientNetwork(request);
  const hit = authLimits.hit(`whales:net:${network}`, REQUESTS_PER_MINUTE, 60_000);
  if (!hit.ok) return jsonError(429, "Too many requests. Wait a moment.", {}, hit.retryAfterSeconds);

  const { info } = await getDataSource();
  if (info.active !== requested) return jsonError(409, "The data source changed. Reload the page.");
  if (info.active === "mock") return jsonError(400, "Wallet lookups need live data.");
  const coingecko = whaleCoinGecko(process.env);
  if (!coingecko) return jsonError(503, "Wallet lookups are not available right now.");

  try {
    const client = await db();
    const now = Date.now();
    const reused = await reusedLookup(client, address, now);
    if (reused) return NextResponse.json(reused, { headers: { "cache-control": "no-store" } });
    const lookups = authLimits.hit(`whales:lookup:${network}`, LOOKUPS_PER_HOUR, 3_600_000);
    if (!lookups.ok) return jsonError(429, "That is enough wallet lookups for now. Try again later.", {}, lookups.retryAfterSeconds);
    const outcome = await runWalletLookup(client, coingecko, address, now);
    if (!outcome.ok) return jsonError(outcome.status, outcome.error);
    return NextResponse.json(outcome.answer, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.warn("[whales] wallet lookup unavailable:", error instanceof Error ? error.name : "unknown");
    return jsonError(503, "Wallet lookups are unavailable right now.");
  }
}
