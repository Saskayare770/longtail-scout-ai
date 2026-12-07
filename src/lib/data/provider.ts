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
  /** The last rebuild failed; older data (at most 15 minutes) is being shown. */
  stale: boolean;
  /** Some sources were missing in the last build (e.g. sectors or liquidity still loading). */
  partial: boolean;
  /** When the shown token list was built (ISO), if known. */
  asOf: string | null;
}

export interface DataProvider {
  readonly id: string;
  readonly label: string;
  readonly live: boolean;
  getMarket(): Promise<MarketSnapshot>;
  getTokens(): Promise<Token[]>;
  getToken(slug: string): Promise<Token | null>;
  getSignals(): Promise<Signal[]>;
  getResearchRuns(): Promise<ResearchRun[]>;
  getTrades(tokenId: string): Promise<Trade[]>;
  /** Newly launched tokens (live sources only; the simulated dataset has none). */
  getNewListings(): Promise<NewListing[]>;
  /** Cheap, no upstream calls: reads the state of the last build. */
  getStatus(): Promise<DataStatus>;
}
