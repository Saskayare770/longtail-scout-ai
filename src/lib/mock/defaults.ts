import { DEFAULT_WEIGHTS } from "@/lib/score";
import type { Preferences, WatchItem } from "@/lib/types";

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

export const DEFAULT_WATCHLIST: WatchItem[] = [
  { tokenId: "slerf", addedAt: "2026-12-03T09:12:00.000Z", alertAbove: 0.1, alertBelow: 0.06, note: "Watch depth before adding size." },
  { tokenId: "nos", addedAt: "2026-12-04T11:40:00.000Z", alertAbove: 2.2, alertBelow: null, note: "Inference usage curve is steep." },
  { tokenId: "kmno", addedAt: "2026-11-28T16:05:00.000Z", alertAbove: null, alertBelow: 0.1, note: "Accumulation without price move." },
  { tokenId: "popcat", addedAt: "2026-12-05T08:30:00.000Z", alertAbove: 1.05, alertBelow: 0.78, note: "Cleanest meme setup this week." },
  { tokenId: "layer", addedAt: "2026-12-01T13:22:00.000Z", alertAbove: 1, alertBelow: null, note: "Pool depth expanding fast." },
  { tokenId: "ore", addedAt: "2026-11-30T19:48:00.000Z", alertAbove: 50, alertBelow: 32, note: "Miner accumulation, low float." },
  { tokenId: "myro", addedAt: "2026-12-05T21:10:00.000Z", alertAbove: 0.05, alertBelow: null, note: "Quiet wallet accumulation." },
  { tokenId: "drift", addedAt: "2026-11-26T10:00:00.000Z", alertAbove: null, alertBelow: 0.52, note: "One contract flag to recheck." },
];
