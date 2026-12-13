import type { DataSourceId } from "@/lib/types";

/** Cookie that stores the user's data-source choice so the server can honour it. */
export const SOURCE_COOKIE = "ltsai.source";

/** Which source served this request, and whether live data could be used at all. */
export interface SourceInfo {
  active: DataSourceId;
  /** True when the server has a CoinGecko key configured. */
  liveAvailable: boolean;
  /** Set when the live source failed while loading shared shell data. */
  error: string | null;
  /** The last refresh failed and older data (at most 15 minutes) is shown. */
  stale?: boolean;
  /** Part of the data is still missing (e.g. sectors or liquidity loading). */
  partial?: boolean;
}

/** The live data's health, known once the list is built (streamed to the status labels after the first byte). */
export type SourceStatus = Pick<SourceInfo, "error"> & { stale: boolean; partial: boolean };

/** Client-side: remember a source choice for a year, then let the server re-render. */
export function writeSourceCookie(source: DataSourceId): void {
  document.cookie = `${SOURCE_COOKIE}=${source}; path=/; max-age=31536000; samesite=lax`;
}
