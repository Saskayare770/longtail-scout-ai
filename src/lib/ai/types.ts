/**
 * Shared types for AI research runs (server and browser). Runs are created by
 * POST /api/research from live data only; the simulated dataset keeps its own
 * ResearchRun demo type and is never sent to a model.
 */

export type AiTemplate = "risk_review" | "compare" | "move_24h";
export type AiLanguage = "en" | "so";

export const AI_TEMPLATES: Record<AiTemplate, { label: string; minTokens: number; maxTokens: number; hint: string }> = {
  risk_review: { label: "Risk review", minTokens: 1, maxTokens: 1, hint: "Risks and data gaps of one token" },
  compare: { label: "Compare", minTokens: 2, maxTokens: 5, hint: "2–5 tokens side by side" },
  move_24h: { label: "Explain 24h move", minTokens: 1, maxTokens: 1, hint: "What the data says about the last 24 hours" },
};

export const AI_QUESTION_MAX = 200;

export interface AiResearchRequest {
  template: AiTemplate;
  /** Token ids or slugs as used in /token/[slug]. */
  tokenIds: string[];
  /** Optional short question (≤ AI_QUESTION_MAX characters). */
  question?: string;
  language: AiLanguage;
}

export type AiFactUnit = "usd" | "pct" | "count" | "days" | "score" | "text";

/** One verified input the model was given. A null value means unknown. */
export interface AiFact {
  id: string;
  label: string;
  value: number | string | null;
  unit: AiFactUnit;
  /** Where the value came from, without provider names: "Market data", "Pair data" or "Longtail Scout". */
  source: string;
  /** When the value was observed (ISO), if known. */
  asOf: string | null;
}

export interface AiClaim {
  text: string;
  /** Ids of the facts this claim relies on (all present in `facts`). */
  facts: string[];
}

export interface AiResearchRun {
  id: string;
  template: AiTemplate;
  question: string | null;
  language: AiLanguage;
  tokens: Array<{ id: string; symbol: string; name: string }>;
  summary: string;
  thesis: AiClaim[];
  risks: AiClaim[];
  /** Labels of inputs that were unknown (null), so the reader sees the gaps. */
  unknowns: string[];
  /** Every fact sent to the model, for the "data used" disclosure. */
  facts: AiFact[];
  sources: Array<{ label: string; asOf: string | null }>;
  /** Share of the key inputs that were known (0–100), computed by the app, not the model. */
  coverage: number;
  model: string;
  createdAt: string;
  /** Oldest observation time among the inputs. */
  dataAsOf: string | null;
  /** Model statements removed by validation (no valid citation, advice, or too long). */
  droppedClaims: number;
  /** True when this exact request was answered from the 15-minute cache. */
  cached: boolean;
}

export type AiErrorKind = "bad_request" | "not_configured" | "unavailable" | "rate_limited" | "quota" | "busy" | "invalid_output" | "upstream";

export interface AiResearchError {
  error: string;
  kind: AiErrorKind;
  retryAfterSeconds?: number;
}

export interface AiResearchResponse {
  run: AiResearchRun;
  /** Runs this visitor has left in the current hour (best effort, per server process). */
  remainingThisHour: number;
}
