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
}

/** Client-side: remember a source choice for a year, then let the server re-render. */
export function writeSourceCookie(source: DataSourceId): void {
  document.cookie = `${SOURCE_COOKIE}=${source}; path=/; max-age=31536000; samesite=lax`;
}
