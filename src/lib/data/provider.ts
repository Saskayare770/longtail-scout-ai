import type {
  MarketSnapshot,
  NewListing,
  ResearchRun,
  Signal,
  Token,
  Trade,
} from "@/lib/types";
import type { SourceStatus, StaleReason } from "@/lib/data/source";
import type { WhaleTrade } from "@/lib/whales";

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
   * cache entry not refreshed yet). Show "Live · delayed", with staleReason in the hint.
   */
  stale: boolean;
  /** Why it is stale (null when it is not). */
  staleReason: StaleReason | null;
  /** When the data the reason is about was produced upstream (ISO), if known. */
  staleAsOf: string | null;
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
  /** The whole list (~3,000 live tokens), built when the last build is too old: only for pages that show it. */
  getTokens(): Promise<Token[]>;
  /**
   * The list this server built last, without building one (null when it has none or it is too old). For extras that must
   * not cost a build of their own: token page peers and rank, the Settings sector list.
   */
  peekTokens(): Token[] | null;
  /**
   * The market's largest coins across all chains (BTC, ETH, BNB, …; stablecoins and wrapped copies left out),
   * for the Bubbles screen only: they are not Solana tokens and never join the list. Live sources only; the
   * simulated dataset has none.
   */
  getTopCoins(): Promise<Token[]>;
  getToken(slug: string): Promise<Token | null>;
  getSignals(): Promise<Signal[]>;
  getResearchRuns(): Promise<ResearchRun[]>;
  getTrades(tokenId: string): Promise<Trade[]>;
  /**
   * The token's trades of at least WHALE_MIN_USD over the last day, across all its pools, newest first (live
   * sources only; the simulated dataset has none, so nothing simulated is shown as live).
   */
  getWhaleTrades(tokenId: string): Promise<WhaleTrade[]>;
  /** Newly launched tokens (live sources only; the simulated dataset has none). */
  getNewListings(): Promise<NewListing[]>;
  /** Cheap, no upstream calls: reads the state of the last build. */
  getStatus(): Promise<DataStatus>;
  /**
   * The shell's status labels, called once the layout's own loads are done. Waits at most `waitMs` for the
   * page to start loading the list and then for that load (and reports on the list); a page that loads no
   * list gets the source's health without one. Never starts a build. Rejects when this request's list load
   * failed.
   */
  getShellStatus(waitMs: number): Promise<SourceStatus>;
  /** Cheap, no upstream calls: freshness of the New feed (call after getNewListings). */
  getNewListingsStatus(): Promise<DataStatus>;
  /** Checks ids against what the data already knows, before any per-token work is started. */
  checkTokenIds(ids: readonly string[]): Promise<TokenIdCheck[]>;
}
