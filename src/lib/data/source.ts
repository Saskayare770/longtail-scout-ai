import type { DataSourceId } from "@/lib/types";

/** Cookie that stores the user's data-source choice so the server can honour it. */
export const SOURCE_COOKIE = "ltsai.source";

/**
 * Why the live data is shown as delayed (the label's hint says which):
 * - "refresh_failed": the last rebuild failed, or the data stayed old past the grace period, so the last
 *   good data is shown;
 * - "old_data": nothing failed, but the data shown is older than usual (the cached answers had not been
 *   refreshed yet, e.g. after an idle spell);
 * - "old_sol_price": only the SOL price is older than usual.
 */
export type StaleReason = "refresh_failed" | "old_data" | "old_sol_price";

/** Which source served this request, and whether live data could be used at all. */
export interface SourceInfo {
  active: DataSourceId;
  /** True when the server has a CoinGecko key configured. */
  liveAvailable: boolean;
  /** Set when the live source failed while loading shared shell data. */
  error: string | null;
  /** Some of the data shown is older than it should be (see staleReason). */
  stale?: boolean;
  /** Why it counts as delayed. */
  staleReason?: StaleReason | null;
  /** When the delayed data was produced upstream (ISO), if known. */
  staleAsOf?: string | null;
  /** Part of the data is still missing (e.g. sectors or liquidity loading). */
  partial?: boolean;
}

/** The live data's health, known once the list is built (streamed to the status labels after the first byte). */
export type SourceStatus = Pick<SourceInfo, "error"> & {
  stale: boolean;
  partial: boolean;
  staleReason: StaleReason | null;
  staleAsOf: string | null;
};

/** Client-side: remember a source choice for a year, then let the server re-render. */
export function writeSourceCookie(source: DataSourceId): void {
  document.cookie = `${SOURCE_COOKIE}=${source}; path=/; max-age=31536000; samesite=lax`;
}
