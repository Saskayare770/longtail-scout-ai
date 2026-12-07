import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { buildFactSheet, cleanText, sourcesFor } from "@/lib/ai/facts";
import { GEMINI_MODEL, GeminiError, geminiConfigured, generateJson } from "@/lib/ai/gemini";
import { ResearchLimiter, TtlCache } from "@/lib/ai/limits";
import { PROMPT_VERSION, RESPONSE_SCHEMA, systemInstruction, userMessage } from "@/lib/ai/prompt";
import type { AiErrorKind, AiResearchRequest, AiResearchResponse, AiResearchRun } from "@/lib/ai/types";
import { parseModelOutput } from "@/lib/ai/validate";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import type { Token } from "@/lib/types";

/** A failure with a user-facing message and the HTTP details the route needs. */
export class ResearchFailure extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ResearchFailure";
  }
}

const limiter = new ResearchLimiter();
const cache = new TtlCache<AiResearchRun>(15 * 60_000, 200);

/** True when AI research can run: a Gemini key is configured and live data is active. */
export async function researchAvailability(): Promise<{ available: boolean; model: string; reason: string | null }> {
  if (!geminiConfigured()) return { available: false, model: GEMINI_MODEL, reason: "No AI provider key is configured on the server." };
  const { provider } = await getDataSource();
  if (!provider.live) return { available: false, model: GEMINI_MODEL, reason: "AI research runs on live data only." };
  return { available: true, model: GEMINI_MODEL, reason: null };
}

/** IPv6 visitors are grouped by their /64 network (one household or server can rotate the rest freely). */
export function networkOf(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head] = ip.split("%");
  const parts = head.split("::");
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts[1] ? parts[1].split(":") : [];
  const groups = parts.length === 2 ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((group) => group.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** Hashed visitor key: raw IPs are never stored. */
export function visitorKey(ip: string): string {
  return createHash("sha256").update(`ltsai-research:${networkOf(ip)}`).digest("hex").slice(0, 24);
}

function cacheKey(request: AiResearchRequest): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        PROMPT_VERSION,
        GEMINI_MODEL,
        request.template,
        [...request.tokenIds].sort(),
        (request.question ?? "").trim().toLowerCase(),
        request.language,
      ]),
    )
    .digest("hex");
}

async function loadTokens(ids: string[]): Promise<Token[]> {
  const { provider } = await getDataSource();
  try {
    const tokens = await Promise.all(ids.map((id) => provider.getToken(id)));
    const missing = ids.filter((_, index) => tokens[index] === null);
    if (missing.length > 0) throw new ResearchFailure("bad_request", `Token not found: ${missing.join(", ")}`);
    return tokens as Token[];
  } catch (error) {
    if (error instanceof CoinGeckoError) {
      throw new ResearchFailure("upstream", "Market data could not be loaded right now. Try again in a minute.", 60);
    }
    throw error;
  }
}

export async function runResearch(request: AiResearchRequest, visitor: string): Promise<AiResearchResponse> {
  const availability = await researchAvailability();
  if (!availability.available) {
    throw new ResearchFailure(geminiConfigured() ? "unavailable" : "not_configured", availability.reason ?? "AI research is unavailable.");
  }

  const key = cacheKey(request);
  const cached = cache.get(key);
  if (cached) return { run: { ...cached, cached: true }, remainingThisHour: limiter.remaining(visitor) };

  const slot = limiter.acquire(visitor);
  if ("kind" in slot) throw new ResearchFailure(slot.kind, slot.message, slot.retryAfterSeconds);

  let reachedModel = false;
  try {
    const tokens = await loadTokens(request.tokenIds);
    const sheet = buildFactSheet(tokens);
    const question = request.question ? cleanText(request.question, 200) : null;

    let text: string;
    reachedModel = true;
    try {
      text = await generateJson({
        system: systemInstruction(request.language),
        user: userMessage(request.template, sheet, question),
        schema: RESPONSE_SCHEMA,
      });
    } catch (error) {
      if (error instanceof GeminiError) {
        if (error.kind === "rate_limited") {
          const wait = error.retryAfterSeconds ?? 60;
          limiter.pause(wait);
          throw new ResearchFailure("quota", "The AI provider's free quota is used up for now.", wait);
        }
        if (error.kind === "not_configured") throw new ResearchFailure("not_configured", "The AI provider rejected the server's key.");
        if (error.kind === "blocked") throw new ResearchFailure("invalid_output", "The AI provider declined to answer this request.");
        throw new ResearchFailure("upstream", "The AI provider did not answer. Try again in a moment.", 30);
      }
      throw error;
    }

    const parsed = parseModelOutput(text, new Set(sheet.facts.map((fact) => fact.id)), request.language);
    if (!parsed) throw new ResearchFailure("invalid_output", "The AI answer did not pass validation, so it is not shown. Try again.");

    const run: AiResearchRun = {
      id: randomUUID(),
      template: request.template,
      question,
      language: request.language,
      tokens: sheet.aliases.map(({ token }) => ({ id: token.id, symbol: cleanText(token.symbol, 12), name: cleanText(token.name, 40) })),
      summary: parsed.summary,
      thesis: parsed.thesis,
      risks: parsed.risks,
      unknowns: sheet.unknowns,
      facts: sheet.facts,
      sources: sourcesFor(sheet),
      coverage: sheet.coverage,
      model: GEMINI_MODEL,
      createdAt: new Date().toISOString(),
      dataAsOf: sheet.dataAsOf,
      droppedClaims: parsed.dropped,
      cached: false,
    };
    cache.set(key, run);
    return { run, remainingThisHour: slot.remaining };
  } finally {
    // Failures before the model (unknown token, market data outage) don't use up the visitor's runs.
    if (reachedModel) slot.release();
    else slot.refund();
  }
}
