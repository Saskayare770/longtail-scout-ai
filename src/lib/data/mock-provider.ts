import type { DataProvider, TokenIdCheck } from "@/lib/data/provider";
import { MOCK_MARKET } from "@/lib/mock/market";
import { RESEARCH_RUNS } from "@/lib/mock/research";
import { SIGNALS, tradesFor } from "@/lib/mock/signals";
import { TOKEN_BY_SLUG, TOKENS } from "@/lib/mock/tokens";
import type { Trade } from "@/lib/types";

export const mockProvider: DataProvider = {
  id: "mock",
  label: "Simulated dataset",
  live: false,

  async getMarket() {
    return MOCK_MARKET;
  },

  async getTicker() {
    return { solPrice: MOCK_MARKET.solPrice, solChange24h: MOCK_MARKET.solChange24h };
  },

  async getTokens() {
    return TOKENS;
  },

  peekTokens() {
    return TOKENS;
  },

  // The simulated dataset has no coins outside Solana; live top coins would mix real data into the simulation.
  async getTopCoins() {
    return [];
  },

  async getToken(slug: string) {
    return TOKEN_BY_SLUG.get(slug) ?? null;
  },

  async getSignals() {
    return SIGNALS;
  },

  async getResearchRuns() {
    return RESEARCH_RUNS;
  },

  async getNewListings() {
    // The simulated dataset has no launch feed; never invent new tokens.
    return [];
  },

  async getStatus() {
    // Simulated data is never stale or partial.
    return { stale: false, staleReason: null, staleAsOf: null, partial: false, asOf: null };
  },

  async getShellStatus() {
    return { error: null, stale: false, staleReason: null, staleAsOf: null, partial: false };
  },

  async getNewListingsStatus() {
    return { stale: false, staleReason: null, staleAsOf: null, partial: false, asOf: null };
  },

  async checkTokenIds(ids: readonly string[]) {
    return ids.map((id): TokenIdCheck => (TOKEN_BY_SLUG.has(id) ? "known" : "unknown"));
  },

  async getTrades(tokenId: string) {
    const token = TOKEN_BY_SLUG.get(tokenId);
    if (!token || token.metrics.price === null) return [] satisfies Trade[];
    return tradesFor(tokenId, token.metrics.price);
  },

  // No simulated whale trades: the screens say whale trades need live data.
  async getWhaleTrades() {
    return [];
  },
};

// Which provider serves a request is decided in `src/lib/data/resolve.ts` (getDataSource).
