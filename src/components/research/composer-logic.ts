import { AI_TEMPLATES, type AiLanguage, type AiTemplate } from "@/lib/ai/types";
import { isAiTemplate } from "@/components/research/run-guard";
import type { DataSourceId, Sector, Token } from "@/lib/types";

/** Answer languages as offered to the user (the UI chrome itself stays English). */
export const LANGUAGE_OPTIONS: ReadonlyArray<{ value: AiLanguage; label: string }> = [
  { value: "en", label: "English" },
  { value: "so", label: "Soomaali" },
];

export const LANGUAGE_LABEL: Record<AiLanguage, string> = { en: "English", so: "Soomaali" };

/**
 * The picker's whole list (GET /api/research/tokens), loaded after the page's first screen; the page
 * itself carries only the tokens the form starts with.
 */
export function pickerListUrl(source: DataSourceId): string {
  return `/api/research/tokens?source=${source}`;
}

/** The few fields the token picker needs; the full token list stays on the server. */
export interface ResearchPickerToken {
  id: string;
  symbol: string;
  name: string;
  image: string | null;
  sector: Sector;
}

/**
 * Why a requested token was not selected: the lookup found no token, the lookup failed (outage, limit),
 * or it was not looked up at all (one token outside the tracked list per page view).
 */
export type UnmatchedReason = "not_found" | "unavailable" | "not_looked_up";

/** What the research page was opened with (?template=…&tokens=…), already checked against the picker list. */
export interface ResearchPrefill {
  template: AiTemplate | null;
  tokenIds: string[];
  /** Requested tokens that are not in the picker list, with the reason (shown so the user knows they were dropped). */
  unmatched: Array<{ id: string; reason: UnmatchedReason }>;
}

export const EMPTY_PREFILL: ResearchPrefill = { template: null, tokenIds: [], unmatched: [] };

export const TEMPLATE_ORDER: readonly AiTemplate[] = ["risk_review", "compare", "move_24h"];

/** Solana mint addresses: base58, 32–44 characters (the server checks the same before any lookup). */
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/;
/** A mint prefix shorter than this would match many random addresses (every pump.fun mint ends in "pump"). */
export const MINT_PREFIX_MIN = 6;

/** A complete Solana mint address. */
export function isMintAddress(text: string): boolean {
  return SOLANA_ADDRESS.test(text.trim());
}

/** Could be a mint address or its start: worth loading the listed tokens' mints for. */
export function mayBeMint(text: string): boolean {
  const term = text.trim();
  return term.length >= MINT_PREFIX_MIN && BASE58.test(term);
}

/** Same shape the API accepts for a token id. */
const TOKEN_ID = /^[A-Za-z0-9._-]{1,80}$/;
/** The most tokens any template takes; extra query-string ids are ignored. */
const MAX_REQUESTED = Math.max(...TEMPLATE_ORDER.map((template) => AI_TEMPLATES[template].maxTokens));

export function toPickerToken(token: Pick<Token, "id" | "symbol" | "name" | "image" | "sector">): ResearchPickerToken {
  return { id: token.id, symbol: token.symbol, name: token.name, image: token.image, sector: token.sector };
}

/**
 * The picker's list in the browser: the tokens the page started with until the whole list arrives, then the
 * whole list, led by any starting token it lacks (one looked up outside the tracked list).
 */
export function withStartTokens(
  start: readonly ResearchPickerToken[],
  loaded: readonly ResearchPickerToken[] | null,
): readonly ResearchPickerToken[] {
  if (!loaded) return start;
  const ids = new Set(loaded.map((token) => token.id));
  const missing = start.filter((token) => !ids.has(token.id));
  return missing.length > 0 ? [...missing, ...loaded] : loaded;
}

/** Picker entries in the given order, one per id. */
export function pickerList(tokens: ReadonlyArray<Pick<Token, "id" | "symbol" | "name" | "image" | "sector">>): ResearchPickerToken[] {
  const seen = new Set<string>();
  const out: ResearchPickerToken[] = [];
  for (const token of tokens) {
    if (seen.has(token.id)) continue;
    seen.add(token.id);
    out.push(toPickerToken(token));
  }
  return out;
}

/**
 * Ranks matches: exact symbol, id or mint address, then prefixes, then substrings;
 * ties keep list order. `mints` (token id → mint) adds the listed coins' mint
 * addresses: a whole address, or its first 6+ characters (case-sensitive,
 * as base58 is). Tokens listed by their mint already match through their id.
 */
export function searchPickerTokens(
  list: readonly ResearchPickerToken[],
  query: string,
  limit = 8,
  mints?: ReadonlyMap<string, string>,
): ResearchPickerToken[] {
  const raw = query.trim().replace(/^\$/, "");
  const term = raw.toLowerCase();
  if (!term) return [];
  const mintPrefix = mayBeMint(raw);
  const ranked: Array<{ token: ResearchPickerToken; rank: number; index: number }> = [];
  list.forEach((token, index) => {
    const symbol = token.symbol.toLowerCase();
    const name = token.name.toLowerCase();
    const id = token.id.toLowerCase();
    const mint = mints?.get(token.id) ?? null;
    let rank: number;
    if (symbol === term || id === term || mint === raw) rank = 0;
    else if (symbol.startsWith(term)) rank = 1;
    else if (name.startsWith(term) || id.startsWith(term) || (mintPrefix && mint !== null && mint.startsWith(raw))) rank = 2;
    else if (symbol.includes(term) || name.includes(term) || id.includes(term)) rank = 3;
    else return;
    ranked.push({ token, rank, index });
  });
  return ranked
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.token);
}

/**
 * Adds a token to the selection. Single-token templates swap the current
 * pick; multi-token templates stop at their maximum.
 */
export function addSelection(selected: readonly string[], id: string, template: AiTemplate): string[] {
  if (selected.includes(id)) return [...selected];
  const max = AI_TEMPLATES[template].maxTokens;
  if (max === 1) return [id];
  if (selected.length >= max) return [...selected];
  return [...selected, id];
}

/** Why the current selection cannot run yet, or null when it can. */
export function selectionProblem(template: AiTemplate, count: number): string | null {
  const { label, minTokens, maxTokens } = AI_TEMPLATES[template];
  if (count < minTokens) {
    return minTokens === maxTokens
      ? `Pick ${minTokens} token${minTokens === 1 ? "" : "s"}.`
      : `Pick at least ${minTokens} tokens (${count} selected).`;
  }
  if (count > maxTokens) {
    const extra = count - maxTokens;
    return `${label} takes ${maxTokens === 1 ? "1 token" : `up to ${maxTokens} tokens`}: remove ${extra}.`;
  }
  return null;
}

/**
 * The listed token a full address belongs to: one listed by that id (on-chain
 * tokens use their mint as id) or a coin with that mint (`mints`: id → mint of
 * every listed coin, so the picker's own list need not have arrived yet).
 * Null when none is, or the mints are not loaded.
 */
export function listedIdFor(list: readonly ResearchPickerToken[], address: string, mints?: ReadonlyMap<string, string>): string | null {
  if (list.some((token) => token.id === address)) return address;
  if (!mints) return null;
  for (const [id, mint] of mints) if (mint === address) return id;
  return null;
}

/** Plain words for the requested tokens that were not selected, one sentence per reason. */
export function unmatchedNotes(unmatched: ResearchPrefill["unmatched"], label: (id: string) => string = (id) => id): string[] {
  const of = (reason: UnmatchedReason) =>
    unmatched
      .filter((item) => item.reason === reason)
      .map((item) => label(item.id))
      .join(", ");
  const notes: string[] = [];
  const notFound = of("not_found");
  if (notFound) notes.push(`No token found for ${notFound}: neither the tracked list nor the market data knows it, so it was not selected.`);
  const unavailable = of("unavailable");
  if (unavailable) notes.push(`${unavailable} could not be looked up right now, so it was not selected. Try again in a minute.`);
  const skipped = of("not_looked_up");
  if (skipped) notes.push(`Not selected: ${skipped}. Only one token outside the tracked list is looked up at a time.`);
  return notes;
}

/** "1 token" / "2–5 tokens" */
export function tokenRule(template: AiTemplate): string {
  const { minTokens, maxTokens } = AI_TEMPLATES[template];
  if (minTokens === maxTokens) return `${minTokens} token${minTokens === 1 ? "" : "s"}`;
  return `${minTokens}–${maxTokens} tokens`;
}

/** Token ids from the query string: comma-separated, well-formed, unique, at most the largest template's max. */
export function requestedTokenIds(raw: string | string[] | undefined): string[] {
  const text = Array.isArray(raw) ? raw.join(",") : (raw ?? "");
  const ids = text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => TOKEN_ID.test(part));
  return [...new Set(ids)].slice(0, MAX_REQUESTED);
}

/**
 * The picker entry a requested id refers to: an exact id, a case-insensitive
 * id, or a symbol that only one listed token uses (symbols are not unique on
 * Solana, so an ambiguous symbol matches nothing).
 */
export function findPickerToken(raw: string, list: readonly ResearchPickerToken[]): ResearchPickerToken | null {
  const exact = list.find((token) => token.id === raw);
  if (exact) return exact;
  const lower = raw.toLowerCase();
  const byId = list.find((token) => token.id.toLowerCase() === lower);
  if (byId) return byId;
  const bySymbol = list.filter((token) => token.symbol.toLowerCase() === lower);
  return bySymbol.length === 1 ? bySymbol[0] : null;
}

/**
 * Validates ?template= and ?tokens= against the templates and the picker list. `lookups` holds the
 * outcome of the server's lookups for requested ids outside the list; any other miss was not looked up.
 */
export function resolvePrefill(
  rawTemplate: string | string[] | undefined,
  rawTokens: string | string[] | undefined,
  list: readonly ResearchPickerToken[],
  lookups: ReadonlyMap<string, Exclude<UnmatchedReason, "not_looked_up">> = new Map(),
): ResearchPrefill {
  const requested = requestedTokenIds(rawTokens);
  const tokenIds: string[] = [];
  const unmatched: ResearchPrefill["unmatched"] = [];
  for (const raw of requested) {
    const token = findPickerToken(raw, list);
    if (!token) unmatched.push({ id: raw, reason: lookups.get(raw) ?? "not_looked_up" });
    else if (!tokenIds.includes(token.id)) tokenIds.push(token.id);
  }
  const templateParam = Array.isArray(rawTemplate) ? rawTemplate[0] : rawTemplate;
  const template: AiTemplate | null = isAiTemplate(templateParam)
    ? templateParam
    : tokenIds.length >= 2
      ? "compare"
      : tokenIds.length === 1
        ? "risk_review"
        : null;
  const max = template ? AI_TEMPLATES[template].maxTokens : MAX_REQUESTED;
  return { template, tokenIds: tokenIds.slice(0, max), unmatched };
}
