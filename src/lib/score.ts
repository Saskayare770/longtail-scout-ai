import type {
  RiskLevel,
  ScoreBreakdown,
  ScoreFactor,
  ScoreFactorKey,
  ScoreGrade,
  Sector,
  TokenMetrics,
} from "@/lib/types";
import { clamp } from "@/lib/utils";

export const FACTOR_WEIGHTS: Record<ScoreFactorKey, number> = {
  liquidity: 25,
  holders: 20,
  momentum: 20,
  maturity: 15,
  social: 12,
  safety: 8,
};

const FACTOR_META: Record<ScoreFactorKey, { label: string; hint: string }> = {
  liquidity: {
    label: "Liquidity depth & lock",
    hint: "Pool depth scaled against a $1.5M benchmark, penalised for thin books.",
  },
  holders: {
    label: "Holder distribution",
    hint: "Holder count on a log curve — 10k holders approaches full marks.",
  },
  momentum: {
    label: "Volume momentum",
    hint: "Blend of 24h turnover and price impulse, capped to avoid blow-off tops.",
  },
  maturity: {
    label: "Token age & maturity",
    hint: "Survival time since pool launch; 400+ days saturates the factor.",
  },
  social: {
    label: "Social velocity",
    hint: "Composite of mention growth and sentiment from the mock social feed.",
  },
  safety: {
    label: "Contract & safety flags",
    hint: "Open warnings (freeze authority, concentrated supply) subtract heavily.",
  },
};

/** Smooth 0–100 curve from liquidity in USD. */
function liquidityFactor(liquidity: number): number {
  const ratio = Math.log10(Math.max(liquidity, 1)) - 2; // $100 → 0
  return clamp((ratio / (Math.log10(1_500_000) - 2)) * 100, 0, 100);
}

function holdersFactor(holders: number): number {
  const ratio = Math.log10(Math.max(holders, 1)) - 2; // 100 → 0
  return clamp((ratio / (Math.log10(10_000) - 2)) * 100, 0, 100);
}

function momentumFactor(metrics: TokenMetrics): number {
  const turnoverScore = clamp(Math.log10(Math.max(metrics.turnover, 0.0001)) * 22 + 55, 0, 100);
  const impulse = clamp(50 + Math.log10(Math.max(Math.abs(metrics.change24h), 0.5) + 1) * 34, 0, 100);
  const direction = metrics.change24h >= 0 ? 1 : 0.72;
  return clamp((turnoverScore * 0.45 + impulse * 0.55) * direction, 0, 100);
}

function maturityFactor(ageDays: number): number {
  return clamp(Math.log10(Math.max(ageDays, 1)) / Math.log10(400), 0, 1) * 100;
}

function safetyFactor(flags: number): number {
  return clamp(100 - flags * 22, 0, 100);
}

export function gradeFor(total: number): ScoreGrade {
  if (total >= 80) return "A";
  if (total >= 65) return "B";
  if (total >= 45) return "C";
  return "D";
}

export function riskForScore(total: number, flags: number): RiskLevel {
  if (flags >= 3 || total < 40) return "high";
  if (flags >= 1 || total < 60) return "medium";
  return "low";
}

export function riskLabel(risk: RiskLevel): string {
  return risk === "low" ? "Low risk" : risk === "medium" ? "Medium risk" : "High risk";
}

/**
 * Longtail Score — pure, deterministic, auditable.
 * Weights are fixed and surfaced in the UI so users can inspect the model.
 */
export function computeScore(metrics: TokenMetrics): ScoreBreakdown {
  const values: Record<ScoreFactorKey, number> = {
    liquidity: liquidityFactor(metrics.liquidity),
    holders: holdersFactor(metrics.holders),
    momentum: momentumFactor(metrics),
    maturity: maturityFactor(metrics.ageDays),
    social: clamp(metrics.socialVelocity, 0, 100),
    safety: safetyFactor(metrics.safetyFlags),
  };

  const factors: ScoreFactor[] = (Object.keys(FACTOR_WEIGHTS) as ScoreFactorKey[]).map((key) => {
    const weight = FACTOR_WEIGHTS[key];
    const value = Math.round(values[key]);
    return {
      key,
      label: FACTOR_META[key].label,
      hint: FACTOR_META[key].hint,
      weight,
      value,
      // Round the same displayed value the UI shows, so 95 × 25% reads 23.8
      // and never drifts to 23.7 through floating-point noise.
      contribution: Math.round((value * weight) / 10) / 10,
    };
  });

  const total = Math.round(factors.reduce((acc, factor) => acc + factor.contribution, 0));
  const dominant = [...factors].sort((a, b) => b.contribution - a.contribution)[0];

  const headline =
    metrics.safetyFlags >= 2
      ? `Contract warnings are dragging the score down ${metrics.safetyFlags * FACTOR_WEIGHTS.safety} points.`
      : total >= 80
        ? `Broad strength — led by ${dominant.label.toLowerCase()}.`
        : dominant.value > 55
          ? `Carried by ${dominant.label.toLowerCase()}; other factors lag.`
          : `Thin across the board — ${dominant.label.toLowerCase()} is the only support.`;

  return { total, grade: gradeFor(total), factors, headline };
}

export const SECTOR_ACCENT: Record<Sector, string> = {
  DeFi: "#b6f24a",
  Meme: "#ffb545",
  AI: "#a78bfa",
  Infra: "#4cc9f0",
  RWA: "#34d399",
  Gaming: "#ff8fb1",
  LST: "#ff5c7a",
  DePIN: "#7dd3fc",
  Oracle: "#facc15",
  Payments: "#5eead4",
  NFT: "#c084fc",
};
