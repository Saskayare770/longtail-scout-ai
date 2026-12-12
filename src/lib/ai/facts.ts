import type { AiFact, AiFactUnit } from "@/lib/ai/types";
import type { Token } from "@/lib/types";
import { tokenizedAsset } from "@/lib/identity";

/**
 * Builds the allow-listed fact sheet sent to the model: only public market
 * figures and the app's own derived values, each with an id, unit, source
 * and observation time. Creator-written text (descriptions, links) is never
 * included; names and symbols are cleaned and capped because they are still
 * written by token creators.
 */

/** Removes control characters and brackets that could imitate prompt structure, then caps the length. */
export function cleanText(value: string, max: number): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[<>{}[\]`]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/**
 * Data-provider names in app-written text (e.g. risk notes) become neutral
 * words: provider names are not shown in the UI (owner decision 2026-12-08),
 * and the model would otherwise repeat them in its answers.
 */
const PROVIDER_NAMES: ReadonlyArray<[RegExp, string]> = [
  [/\bCoinGecko\b/gi, "the market data source"],
  [/\bGeckoTerminal\b/gi, "the on-chain data source"],
  [/\bDexScreener\b/gi, "the trading pair data source"],
];

export function withoutProviderNames(text: string): string {
  const neutral = PROVIDER_NAMES.reduce((out, [pattern, word]) => out.replace(pattern, word), text);
  return neutral === text ? text : neutral.replace(/^the /, "The ");
}

/** Where a token's market figures came from, without naming the provider. */
function marketSource(token: Token): string {
  return token.dataProvider === "dexscreener" ? "Pair data" : "Market data";
}

function round(value: number | null, unit: AiFactUnit): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (unit === "pct") return Math.round(value * 100) / 100;
  // Six significant digits keep cents on prices like $251.34 and digits on tiny prices like $0.0000000012.
  if (unit === "usd") return Number(value.toPrecision(6));
  if (unit === "count" || unit === "days") return Math.round(value);
  return Math.round(value * 10) / 10;
}

/** Facts whose availability decides the data-coverage figure. */
const KEY_FACTS = ["price", "change24h", "marketCap", "volume24h", "liquidity", "holders", "score"] as const;

export interface FactSheet {
  facts: AiFact[];
  /** alias (t1…) → token */
  aliases: Array<{ alias: string; token: Token }>;
  unknowns: string[];
  coverage: number;
  dataAsOf: string | null;
}

export function buildFactSheet(tokens: readonly Token[]): FactSheet {
  const facts: AiFact[] = [];
  const aliases: FactSheet["aliases"] = [];
  let known = 0;
  let total = 0;
  const unknowns: string[] = [];

  // Symbols are not unique on Solana: when two tokens share one, labels carry the alias too.
  const symbolCounts = new Map<string, number>();
  for (const token of tokens) {
    const symbol = cleanText(token.symbol, 12);
    symbolCounts.set(symbol, (symbolCounts.get(symbol) ?? 0) + 1);
  }

  tokens.forEach((token, index) => {
    const alias = `t${index + 1}`;
    aliases.push({ alias, token });
    const source = marketSource(token);
    const asOf = token.dataAsOf;
    const plain = cleanText(token.symbol, 12) || alias.toUpperCase();
    const symbol = (symbolCounts.get(cleanText(token.symbol, 12)) ?? 0) > 1 ? `${plain} (${alias})` : plain;
    const add = (key: string, label: string, value: number | string | null, unit: AiFactUnit, from = source, at: string | null = asOf) => {
      const id = `${alias}.${key}`;
      const finalValue = typeof value === "number" || value === null ? round(value, unit) : value;
      facts.push({ id, label: `${symbol} ${label}`, value: finalValue, unit, source: from, asOf: at });
      if ((KEY_FACTS as readonly string[]).includes(key)) {
        total += 1;
        if (finalValue !== null) known += 1;
        else unknowns.push(`${symbol} ${label}`);
      }
    };
    const m = token.metrics;
    add("symbol", "symbol", plain, "text");
    add("name", "name", cleanText(token.name, 40) || symbol, "text");
    add("price", "price", m.price, "usd");
    add("change1h", "1h change", m.change1h, "pct");
    add("change24h", "24h change", m.change24h, "pct");
    add("change7d", "7d change", m.change7d, "pct");
    // A tokenized stock's market cap is one issuer's tokens, not the company: say so, or the model may read it as the company value.
    const asset = tokenizedAsset(token.name);
    add(
      "marketCap",
      asset ? `market cap of the tokens ${cleanText(asset.issuer, 30)} issued (not ${cleanText(asset.underlying, 40)}'s company value)` : "market cap",
      m.marketCap,
      "usd",
    );
    add("fdv", "fully diluted valuation", m.fdv, "usd");
    add("volume24h", "24h volume", m.volume24h, "usd");
    add("liquidity", "pool liquidity", m.liquidity, "usd");
    add("turnover", "24h volume as % of market cap", m.turnover === null ? null : m.turnover * 100, "pct", "Longtail Scout");
    add("holders", "holders", m.holders, "count");
    add("ageDays", token.coingeckoId ? "days since its first market price" : "days since its main pool opened", m.ageDays, "days");
    add("score", "Longtail Score (app indicator, default weights, 0–100)", token.score.total, "score", "Longtail Scout", token.score.scoredAt);
    add("scoreCoverage", "share of the score model backed by data", token.score.coverage, "pct", "Longtail Scout", token.score.scoredAt);
    add("sector", "sector (app classification)", token.sector, "text", "Longtail Scout");
    add("risk", "risk level (app classification from security checks)", token.risk, "text", "Longtail Scout");
    add("safetyFlags", "security problems found by the checks (0 = none found)", m.safetyFlags, "count", "Longtail Scout");
    add("uncheckedSecurity", "security checks whose result is unknown (not a problem found)", token.riskUnknown, "count", "Longtail Scout");
    token.riskNotes.slice(0, 4).forEach((note, noteIndex) => {
      // App-written risk notes (never creator text); provider names removed.
      add(`riskNote${noteIndex + 1}`, "risk note", cleanText(withoutProviderNames(note), 160), "text", "Longtail Scout");
    });
  });

  const times = facts.map((fact) => fact.asOf).filter((at): at is string => at !== null).sort();
  return {
    facts,
    aliases,
    unknowns,
    coverage: total === 0 ? 0 : Math.round((known / total) * 100),
    dataAsOf: times[0] ?? null,
  };
}

/** Sources shown with a run: one line per token, plus the app's own score. Provider names are not shown. */
export function sourcesFor(sheet: FactSheet): Array<{ label: string; asOf: string | null }> {
  const lines = sheet.aliases.map(({ alias, token }) => ({
    label: `${cleanText(token.symbol, 12)} (${alias}): ${token.dataProvider === "dexscreener" ? "trading pair data" : "market and on-chain data"}`,
    asOf: token.dataAsOf,
  }));
  const scored = sheet.aliases.map(({ token }) => token.score.scoredAt).sort()[0] ?? null;
  return [...lines, { label: "Longtail Score (default weights) and risk level (computed by Longtail Scout)", asOf: scored }];
}
