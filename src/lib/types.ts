/**
 * Domain types for Longtail Scout AI.
 * Every screen reads these shapes — the mock provider and any future
 * CoinGecko provider must both satisfy them.
 */

export type Chain = "solana";

export type Sector =
  | "DeFi"
  | "Meme"
  | "AI"
  | "Infra"
  | "RWA"
  | "Gaming"
  | "LST"
  | "DePIN"
  | "Oracle"
  | "Payments"
  | "NFT";

export type TokenTier = "major" | "mid" | "longtail";

export type RiskLevel = "low" | "medium" | "high";

export type ScoreGrade = "A" | "B" | "C" | "D";

export interface TokenMetrics {
  /** USD reference price. */
  price: number;
  change1h: number;
  change24h: number;
  change7d: number;
  /** Fully diluted market cap in USD. */
  marketCap: number;
  /** Rolling 24h traded volume in USD. */
  volume24h: number;
  /** On-chain pool depth in USD. */
  liquidity: number;
  holders: number;
  /** Days since first pool creation. */
  ageDays: number;
  /** 0–100 composite of social mentions, growth and sentiment. */
  socialVelocity: number;
  /** Number of open contract / distribution warnings. */
  safetyFlags: number;
  /** Multiple of market cap traded in 24h. */
  turnover: number;
}

export type ScoreFactorKey =
  | "liquidity"
  | "holders"
  | "momentum"
  | "maturity"
  | "social"
  | "safety";

export interface ScoreFactor {
  key: ScoreFactorKey;
  label: string;
  /** Percentage of the composite score. */
  weight: number;
  /** Normalised factor value, 0–100. */
  value: number;
  /** Points contributed to the composite. */
  contribution: number;
  hint: string;
}

export interface ScoreBreakdown {
  total: number;
  grade: ScoreGrade;
  factors: ScoreFactor[];
  /** Human-readable one-liner describing the dominant driver. */
  headline: string;
}

export interface Token {
  id: string;
  slug: string;
  symbol: string;
  name: string;
  chain: Chain;
  sector: Sector;
  tier: TokenTier;
  /** Hex accent used for the token mark. */
  accent: string;
  metrics: TokenMetrics;
  /** 32-point normalised price series, oldest → newest. */
  sparkline: number[];
  score: ScoreBreakdown;
  risk: RiskLevel;
  tags: string[];
  description: string;
  /** Simulated mint address, abbreviated in the UI. */
  mint: string;
  /** Primary DEX pool label. */
  pool: string;
  verified: boolean;
  listedAt: string;
}

export interface SectorRotation {
  sector: Sector;
  change24h: number;
  marketShare: number;
  volumeShare: number;
  breadth: number;
  tokens: number;
}

export interface MarketPoint {
  date: string;
  marketCap: number;
  volume: number;
}

export interface MarketSnapshot {
  totalMarketCap: number;
  volume24h: number;
  change24h: number;
  change7d: number;
  solPrice: number;
  solChange24h: number;
  solDominance: number;
  longtailHeat: number;
  tokensTracked: number;
  avgScore: number;
  newPools24h: number;
  /** 30 daily points, oldest → newest. */
  capSeries: MarketPoint[];
  rotation: SectorRotation[];
  /** ISO timestamp the snapshot was produced. */
  asOf: string;
}

export type SignalKind = "breakout" | "accumulation" | "liquidity" | "warning";

export interface Signal {
  id: string;
  tokenId: string;
  kind: SignalKind;
  title: string;
  detail: string;
  strength: number;
  /** Minutes before the snapshot timestamp. */
  agoMinutes: number;
}

export type ResearchStatus = "complete" | "running" | "queued";

export interface ResearchSource {
  label: string;
  kind: "on-chain" | "market" | "social" | "model";
  detail: string;
}

export interface ResearchRun {
  id: string;
  query: string;
  status: ResearchStatus;
  createdAt: string;
  agoMinutes: number;
  /** Simulated run duration in seconds. */
  runtimeSeconds: number;
  confidence: number;
  summary: string;
  thesis: string[];
  risks: string[];
  tags: string[];
  sources: ResearchSource[];
  tokens: string[];
  model: string;
}

export interface Trade {
  id: string;
  side: "buy" | "sell";
  amountUsd: number;
  price: number;
  wallet: string;
  at: string;
}

export interface WatchItem {
  tokenId: string;
  addedAt: string;
  alertAbove: number | null;
  alertBelow: number | null;
  note: string;
}

export type Currency = "USD" | "EUR" | "GBP" | "SOL";

export type Density = "compact" | "cozy";

export type ChartGranularity = "24H" | "7D" | "30D" | "90D";

export interface ScannerDefaults {
  minLiquidity: number;
  maxAgeDays: number;
  minHolders: number;
  minScore: number;
  sectors: Sector[];
  includeHighRisk: boolean;
}

export interface AlertPreferences {
  enabled: boolean;
  scoreThreshold: number;
  priceMovePct: number;
  liquidityDropPct: number;
  channel: "in-app" | "email" | "webhook";
}

export interface AiPreferences {
  model: "scout-fast" | "scout-deep" | "scout-research";
  depth: "brief" | "standard" | "deep";
  includeRisks: boolean;
  citeSources: boolean;
  temperature: number;
}

export interface Preferences {
  dataSource: "mock" | "coingecko";
  currency: Currency;
  density: Density;
  showSparklines: boolean;
  compactNumbers: boolean;
  reducedMotion: boolean;
  scanner: ScannerDefaults;
  alerts: AlertPreferences;
  ai: AiPreferences;
}
