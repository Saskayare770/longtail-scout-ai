import { DEFAULT_WEIGHTS } from "@/lib/score";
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
  },
  ai: {
    model: "scout-deep",
    depth: "standard",
    includeRisks: true,
    citeSources: true,
    temperature: 0.3,
  },
  scoreWeights: { ...DEFAULT_WEIGHTS },
};
