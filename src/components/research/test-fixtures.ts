import type { AiResearchRun } from "@/lib/ai/types";
import type { ResearchPickerToken } from "@/components/research/composer-logic";

/**
 * Invented data for research UI tests (never real API output). Imported only
 * by *.test.ts(x) files.
 */
export function makeRun(overrides: Partial<AiResearchRun> = {}): AiResearchRun {
  return {
    id: "run-1",
    template: "risk_review",
    question: null,
    language: "en",
    tokens: [{ id: "zeta-test", symbol: "ZETA", name: "Zeta Test Token" }],
    summary: "ZETA trades thin pools relative to its volume.",
    thesis: [{ text: "Volume is high relative to market cap.", facts: ["t1.volume24h", "t1.turnover"] }],
    risks: [{ text: "Holder count is not reported.", facts: ["t1.holders"] }],
    unknowns: ["ZETA holders"],
    facts: [
      { id: "t1.price", label: "ZETA price", value: 0.0000234, unit: "usd", source: "CoinGecko", asOf: "2026-12-08T10:00:00.000Z" },
      { id: "t1.change24h", label: "ZETA 24h change", value: 12.34, unit: "pct", source: "CoinGecko", asOf: "2026-12-08T10:00:00.000Z" },
      { id: "t1.volume24h", label: "ZETA 24h volume", value: 1_250_000, unit: "usd", source: "CoinGecko", asOf: "2026-12-08T10:00:00.000Z" },
      {
        id: "t1.turnover",
        label: "ZETA 24h volume as % of market cap",
        value: 41.5,
        unit: "pct",
        source: "Longtail Scout",
        asOf: "2026-12-08T10:00:00.000Z",
      },
      { id: "t1.holders", label: "ZETA holders", value: null, unit: "count", source: "CoinGecko", asOf: null },
    ],
    sources: [
      { label: "ZETA: CoinGecko market and on-chain data", asOf: "2026-12-08T10:00:00.000Z" },
      { label: "Longtail Score and risk level (computed by Longtail Scout)", asOf: null },
    ],
    coverage: 86,
    model: "test-model-1",
    createdAt: "2026-12-08T10:05:00.000Z",
    dataAsOf: "2026-12-08T10:00:00.000Z",
    droppedClaims: 0,
    cached: false,
    ...overrides,
  };
}

export const PICKER_TOKENS: ResearchPickerToken[] = [
  { id: "zeta-test", symbol: "ZETA", name: "Zeta Test Token", image: null, sector: "DeFi" },
  { id: "omega-coin", symbol: "OMG", name: "Omega Coin", image: null, sector: "Meme" },
  { id: "alpha-fi", symbol: "ALF", name: "Alpha Finance", image: null, sector: "DeFi" },
  { id: "DupMint111111111111111111111111111111111111", symbol: "DUP", name: "Dup One", image: null, sector: "Meme" },
  { id: "DupMint222222222222222222222222222222222222", symbol: "DUP", name: "Dup Two", image: null, sector: "Meme" },
  { id: "zeta-wrapped", symbol: "WZETA", name: "Wrapped Zeta", image: null, sector: "Infra" },
];
