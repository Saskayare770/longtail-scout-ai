import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { buildFactSheet, cleanText, sourcesFor } from "@/lib/ai/facts";
import { ResearchLimiter, TtlCache } from "@/lib/ai/limits";
import { PROMPT_VERSION, systemInstruction, userMessage } from "@/lib/ai/prompt";
import { configuredProviders, DEFAULT_ORDER, FALLBACK_KINDS, PROVIDERS, ProviderError, providerOrder, type ProviderId } from "@/lib/ai/providers";
import type { AiErrorKind, AiResearchRequest, AiResearchResponse, AiResearchRun } from "@/lib/ai/types";
import { parseModelOutput } from "@/lib/ai/validate";
import { CoinGeckoError } from "@/lib/data/coingecko/client";
import { getDataSource } from "@/lib/data/resolve";
import { networkOf } from "@/lib/http/request";
import type { Token } from "@/lib/types";

export { countryFromHeaders } from "@/lib/ai/providers";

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

const QUOTA_MESSAGE = "AI research is at capacity right now. Try again a little later.";

/**
 * True when AI research can run: live data is active and at least one AI
 * provider is configured (and, when the visitor's country is known, one that
 * may serve it). `model` is the model tried first.
 */
export async function researchAvailability(country: string | null = null): Promise<{ available: boolean; model: string; reason: string | null }> {
  const configured = configuredProviders();
  const order = providerOrder(country, configured);
  const model = PROVIDERS[order[0] ?? DEFAULT_ORDER[0]].model;
  if (!DEFAULT_ORDER.some((id) => configured[id])) return { available: false, model, reason: "No AI provider key is configured on the server." };
  const { provider } = await getDataSource();
  if (!provider.live) return { available: false, model, reason: "AI research runs on live data only." };
  if (order.length === 0) return { available: false, model, reason: "AI research is not available in your region yet." };
  return { available: true, model, reason: null };
}

/** IPv6 visitors are grouped by their /64 network; the one shared implementation lives with the other request helpers. */
export { networkOf };

/** Hashed visitor key: raw IPs are never stored. */
export function visitorKey(ip: string): string {
  return createHash("sha256").update(`ltsai-research:${networkOf(ip)}`).digest("hex").slice(0, 24);
}

/** Keyed by the providers that may answer, so a visitor only gets cached answers their own provider list could have produced. */
function cacheKey(request: AiResearchRequest, order: readonly ProviderId[]): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        PROMPT_VERSION,
        order.map((id) => PROVIDERS[id].model),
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

/** Shortest wait until one of these providers is unpaused, or null when none is paused. */
function shortestPause(order: readonly ProviderId[]): number | null {
  const waits = order.map((id) => limiter.providerPausedFor(id)).filter((wait) => wait > 0);
  return waits.length > 0 ? Math.min(...waits) : null;
}

/** The user-facing error for the last provider failure (null: every provider was paused). */
/**
 * The failure to show when no provider answered: the first one that is not a
 * key problem, so a misconfigured backup never hides why the primary failed.
 * (Key problems are still logged above.)
 */
function reportedFailure(failures: readonly ProviderError[]): ProviderError | null {
  return failures.find((failure) => failure.kind !== "not_configured") ?? failures[0] ?? null;
}

function failureFor(error: ProviderError | null, order: readonly ProviderId[]): ResearchFailure {
  if (!error || error.kind === "rate_limited") return new ResearchFailure("quota", QUOTA_MESSAGE, shortestPause(order) ?? 60);
  if (error.kind === "not_configured") return new ResearchFailure("not_configured", "The AI provider rejected the server's key.");
  if (error.kind === "blocked") return new ResearchFailure("invalid_output", "The AI provider declined to answer this request.");
  return new ResearchFailure("upstream", "The AI provider did not answer. Try again in a moment.", 30);
}

/**
 * One research run. Providers are tried in providerOrder() for the visitor's
 * country (from the hosting proxy; null when unknown). A provider paused after
 * its own 429 is skipped, so runs go to the other provider meanwhile. The next
 * provider is tried only for failures in FALLBACK_KINDS; once a provider has
 * answered, its answer is validated and a failed validation is final (the
 * backup is not asked, so a prompt problem doesn't burn its quota too).
 */
export async function runResearch(request: AiResearchRequest, visitor: string, country: string | null = null): Promise<AiResearchResponse> {
  const availability = await researchAvailability(country);
  if (!availability.available) {
    const anyConfigured = DEFAULT_ORDER.some((id) => configuredProviders()[id]);
    throw new ResearchFailure(anyConfigured ? "unavailable" : "not_configured", availability.reason ?? "AI research is unavailable.");
  }
  const order = providerOrder(country, configuredProviders());

  const key = cacheKey(request, order);
  const cached = cache.get(key);
  if (cached) return { run: { ...cached, cached: true }, remainingThisHour: limiter.remaining(visitor) };

  // Every provider for this visitor is paused: say when to retry without reserving a run.
  if (order.every((id) => limiter.providerPausedFor(id) > 0)) throw new ResearchFailure("quota", QUOTA_MESSAGE, shortestPause(order) ?? 60);

  const slot = limiter.acquire(visitor);
  if ("kind" in slot) throw new ResearchFailure(slot.kind, slot.message, slot.retryAfterSeconds);

  let reachedModel = false;
  try {
    const tokens = await loadTokens(request.tokenIds);
    const sheet = buildFactSheet(tokens);
    const question = request.question ? cleanText(request.question, 200) : null;
    const system = systemInstruction(request.language);
    const user = userMessage(request.template, sheet, question);

    let answer: { text: string; model: string } | null = null;
    const failures: ProviderError[] = [];
    for (const id of order) {
      // Another run may have paused this provider while the tokens loaded.
      if (limiter.providerPausedFor(id) > 0) continue;
      const provider = PROVIDERS[id];
      reachedModel = true;
      try {
        answer = { text: await provider.generate(system, user), model: provider.model };
        break;
      } catch (error) {
        if (!(error instanceof ProviderError)) throw error;
        if (error.kind === "rate_limited") limiter.pauseProvider(id, error.retryAfterSeconds ?? 60);
        // Kind and the client's fixed message only: they never contain a key or the prompt.
        console.warn(`[ai] ${id} failed: ${error.kind} (${error.message})`);
        failures.push(error);
        if (!FALLBACK_KINDS.has(error.kind)) break;
      }
    }
    if (!answer) throw failureFor(reportedFailure(failures), order);

    const parsed = parseModelOutput(answer.text, new Set(sheet.facts.map((fact) => fact.id)), request.language);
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
      model: answer.model,
      createdAt: new Date().toISOString(),
      dataAsOf: sheet.dataAsOf,
      droppedClaims: parsed.dropped,
      cached: false,
    };
    cache.set(key, run);
    return { run, remainingThisHour: slot.remaining };
  } finally {
    // Failures before any model call (unknown token, market data outage, every provider paused) don't use up the visitor's runs.
    if (reachedModel) slot.release();
    else slot.refund();
  }
}
