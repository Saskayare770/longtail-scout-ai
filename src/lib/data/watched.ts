import { forOverview } from "@/lib/data/slim";
import { packOverview, type PackedOverview } from "@/lib/data/wire";
import { symbolCounts, symbolKey } from "@/lib/identity";
import type { DataSourceId, Token } from "@/lib/types";

/**
 * The Watchlist's figures for the saved tokens only. The saved ids live in the browser, so the page
 * used to receive all ~3,000 listed tokens (about 270 KB compressed) to show a handful; now it sends
 * the ids to POST /api/watchlist/tokens and gets those tokens back, packed like the other lists.
 */

/** Same cap as the watchlist itself (WATCHLIST_MAX in the watchlist provider). */
export const WATCHED_IDS_MAX = 300;

/** Token ids as the lists use them (CoinGecko ids, mints, simulated ids); only looked up in memory. */
const WATCHED_ID = /^[A-Za-z0-9._-]{1,80}$/;
const SOURCES: readonly DataSourceId[] = ["coingecko", "mock"];

export interface WatchedRequest {
  /** The data source the page was rendered with (a cookie change in between is refused). */
  source: DataSourceId;
  ids: string[];
}

export interface WatchedTokens {
  packed: PackedOverview;
  /** How many listed tokens share each returned token's symbol, when more than one does (the ×N badge). */
  symbols: Record<string, number>;
}

/** The request body, or null when it is not a known source with 1–300 well-formed ids. */
export function parseWatchedRequest(body: unknown): WatchedRequest | null {
  if (typeof body !== "object" || body === null) return null;
  const { source, ids } = body as { source?: unknown; ids?: unknown };
  if (!SOURCES.includes(source as DataSourceId)) return null;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > WATCHED_IDS_MAX) return null;
  if (!ids.every((id): id is string => typeof id === "string" && WATCHED_ID.test(id))) return null;
  return { source: source as DataSourceId, ids: [...new Set(ids)] };
}

/** The listed tokens among `ids`, in list order; ids the list does not have are left out. */
export function watchedTokens(tokens: readonly Token[], ids: readonly string[]): WatchedTokens {
  const wanted = new Set(ids);
  const picked = tokens.filter((token) => wanted.has(token.id));
  // Counted over the whole list, so a saved token is flagged when another listed token shares its symbol.
  const counts = symbolCounts(tokens);
  const symbols: Record<string, number> = {};
  for (const token of picked) {
    const key = symbolKey(token.symbol);
    const count = counts.get(key) ?? 0;
    if (count > 1) symbols[key] = count;
  }
  return { packed: packOverview(forOverview(picked)), symbols };
}
