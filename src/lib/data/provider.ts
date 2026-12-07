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
}
