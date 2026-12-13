import type {
  MarketSnapshot,
  NewListing,
  ResearchRun,
  Signal,
  Token,
  Trade,
} from "@/lib/types";

/**
 * The single seam between UI and data. Screens never import mock modules
 * directly — they call this interface. Swapping in CoinGecko later means
 * writing one more implementation, not touching a single component.
 */
/** Health of the live data, for the shell's source badge. */
export interface DataStatus {
  /**
   * The data shown is older than it should be: the last rebuild failed, or
   * upstream answers were older than twice their cache lifetime (an expired
   * cache entry served because its refresh failed). Show "Live · delayed".
   */
  stale: boolean;
  /** Some sources were missing in the last build (e.g. sectors or liquidity still loading). */
  partial: boolean;
  /** When the shown data was produced upstream (ISO), if known. */
  asOf: string | null;
}

/**
 * Result of a cheap id check (no per-token upstream calls):
 * - "known": the live data already lists this token;
 * - "unknown": not a valid id, or the complete lookups prove it is not tracked;
 * - "unverified": cannot be confirmed without looking it up (a fresh mint, or
 *   the lookups are still loading).
 */
export type TokenIdCheck = "known" | "unknown" | "unverified";

/** The SOL quote the top bar shows. */
export type MarketTicker = Pick<MarketSnapshot, "solPrice" | "solChange24h">;

export interface DataProvider {
  readonly id: string;
  readonly label: string;
  readonly live: boolean;
  getMarket(): Promise<MarketSnapshot>;
  /** The top bar's SOL quote: one cached call, never the whole list (null fields when it cannot be read). */
  getTicker(): Promise<MarketTicker>;
  getTokens(): Promise<Token[]>;
  getToken(slug: string): Promise<Token | null>;
  getSignals(): Promise<Signal[]>;
  getResearchRuns(): Promise<ResearchRun[]>;
  getTrades(tokenId: string): Promise<Trade[]>;
  /** Newly launched tokens (live sources only; the simulated dataset has none). */
  getNewListings(): Promise<NewListing[]>;
  /** Cheap, no upstream calls: reads the state of the last build. */
  getStatus(): Promise<DataStatus>;
  /** Cheap, no upstream calls: freshness of the New feed (call after getNewListings). */
  getNewListingsStatus(): Promise<DataStatus>;
  /** Checks ids against what the data already knows, before any per-token work is started. */
  checkTokenIds(ids: readonly string[]): Promise<TokenIdCheck[]>;
}
