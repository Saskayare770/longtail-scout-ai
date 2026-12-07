import {
  AI_TEMPLATES,
  type AiClaim,
  type AiErrorKind,
  type AiFact,
  type AiFactUnit,
  type AiLanguage,
  type AiResearchError,
  type AiResearchRun,
  type AiTemplate,
} from "@/lib/ai/types";

/**
 * Strict shape checks for AI research data that crosses a trust boundary in
 * the browser: the /api/research response and the run history read back from
 * localStorage (which any script or extension on the device can edit).
 *
 * A run with any malformed part is rejected as a whole, never repaired: a
 * half-valid run could show a claim without its cited facts. Returned objects
 * are rebuilt field by field, so unknown keys never reach the UI.
 */

/** Most runs kept in this browser. */
export const HISTORY_LIMIT = 10;

const UNITS: ReadonlySet<string> = new Set<AiFactUnit>(["usd", "pct", "count", "days", "score", "text"]);
const ERROR_KINDS: ReadonlySet<string> = new Set<AiErrorKind>([
  "bad_request",
  "not_configured",
  "unavailable",
  "rate_limited",
  "quota",
  "busy",
  "invalid_output",
  "upstream",
]);
/** formatScanTime slices ISO strings, so only ISO timestamps are accepted. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isFilledText(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isIsoTime(value: unknown): value is string {
  return typeof value === "string" && ISO_TIME.test(value);
}

/** `undefined` means invalid; `null` is a valid "unknown time". */
function nullableIso(value: unknown): string | null | undefined {
  if (value === null) return null;
  return isIsoTime(value) ? value : undefined;
}

export function isAiTemplate(value: unknown): value is AiTemplate {
  return typeof value === "string" && Object.hasOwn(AI_TEMPLATES, value);
}

export function isAiLanguage(value: unknown): value is AiLanguage {
  return value === "en" || value === "so";
}

/** Reads a stored language preference; anything unexpected falls back to English. */
export function resolveLanguage(value: unknown): AiLanguage {
  return isAiLanguage(value) ? value : "en";
}

/** Maps every item or rejects the whole list when one item is invalid. */
function allOf<T>(value: unknown, parse: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const out: T[] = [];
  for (const item of value) {
    const parsed = parse(item);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
}

function parseFact(value: unknown): AiFact | null {
  if (!isRecord(value)) return null;
  const { id, label, unit, source } = value;
  if (!isFilledText(id) || !isText(label) || !isText(unit) || !UNITS.has(unit) || !isText(source)) return null;
  const factValue = value.value;
  const validValue =
    factValue === null || typeof factValue === "string" || (typeof factValue === "number" && Number.isFinite(factValue));
  if (!validValue) return null;
  const asOf = nullableIso(value.asOf);
  if (asOf === undefined) return null;
  return { id, label, value: factValue as AiFact["value"], unit: unit as AiFactUnit, source, asOf };
}

function parseClaim(value: unknown): AiClaim | null {
  if (!isRecord(value) || !isFilledText(value.text)) return null;
  const facts = allOf(value.facts, (item) => (isFilledText(item) ? item : null));
  if (!facts) return null;
  return { text: value.text, facts };
}

function parseRunToken(value: unknown): AiResearchRun["tokens"][number] | null {
  if (!isRecord(value)) return null;
  const { id, symbol, name } = value;
  if (!isFilledText(id) || !isText(symbol) || !isText(name)) return null;
  return { id, symbol, name };
}

function parseSource(value: unknown): AiResearchRun["sources"][number] | null {
  if (!isRecord(value) || !isText(value.label)) return null;
  const asOf = nullableIso(value.asOf);
  if (asOf === undefined) return null;
  return { label: value.label, asOf };
}

/** A complete, well-formed run, or null. */
export function parseRun(value: unknown): AiResearchRun | null {
  if (!isRecord(value)) return null;
  const { id, template, language, summary, model, createdAt, coverage, droppedClaims, cached } = value;
  if (!isFilledText(id) || !isAiTemplate(template) || !isAiLanguage(language)) return null;
  if (!isFilledText(summary) || !isFilledText(model) || !isIsoTime(createdAt)) return null;
  if (typeof coverage !== "number" || !Number.isFinite(coverage) || coverage < 0 || coverage > 100) return null;
  if (typeof droppedClaims !== "number" || !Number.isInteger(droppedClaims) || droppedClaims < 0) return null;
  if (typeof cached !== "boolean") return null;

  const question = value.question === null ? null : isText(value.question) ? value.question : undefined;
  if (question === undefined) return null;
  const dataAsOf = nullableIso(value.dataAsOf);
  if (dataAsOf === undefined) return null;

  const tokens = allOf(value.tokens, parseRunToken);
  const thesis = allOf(value.thesis, parseClaim);
  const risks = allOf(value.risks, parseClaim);
  const unknowns = allOf(value.unknowns, (item) => (isText(item) ? item : null));
  const facts = allOf(value.facts, parseFact);
  const sources = allOf(value.sources, parseSource);
  if (!tokens || tokens.length === 0 || !thesis || !risks || !unknowns || !facts || !sources) return null;

  return {
    id,
    template,
    question,
    language,
    tokens,
    summary,
    thesis,
    risks,
    unknowns,
    facts,
    sources,
    coverage,
    model,
    createdAt,
    dataAsOf,
    droppedClaims,
    cached,
  };
}

/**
 * Reads the stored history: malformed entries are dropped, duplicates (same
 * run id) keep their newest copy, and at most HISTORY_LIMIT runs survive.
 */
export function parseHistory(raw: string | null): AiResearchRun[] {
  if (!raw) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const runs: AiResearchRun[] = [];
  for (const item of value) {
    const run = parseRun(item);
    if (!run || seen.has(run.id)) continue;
    seen.add(run.id);
    runs.push(run);
    if (runs.length >= HISTORY_LIMIT) break;
  }
  return runs;
}

/** Newest first, one copy per run id, capped at HISTORY_LIMIT. */
export function withRun(history: readonly AiResearchRun[], run: AiResearchRun): AiResearchRun[] {
  return [run, ...history.filter((item) => item.id !== run.id)].slice(0, HISTORY_LIMIT);
}

/** The success body of POST /api/research. A missing or odd run counter is reported as null. */
export function parseResponse(value: unknown): { run: AiResearchRun; remainingThisHour: number | null } | null {
  if (!isRecord(value)) return null;
  const run = parseRun(value.run);
  if (!run) return null;
  const remaining = value.remainingThisHour;
  const remainingThisHour =
    typeof remaining === "number" && Number.isInteger(remaining) && remaining >= 0 ? remaining : null;
  return { run, remainingThisHour };
}

/** The error body of POST /api/research, or null when it is not one. */
export function parseError(value: unknown): AiResearchError | null {
  if (!isRecord(value) || !isFilledText(value.error) || !isText(value.kind) || !ERROR_KINDS.has(value.kind)) return null;
  const retry = value.retryAfterSeconds;
  const retryAfterSeconds = typeof retry === "number" && Number.isFinite(retry) && retry > 0 ? retry : undefined;
  return {
    error: value.error,
    kind: value.kind as AiErrorKind,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

/** Seconds from a Retry-After header (delta-seconds form only). */
export function retryAfterHeader(value: string | null): number | undefined {
  if (!value || !/^\d+$/.test(value.trim())) return undefined;
  const seconds = Number(value.trim());
  return seconds > 0 ? seconds : undefined;
}

/** "try again in ~3 min" (whole minutes, at least 1). */
export function retryHint(seconds: number | undefined): string | null {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return null;
  return `try again in ~${Math.max(1, Math.ceil(seconds / 60))} min`;
}
