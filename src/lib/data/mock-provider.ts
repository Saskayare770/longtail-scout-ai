import type { DataProvider } from "@/lib/data/provider";
import { DEFAULT_PREFERENCES, DEFAULT_WATCHLIST } from "@/lib/mock/defaults";
import { MOCK_MARKET } from "@/lib/mock/market";
import { RESEARCH_RUNS } from "@/lib/mock/research";
import { SIGNALS, tradesFor } from "@/lib/mock/signals";
import { TOKEN_BY_SLUG, TOKENS } from "@/lib/mock/tokens";
import type { Preferences, Trade } from "@/lib/types";

export const mockProvider: DataProvider = {
  id: "mock",
  label: "Simulated dataset",
  live: false,

  async getMarket() {
    return MOCK_MARKET;
  },

  async getTokens() {
    return TOKENS;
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

  async getTrades(tokenId: string) {
    const token = TOKEN_BY_SLUG.get(tokenId);
    if (!token) return [] satisfies Trade[];
    return tradesFor(tokenId, token.metrics.price);
  },
};

/**
 * Provider registry. `coingecko` is intentionally unimplemented in phase one:
 * the settings screen can select it, and every screen will show the same data
 * until a live implementation is added here.
 */
export const providerRegistry = {
  mock: mockProvider,
} as const;

export type ProviderId = keyof typeof providerRegistry;

export function resolveProvider(_preferences?: Preferences): DataProvider {
  void _preferences;
  return mockProvider;
}

export const DEFAULT_PREFS = DEFAULT_PREFERENCES;
export const DEFAULT_WATCH = DEFAULT_WATCHLIST;
