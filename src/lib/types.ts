/**
 * Domain types for Longtail Scout AI.
 * Every screen reads these shapes — the mock provider and any future
 * CoinGecko provider must both satisfy them.
 */

import type { HeatReading } from "@/lib/heat";

export type Chain = "solana";

export type Sector =
  | "Other"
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

/**
 * Market metrics. Every field except safetyFlags may be null: null means the
 * source did not report it. It is never a stand-in for zero.
 */
export interface TokenMetrics {
  /** USD reference price. */
  price: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  /** Circulating market cap in USD. Never filled from FDV. */
  marketCap: number | null;
  /** Fully diluted valuation in USD. */
  fdv: number | null;
  /** Rolling 24h traded volume in USD. */
  volume24h: number | null;
  /** On-chain pool depth in USD. */
  liquidity: number | null;
  holders: number | null;
  /**
   * Token age in days: since the first market price for coins on CoinGecko's
   * index (stored by the token-facts refresh), since the main pool opened for
   * tokens only traded on a DEX. Never a coin's pool age (pools can be much
   * younger than the coin).
   */
  ageDays: number | null;
  /** 0–100 social activity index (simulated dataset only; no live source). */
  socialVelocity: number | null;
  /** Number of confirmed contract / distribution warnings. */
  safetyFlags: number;
  /** 24h volume as a multiple of market cap, when both are known. */
  turnover: number | null;
}

export type DataSourceId = "mock" | "coingecko";

export type ScoreFactorKey = "volume" | "momentum" | "liquidity" | "dataQuality" | "marketCap";

/** Percent weight per factor. A valid set is non-negative and sums to 100. */
export type ScoreWeights = Record<ScoreFactorKey, number>;

/**
 * complete     — every weighted factor had data.
 * partial      — some factors had no data; the total is rescaled over the rest.
 * insufficient — too little data to score honestly; total and grade are null.
 */
export type ScoreStatus = "complete" | "partial" | "insufficient";

export interface ScoreFactor {
  key: ScoreFactorKey;
  label: string;
  /** Configured percentage of the model. */
  weight: number;
  /** Normalised factor value 0–100, or null when its input data is missing. */
  value: number | null;
  /** Points contributed to the total (0 when the factor has no data). */
  contribution: number;
  /** Why this token got this value, quoting the inputs used. (What it measures: FACTOR_META[key].hint.) */
  reason: string;
}

export interface ScoreBreakdown {
  /** 0–100, or null when status is "insufficient". */
  total: number | null;
  grade: ScoreGrade | null;
  status: ScoreStatus;
  /** Percent of model weight backed by available data. */
  coverage: number;
  /** True when the input data was older than the staleness limit at scan time. */
  stale: boolean;
  factors: ScoreFactor[];
  /** Plain-language explanation of the score. */
  headline: string;
  weights: ScoreWeights;
  /** ISO time the score was computed (the scan time). */
  scoredAt: string;
  /** ISO time the input data was observed, or null if unknown. */
  dataAsOf: string | null;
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
  /** Logo URL from an allow-listed CoinGecko image host, or null. */
  image: string | null;
  /** CoinGecko coin id when the token is on CoinGecko's coin index. */
  coingeckoId: string | null;
  /** Rank by market cap on CoinGecko, when listed. */
  marketCapRank: number | null;
  /** Extra detail, only loaded on token pages. */
  profile?: TokenProfile;
  metrics: TokenMetrics;
  /** Normalised price series, oldest → newest, or null when no history was fetched. */
  sparkline: number[] | null;
  /** Real price history by chart window (live detail pages only). Prices are in the marketCap field. */
  chart?: Partial<Record<ChartGranularity, MarketPoint[]>>;
  score: ScoreBreakdown;
  risk: RiskLevel;
  /** Security facts the source could not confirm either way (never treated as safe). */
  riskUnknown: number;
  /** Plain-language risk indicators behind the risk level. */
  riskNotes: string[];
  /** Where the data came from and when it was fetched. */
  source: DataSourceId;
  /** Live data only: set when the market figures came from DexScreener (a mint CoinGecko has not indexed yet). */
  dataProvider?: "dexscreener";
  dataAsOf: string;
  tags: string[];
  description: string;
  /** Mint address: full for live data, an abbreviated placeholder in the simulated dataset. */
  mint: string;
  /** Primary DEX pool label. */
  pool: string;
  verified: boolean;
  listedAt: string;
  /** Live token pages only: facts read from the mint account on the Solana blockchain. */
  onchain?: OnchainMint;
  /** Token page only: the coin's contract on another chain when it has no Solana mint (copy target, never a link). */
  otherContract?: { chain: string; address: string } | null;
}

/**
 * A token's mint account as read from the Solana blockchain (RPC
 * `getAccountInfo`). The chain is the source of truth for authorities and
 * Token-2022 extensions, so these override what an indexer reported.
 */
export interface OnchainMint {
  address: string;
  /** SPL Token or Token-2022 (which can carry extensions such as transfer fees). */
  program: "spl-token" | "spl-token-2022";
  /** Address that can mint more tokens; null when renounced. */
  mintAuthority: string | null;
  /** Address that can freeze holders' token accounts; null when renounced. */
  freezeAuthority: string | null;
  /** Supply in base units, as a decimal string (it can exceed 2^53). */
  supplyRaw: string;
  decimals: number;
  /** Supply in whole tokens, for display. */
  supply: number | null;
  /** Confirmed Token-2022 risks; each counts as a safety flag. */
  warnings: string[];
  /** Token-2022 settings worth knowing that are not problems by themselves. */
  notes: string[];
  /** Slot the account was read at. */
  slot: number | null;
  /** ISO time it was read. */
  fetchedAt: string;
}

/** One of a token's largest token accounts (RPC `getTokenLargestAccounts`). */
export interface TokenAccountShare {
  /** Token account address (not the owner's wallet). */
  address: string;
  /** Balance in whole tokens. */
  amount: number | null;
  /** Percent of the current supply. */
  sharePct: number | null;
}

/**
 * The largest token accounts of a mint. They include liquidity pools,
 * exchanges and burn addresses, so the share is shown for information only
 * and never feeds the risk level.
 */
export interface LargestAccounts {
  accounts: TokenAccountShare[];
  /** Combined share of the ten largest accounts, in percent. */
  top10Pct: number | null;
  slot: number | null;
  fetchedAt: string;
}

/** Live state of the Solana network (RPC `getRecentPerformanceSamples` + `getEpochInfo`). */
export interface SolanaNetworkStatus {
  /** Non-vote transactions per second, averaged over the samples. */
  tps: number | null;
  /** Average slot time over the samples, in milliseconds. */
  slotTimeMs: number | null;
  /** Minutes covered by the performance samples. */
  sampleMinutes: number | null;
  slot: number | null;
  blockHeight: number | null;
  epoch: number | null;
  /** How far the current epoch is, in percent. */
  epochProgressPct: number | null;
  /** Estimated time left in the epoch (remaining slots × average slot time), in milliseconds. */
  epochEndsInMs: number | null;
  /** ISO time it was read. */
  fetchedAt: string;
}

/**
 * A token as list screens receive it from the server: no page-only detail
 * (profile, chart, risk notes, pool, listing date, rank) and no score.
 * `useScoredTokens` rebuilds the score in the browser from the metrics,
 * `scoredAt` and `dataAsOf` with the user's weights; computeScore is
 * deterministic, so server render and hydration agree.
 */
export type ListToken = Omit<Token, ListOnlyOmitted> & { scoredAt: string };
/** Token fields only the token page shows; list payloads leave them out (3,000 tokens add up). */
type ListOnlyOmitted = "profile" | "chart" | "score" | "riskNotes" | "pool" | "listedAt" | "marketCapRank" | "chain" | "onchain" | "otherContract";

/** What the token table, the signal feed and the Overview cards read from a token. */
export type TokenSummary = Pick<
  Token,
  "id" | "slug" | "symbol" | "name" | "sector" | "accent" | "image" | "metrics" | "sparkline" | "score" | "risk" | "source" | "verified" | "dataAsOf"
>;

/** Overview tokens on the wire: only the summary fields; the score is rebuilt in the browser like a ListToken's. */
export type OverviewToken = Omit<TokenSummary, "score"> & { scoredAt: string };

/** What any score-less wire token needs to be scored. */
export type ScoreSource = Pick<Token, "metrics" | "dataAsOf"> & { scoredAt: string };

/** A wire token after scoring: its fields plus the score for the active weights (`scoredAt` moves into it). */
export type Scored<T extends ScoreSource> = Omit<T, "scoredAt"> & { score: ScoreBreakdown };

/** The few fields the shell needs (command palette, watchlist count) — keeps every page light. */
export type PaletteToken = Pick<Token, "id" | "slug" | "symbol" | "name" | "sector" | "accent" | "mint"> & {
  change24h: number | null;
};

/** Why a token appears in the "New on Solana" feed. */
export type ListingSource = "new_pool" | "profile" | "boosted" | "takeover";

/**
 * A newly launched Solana token (CoinGecko new pools + DexScreener). Every
 * number may be null. Security checks are not run in the feed.
 */
export interface NewListing {
  /** Solana mint address; also the token page slug. */
  address: string;
  symbol: string;
  name: string;
  image: string | null;
  /** DEX of the main pair, e.g. "pumpfun", "pumpswap", "raydium". */
  dex: string | null;
  /** DexScreener page for the token (https). */
  pairUrl: string | null;
  /** When the main pool/pair was created (ISO). */
  createdAt: string | null;
  price: number | null;
  change5m: number | null;
  change1h: number | null;
  change24h: number | null;
  liquidity: number | null;
  marketCap: number | null;
  fdv: number | null;
  volume1h: number | null;
  volume24h: number | null;
  buys1h: number | null;
  sells1h: number | null;
  sources: ListingSource[];
  /** Total DexScreener boosts (a paid promotion), when boosted. */
  boostAmount: number | null;
  links: TokenLink[];
  description: string | null;
  dataAsOf: string;
  score: ScoreBreakdown;
}

export interface TokenLink {
  label: string;
  /** Always an https URL. */
  url: string;
}

/** About-section detail for a token page. Every field may be missing. */
export interface TokenProfile {
  /** Plain text (HTML stripped). */
  description: string | null;
  /** Where the links came from; CoinGecko when absent. */
  linksSource?: "coingecko" | "dexscreener";
  links: TokenLink[];
  categories: string[];
  ath: number | null;
  athDate: string | null;
  athChangePct: number | null;
  atl: number | null;
  atlDate: string | null;
  circulatingSupply: number | null;
  totalSupply: number | null;
  maxSupply: number | null;
  change30d: number | null;
  change1y: number | null;
  genesisDate: string | null;
}

/** One sector's 24h picture. Null fields were not reported by any of its tokens (never shown as 0). */
export interface SectorRotation {
  sector: Sector;
  /** Average 24h change of the tokens that reported one. */
  change24h: number | null;
  /** Percent of the known market cap / 24h volume across all sectors. */
  marketShare: number | null;
  volumeShare: number | null;
  /** Percent of the tokens that reported a 24h change that were up. */
  breadth: number | null;
  tokens: number;
}

export interface MarketPoint {
  date: string;
  marketCap: number;
  /** Traded volume in USD, or null when the source did not report it for this point. */
  volume: number | null;
}

/** Market overview. Null fields were not available from the active source. */
export interface MarketSnapshot {
  source: DataSourceId;
  totalMarketCap: number | null;
  volume24h: number | null;
  change24h: number | null;
  change7d: number | null;
  solPrice: number | null;
  solChange24h: number | null;
  solDominance: number | null;
  longtailHeat: number | null;
  /** How the live heat was computed (price breadth, see src/lib/heat.ts); absent on the simulated dataset. */
  heat?: HeatReading | null;
  tokensTracked: number;
  /** Mean Longtail Score of the scored tokens, or null if none could be scored. */
  avgScore: number | null;
  newPools24h: number | null;
  /** Daily points, oldest → newest (empty when no history is available). */
  capSeries: MarketPoint[];
  /** What capSeries measures, e.g. "Simulated long-tail market cap" or "SOL price". */
  capSeriesLabel: string;
  /** Pre-sampled chart windows from the live source; the simulated dataset builds its own. */
  capWindows?: Partial<Record<ChartGranularity, MarketPoint[]>>;
  rotation: SectorRotation[];
  /** ISO timestamp the snapshot was produced. */
  asOf: string;
}

export type SignalKind = "breakout" | "accumulation" | "liquidity" | "warning" | "young_pool";

export interface Signal {
  id: string;
  tokenId: string;
  kind: SignalKind;
  title: string;
  detail: string;
  strength: number;
  /** Minutes before the snapshot timestamp. */
  agoMinutes: number;
  /** Live signals: when the underlying data was fetched (ISO). Shown instead of a relative time. */
  asOf?: string;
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
  /** Price thresholds, always stored in USD; the watchlist shows them in the display currency. */
  alertAbove: number | null;
  alertBelow: number | null;
  note: string;
  /** Saved when starred, so the item stays recognisable if the token leaves the current list. */
  symbol?: string;
  name?: string;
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
  /**
   * When true, a token whose value is missing for an active threshold
   * (liquidity, age, holders) is excluded. When false it is kept and counted
   * as "unverified" in the scanner.
   */
  requireVerified: boolean;
}

export interface AlertPreferences {
  enabled: boolean;
  scoreThreshold: number;
  priceMovePct: number;
  liquidityDropPct: number;
  channel: "in-app" | "email" | "webhook";
  /** Whale trade alerts (validated by whaleAlertPrefsFrom in src/lib/alerts/whale-prefs.ts). */
  whales: WhaleAlertPreferences;
}

/**
 * Whale trade alerts: single trades of at least `minUsd` in the tokens the
 * whale tracker follows, for the account's own tokens (`tokens`, and the
 * watchlist when `watchlist` is on), every whale trade of a followed wallet,
 * and (`accumulation`) several wallets buying one token within an hour.
 */
export interface WhaleAlertPreferences {
  enabled: boolean;
  /** One of WHALE_ALERT_MINS. */
  minUsd: number;
  watchlist: boolean;
  accumulation: boolean;
  /** Followed wallet addresses (base58), at most MAX_FOLLOWED_WALLETS. */
  wallets: string[];
  /** Token mints the account asked whale alerts for on their token pages, at most MAX_WHALE_ALERT_TOKENS. */
  tokens: string[];
}

/**
 * AI research preferences. The model and its settings are fixed on the server
 * (see src/lib/ai), so the only choice here is the default answer language;
 * each run can still pick its own. Saved payloads from older versions may
 * carry extra keys (model, temperature…); nothing reads them.
 */
export interface AiPreferences {
  /** Default answer language for AI research runs: English or Somali. */
  language: "en" | "so";
}

/** Colour theme: navy/indigo dark (default) or lavender light. */
export type Theme = "dark" | "light";

export interface Preferences {
  theme: Theme;
  dataSource: "mock" | "coingecko";
  currency: Currency;
  density: Density;
  showSparklines: boolean;
  compactNumbers: boolean;
  reducedMotion: boolean;
  scanner: ScannerDefaults;
  alerts: AlertPreferences;
  ai: AiPreferences;
  /** Longtail Score weights. Always a valid set (sums to 100). */
  scoreWeights: ScoreWeights;
}
