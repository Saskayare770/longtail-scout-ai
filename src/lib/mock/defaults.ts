import { DEFAULT_WEIGHTS } from "@/lib/score";
import { DEFAULT_WHALE_ALERTS } from "@/lib/alerts/whale-prefs";
import type { Preferences } from "@/lib/types";

export const DEFAULT_PREFERENCES: Preferences = {
  theme: "dark",
  dataSource: "mock",
  currency: "USD",
  density: "cozy",
  showSparklines: true,
  compactNumbers: true,
  reducedMotion: false,
  scanner: {
    minLiquidity: 150_000,
    maxAgeDays: 400,
    minHolders: 2_000,
    minScore: 45,
    sectors: [],
    includeHighRisk: false,
    requireVerified: false,
  },
  alerts: {
    enabled: true,
    scoreThreshold: 75,
    priceMovePct: 15,
    liquidityDropPct: 20,
    channel: "in-app",
    whales: DEFAULT_WHALE_ALERTS,
  },
  ai: {
    language: "en",
  },
  scoreWeights: { ...DEFAULT_WEIGHTS },
};
