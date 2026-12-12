import type { NextRequest } from "next/server";
import { authLimits } from "@/lib/auth/limits";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import { parseWatchedRequest, watchedTokens } from "@/lib/data/watched";
import { clientNetwork, jsonError, jsonOk, readJsonRequest } from "@/lib/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 300 ids of up to 80 characters, quoted and separated, plus the source. */
const MAX_BODY = 32_768;
/** Per network a minute (per process): a page load asks once, a sync that adds tokens asks again. */
const REQUESTS_PER_MINUTE = 60;

/**
 * POST /api/watchlist/tokens { source, ids } → { packed, symbols }
 *
 * The Watchlist's saved tokens with their figures, from the same token list the other pages use
 * (no upstream call of its own). Only public market fields; the ids are only looked up in memory.
 */
export async function POST(request: NextRequest) {
  const hit = authLimits.hit(`watched:net:${clientNetwork(request)}`, REQUESTS_PER_MINUTE, 60_000);
  if (!hit.ok) return jsonError(429, "Too many requests. Wait a moment.", {}, hit.retryAfterSeconds);

  const read = await readJsonRequest(request, MAX_BODY);
  if (!read.ok) return read.response;
  const parsed = parseWatchedRequest(read.value);
  if (!parsed) return jsonError(400, "Send the data source and 1–300 token ids.");

  const { provider, info } = await getDataSource();
  if (info.active !== parsed.source) return jsonError(409, "The data source changed. Reload the page.");

  try {
    return jsonOk(watchedTokens(await provider.getTokens(), parsed.ids));
  } catch (error) {
    // Live data unavailable: the page says the figures could not be loaded; it never falls back to simulated data.
    if (!(error instanceof CoinGeckoError)) throw error;
    return jsonError(503, "Token figures are unavailable right now.");
  }
}
