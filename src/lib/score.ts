import { formatCompact, formatPct } from "@/lib/format";
import type {
  NewListing,
  RiskLevel,
  ScoreBreakdown,
  Scored,
  ScoreSource,
  ScoreFactor,
  ScoreFactorKey,
  ScoreGrade,
  ScoreStatus,
  ScoreWeights,
  Sector,
  Token,
} from "@/lib/types";
import { clamp } from "@/lib/utils";

/**
 * Longtail Score — a research indicator, not a probability of profit or an
 * investment recommendation. Pure and deterministic: the same inputs, weights
 * and scan time always give the same breakdown.
 *
 * Missing data is never treated as a verified zero. A factor whose inputs are
 * missing is marked `value: null` and left out; the total is rescaled over the
 * factors that do have data, and `coverage` says how much of the model that is.
 * Below MIN_COVERAGE the token is not scored at all.
 */

export const FACTOR_ORDER: readonly ScoreFactorKey[] = ["volume", "momentum", "liquidity", "dataQuality", "marketCap"];

export const DEFAULT_WEIGHTS: Readonly<ScoreWeights> = Object.freeze({
  volume: 30,
  momentum: 20,
  liquidity: 20,
  dataQuality: 15,
  marketCap: 15,
});

/** Minimum share of model weight (percent) that must have data to produce a score. */
export const MIN_COVERAGE = 60;

/** Input data older than this at scan time is flagged as stale. */
export const STALE_AFTER_MINUTES = 60;

/** Long-tail market-cap band that scores full marks. */
export const MARKET_CAP_BAND = { low: 5_000_000, high: 150_000_000 } as const;

export const FACTOR_META: Record<ScoreFactorKey, { label: string; hint: string }> = {
  volume: {
    label: "Volume activity",
    hint: "24h traded volume ($10k → $10M on a log scale) blended with turnover (1% → 50% of market cap).",
  },
  momentum: {
    label: "Momentum",
    hint: "Price change over 1h, 24h and 7d (weighted 20/50/30). 50 is flat; gains score above, losses below.",
  },
  liquidity: {
    label: "Liquidity quality",
    hint: "Pool depth ($10k → $2M on a log scale) blended with liquidity as a share of market cap (0.5% → 10%).",
  },
  dataQuality: {
    label: "Data quality",
    hint: "Share of the seven core market inputs present, scaled down as the data ages (full marks within 5 minutes).",
  },
  marketCap: {
    label: "Market-cap suitability",
    hint: "Full marks inside the $5M–$150M long-tail band; tapers to zero at $200k and at $10B.",
  },
};

/**
 * Raw inputs. Every field is optional: null, undefined, NaN, Infinity and
 * impossible values (negative volume, a non-positive market cap) count as
 * missing — never as zero.
 */
export interface ScoreInput {
  price?: number | null;
  change1h?: number | null;
  change24h?: number | null;
  change7d?: number | null;
  marketCap?: number | null;
  volume24h?: number | null;
  liquidity?: number | null;
}

export interface ScoreOptions {
  /** Defaults to DEFAULT_WEIGHTS. Must pass validateWeights. */
  weights?: ScoreWeights;
  /** Scan time. Required so results are deterministic. */
  now: Date | string | number;
  /** When the input data was observed. Unknown freshness lowers data quality. */
  asOf?: Date | string | number | null;
  /**
   * False skips the written explanations (each factor's `reason` and the `headline` stay empty); the numbers
   * are the same. For the server's ~3,000-token list builds, whose scores reach no reader with their text:
   * browsers rescore list tokens with the user's weights, and token pages score their own token.
   */
  explain?: boolean;
}

// ---------------------------------------------------------------- weights

export interface WeightValidation {
  valid: boolean;
  /** Sum of the finite weights provided. */
  total: number;
  errors: string[];
}

export function validateWeights(candidate: unknown): WeightValidation {
  const errors: string[] = [];
  if (typeof candidate !== "object" || candidate === null) {
    return { valid: false, total: 0, errors: ["Weights must be an object."] };
  }
  const record = candidate as Record<string, unknown>;
  let total = 0;
  for (const key of FACTOR_ORDER) {
    const value = record[key];
    const label = FACTOR_META[key].label;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      errors.push(`${label} must be a number.`);
      continue;
    }
    if (value < 0 || value > 100) errors.push(`${label} must be between 0 and 100.`);
    total += value;
  }
  const unknown = Object.keys(record).filter((key) => !FACTOR_ORDER.includes(key as ScoreFactorKey));
  if (unknown.length > 0) errors.push(`Unknown factor(s): ${unknown.join(", ")}.`);
  if (errors.length === 0 && Math.abs(total - 100) > 1e-9) {
    errors.push(`Weights must add up to 100% (currently ${Number(total.toFixed(2))}%).`);
  }
  return { valid: errors.length === 0, total, errors };
}

/** Returns the candidate if it is a valid weight set, otherwise the defaults. */
export function resolveWeights(candidate: unknown): ScoreWeights {
  if (!validateWeights(candidate).valid) return { ...DEFAULT_WEIGHTS };
  const record = candidate as ScoreWeights;
  return Object.fromEntries(FACTOR_ORDER.map((key) => [key, record[key]])) as ScoreWeights;
}

export function isDefaultWeights(weights: ScoreWeights): boolean {
  return FACTOR_ORDER.every((key) => weights[key] === DEFAULT_WEIGHTS[key]);
}

// ---------------------------------------------------------------- helpers

function present(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nonNegative(value: number | null | undefined): number | null {
  return present(value) && value >= 0 ? value : null;
}

function positive(value: number | null | undefined): number | null {
  return present(value) && value > 0 ? value : null;
}

function toMs(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** 0 at `low`, 100 at `high`, log10 in between, clamped. Zero maps to 0. */
function logScale(value: number, low: number, high: number): number {
  if (value <= 0) return 0;
  const t = (Math.log10(value) - Math.log10(low)) / (Math.log10(high) - Math.log10(low));
  return clamp(t, 0, 1) * 100;
}

function usd(value: number): string {
  return `$${formatCompact(value)}`;
}

function share(ratio: number): string {
  return formatPct(ratio * 100, { signed: false, decimals: ratio < 0.1 ? 1 : 0 });
}

interface FactorResult {
  value: number | null;
  /** Written only when asked for (see ScoreOptions.explain): formatting is most of a score's cost. */
  reason: () => string;
}

// ---------------------------------------------------------------- factors

function volumeFactor(volume: number | null, marketCap: number | null): FactorResult {
  if (volume === null) return { value: null, reason: () => "24h volume unavailable." };
  const depth = logScale(volume, 10_000, 10_000_000);
  if (marketCap === null) {
    return { value: depth, reason: () => `${usd(volume)} traded in 24h · market cap unavailable, so turnover is not scored.` };
  }
  const turnover = volume / marketCap;
  return {
    value: depth * 0.5 + logScale(turnover, 0.01, 0.5) * 0.5,
    reason: () => `${usd(volume)} traded in 24h · ${share(turnover)} of market cap.`,
  };
}

const MOMENTUM_WINDOWS = [
  { key: "change1h", label: "1h", scale: 5, weight: 0.2 },
  { key: "change24h", label: "24h", scale: 15, weight: 0.5 },
  { key: "change7d", label: "7d", scale: 40, weight: 0.3 },
] as const;

function momentumFactor(input: ScoreInput): FactorResult {
  let weighted = 0;
  let weightSum = 0;
  for (const window of MOMENTUM_WINDOWS) {
    const change = input[window.key];
    if (!present(change)) continue;
    weighted += (50 + 50 * Math.tanh(change / window.scale)) * window.weight;
    weightSum += window.weight;
  }
  if (weightSum === 0) return { value: null, reason: () => "No price-change data available." };
  const reason = () => {
    const parts = MOMENTUM_WINDOWS.map((window) => {
      const change = input[window.key];
      return present(change) ? `${formatPct(change, { decimals: 1 })} ${window.label}` : `${window.label} n/a`;
    });
    return `${parts.join(" · ")}.`;
  };
  return { value: weighted / weightSum, reason };
}

function liquidityFactor(liquidity: number | null, marketCap: number | null): FactorResult {
  if (liquidity === null) return { value: null, reason: () => "Pool liquidity unavailable." };
  const depth = logScale(liquidity, 10_000, 2_000_000);
  if (marketCap === null) {
    return { value: depth, reason: () => `${usd(liquidity)} pool depth · market cap unavailable, so depth ratio is not scored.` };
  }
  const ratio = liquidity / marketCap;
  return {
    value: depth * 0.6 + logScale(ratio, 0.005, 0.1) * 0.4,
    reason: () => `${usd(liquidity)} pool depth · ${share(ratio)} of market cap.`,
  };
}

const CORE_FIELDS = ["price", "change1h", "change24h", "change7d", "marketCap", "volume24h", "liquidity"] as const;

function freshnessFor(ageMinutes: number): number {
  if (ageMinutes <= 5) return 1;
  if (ageMinutes <= 15) return 0.85;
  if (ageMinutes <= 60) return 0.6;
  if (ageMinutes <= 360) return 0.3;
  return 0;
}

function dataQualityFactor(input: ScoreInput, nowMs: number, asOfMs: number | null): FactorResult & { stale: boolean } {
  const available = CORE_FIELDS.filter((field) => present(input[field])).length;
  const completeness = available / CORE_FIELDS.length;
  if (asOfMs === null) {
    return {
      value: completeness * 0.5 * 100,
      reason: () => `${available} of ${CORE_FIELDS.length} core inputs present · update time unknown.`,
      stale: false,
    };
  }
  const ageMinutes = Math.max(0, (nowMs - asOfMs) / 60_000);
  const stale = ageMinutes > STALE_AFTER_MINUTES;
  const reason = () => {
    const age = ageMinutes < 1 ? "under a minute" : ageMinutes < 120 ? `${Math.round(ageMinutes)} min` : `${(ageMinutes / 60).toFixed(1)} h`;
    return `${available} of ${CORE_FIELDS.length} core inputs present · data ${age} old at scan time${stale ? " (stale)" : ""}.`;
  };
  return { value: completeness * freshnessFor(ageMinutes) * 100, reason, stale };
}

function marketCapBand(): string {
  return `$${formatCompact(MARKET_CAP_BAND.low, 0)}–$${formatCompact(MARKET_CAP_BAND.high, 0)}`;
}

function marketCapFactor(marketCap: number | null): FactorResult {
  if (marketCap === null) return { value: null, reason: () => "Market cap unavailable." };
  const lm = Math.log10(marketCap);
  const floor = Math.log10(200_000);
  const low = Math.log10(MARKET_CAP_BAND.low);
  const high = Math.log10(MARKET_CAP_BAND.high);
  const ceiling = Math.log10(10_000_000_000);
  if (lm < low) {
    return {
      value: clamp((lm - floor) / (low - floor), 0, 1) * 100,
      reason: () => `${usd(marketCap)} — below the ${marketCapBand()} long-tail band; micro caps are harder to enter and exit.`,
    };
  }
  if (lm > high) {
    return {
      value: clamp((ceiling - lm) / (ceiling - high), 0, 1) * 100,
      reason: () => `${usd(marketCap)} — above the ${marketCapBand()} long-tail band; less room for long-tail upside.`,
    };
  }
  return { value: 100, reason: () => `${usd(marketCap)} — inside the ${marketCapBand()} long-tail band.` };
}

// ---------------------------------------------------------------- grading

export function gradeFor(total: number): ScoreGrade {
  if (total >= 80) return "A";
  if (total >= 65) return "B";
  if (total >= 45) return "C";
  return "D";
}

/**
 * Risk is reported separately from the score: it comes only from risk
 * indicators, never from the total. Confirmed flags raise it; checks the source
 * could not confirm keep it at "medium" at best — unknown is never "low".
 */
export function riskFor(safetyFlags: number, unconfirmed = 0): RiskLevel {
  if (safetyFlags >= 3) return "high";
  if (safetyFlags >= 1 || unconfirmed >= 1) return "medium";
  return "low";
}

export function riskLabel(risk: RiskLevel): string {
  return risk === "low" ? "Low risk" : risk === "medium" ? "Medium risk" : "High risk";
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function headlineFor(
  status: ScoreStatus,
  factors: ScoreFactor[],
  coverage: number,
  stale: boolean,
): string {
  const missing = factors.filter((factor) => factor.weight > 0 && factor.value === null).map((factor) => lowerFirst(factor.label));
  if (status === "insufficient") {
    return `Not enough data to score: ${missing.join(", ")} unavailable (${coverage}% of the model has data; ${MIN_COVERAGE}% needed).`;
  }
  const scored = factors.filter((factor) => factor.weight > 0 && factor.value !== null) as Array<ScoreFactor & { value: number }>;
  const ranked = [...scored].sort((a, b) => b.value - a.value);
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];
  const parts = [
    best === worst
      ? `Scored on ${lowerFirst(best.label)} alone (${best.value}).`
      : `Led by ${lowerFirst(best.label)} (${best.value}); ${lowerFirst(worst.label)} is weakest (${worst.value}).`,
  ];
  if (status === "partial") parts.push(`Scored on ${coverage}% of the model — ${missing.join(", ")} unavailable.`);
  if (stale) parts.push("Input data was stale at scan time.");
  return parts.join(" ");
}

// ---------------------------------------------------------------- score

export function computeScore(input: ScoreInput, options: ScoreOptions): ScoreBreakdown {
  const weights = options.weights ?? DEFAULT_WEIGHTS;
  const validation = validateWeights(weights);
  if (!validation.valid) throw new RangeError(`Invalid score weights: ${validation.errors.join(" ")}`);

  const nowMs = toMs(options.now);
  if (nowMs === null) throw new RangeError("computeScore needs a valid `now` (scan time).");
  const asOfMs = toMs(options.asOf);

  const marketCap = positive(input.marketCap);
  const volume = nonNegative(input.volume24h);
  const liquidity = nonNegative(input.liquidity);
  const quality = dataQualityFactor(input, nowMs, asOfMs);

  const results: Record<ScoreFactorKey, FactorResult> = {
    volume: volumeFactor(volume, marketCap),
    momentum: momentumFactor(input),
    liquidity: liquidityFactor(liquidity, marketCap),
    dataQuality: quality,
    marketCap: marketCapFactor(marketCap),
  };

  const activeWeight = FACTOR_ORDER.reduce((sum, key) => sum + weights[key], 0);
  const availableWeight = FACTOR_ORDER.reduce(
    (sum, key) => sum + (results[key].value === null ? 0 : weights[key]),
    0,
  );
  const coverage = Math.round((availableWeight / activeWeight) * 100);
  const status: ScoreStatus = coverage < MIN_COVERAGE ? "insufficient" : coverage === 100 ? "complete" : "partial";

  const explain = options.explain !== false;
  const factors: ScoreFactor[] = FACTOR_ORDER.map((key) => {
    const raw = results[key].value;
    const value = raw === null ? null : Math.round(clamp(raw, 0, 100));
    const weight = weights[key];
    return {
      key,
      label: FACTOR_META[key].label,
      reason: explain ? results[key].reason() : "",
      weight,
      value,
      // Contributions are rescaled over the weight that has data, so they
      // always add up to the total. Rounded to the one decimal the UI shows.
      contribution:
        value === null || status === "insufficient" ? 0 : Math.round((value * weight * 10) / availableWeight) / 10,
    };
  });

  const total =
    status === "insufficient" ? null : Math.round(factors.reduce((sum, factor) => sum + factor.contribution, 0));

  return {
    total,
    grade: total === null ? null : gradeFor(total),
    status,
    coverage,
    stale: quality.stale,
    factors,
    headline: explain ? headlineFor(status, factors, coverage, quality.stale) : "",
    weights: { ...weights },
    scoredAt: new Date(nowMs).toISOString(),
    dataAsOf: asOfMs === null ? null : new Date(asOfMs).toISOString(),
  };
}

/** Re-scores a token with different weights, keeping its scan and data times. */
export function rescoreToken(token: Token, weights: ScoreWeights): Token {
  return {
    ...token,
    score: computeScore(token.metrics, { weights, now: token.score.scoredAt, asOf: token.score.dataAsOf }),
  };
}

/**
 * Scores a list token that arrived without its score (see `ListToken`), from
 * the same metrics and times the server used — identical to the server's score
 * for the same weights.
 */
export function scoreListToken<T extends ScoreSource>(token: T, weights: ScoreWeights): Scored<T> {
  const { scoredAt, ...rest } = token;
  return { ...rest, score: computeScore(token.metrics, { weights, now: scoredAt, asOf: token.dataAsOf }) };
}

/** Score inputs of a new listing. Listings are too young for a 7-day change, so it stays unknown. */
export function listingScoreInput(
  listing: Pick<NewListing, "price" | "change1h" | "change24h" | "marketCap" | "volume24h" | "liquidity">,
): ScoreInput {
  const { price, change1h, change24h, marketCap, volume24h, liquidity } = listing;
  return { price, change1h, change24h, change7d: null, marketCap, volume24h, liquidity };
}

/** Re-scores a new listing with custom weights, from the same inputs and timestamps as the server. */
export function rescoreListing(listing: NewListing, weights: ScoreWeights): NewListing {
  return {
    ...listing,
    score: computeScore(listingScoreInput(listing), { weights, now: listing.score.scoredAt, asOf: listing.score.dataAsOf }),
  };
}

/** Sort key that puts unscored tokens last in a descending sort. */
export function scoreSortValue(score: ScoreBreakdown): number {
  return score.total ?? -1;
}

/** Mean of the scored totals, ignoring unscored tokens. Null if none are scored. */
export function averageScore(tokens: ReadonlyArray<Pick<Token, "score">>): number | null {
  const totals = tokens.map((token) => token.score.total).filter((total): total is number => total !== null);
  return totals.length === 0 ? null : totals.reduce((sum, total) => sum + total, 0) / totals.length;
}

/** Sector colours as CSS variables (globals.css), so each theme gets readable shades. */
export const SECTOR_ACCENT: Record<Sector, string> = {
  Other: "var(--sector-other)",
  DeFi: "var(--sector-defi)",
  Meme: "var(--sector-meme)",
  AI: "var(--sector-ai)",
  Infra: "var(--sector-infra)",
  RWA: "var(--sector-rwa)",
  Gaming: "var(--sector-gaming)",
  LST: "var(--sector-lst)",
  DePIN: "var(--sector-depin)",
  Oracle: "var(--sector-oracle)",
  Payments: "var(--sector-payments)",
  NFT: "var(--sector-nft)",
};
