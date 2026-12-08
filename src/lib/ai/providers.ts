import "server-only";
import { GEMINI_MODEL, GeminiError, geminiConfigured, generateJson } from "@/lib/ai/gemini";
import { GROQ_MODEL, GroqError, generateGroqJson, groqConfigured } from "@/lib/ai/groq";
import { RESPONSE_SCHEMA } from "@/lib/ai/prompt";

/**
 * The AI providers research can use, behind one shape, and the order they
 * are tried in (owner decision 2026-12-08):
 *
 * - Gemini first, Groq as the backup when Gemini fails for a reason another
 *   provider can fix (FALLBACK_KINDS), or when only GROQ_API_KEY is set.
 * - Visitors in the EEA, the UK or Switzerland go to Groq only, because
 *   Gemini's free tier may not be offered there. Gemini is not used as their
 *   fallback either: that would defeat the rule.
 * - The country comes from the hosting proxy (x-vercel-ip-country or
 *   cf-ipcountry). Without one (local dev) the country is unknown and Gemini
 *   goes first.
 */

export type ProviderId = "gemini" | "groq";

export type ProviderErrorKind = "not_configured" | "rate_limited" | "bad_request" | "blocked" | "upstream" | "timeout" | "network" | "invalid_response";

/** A provider's failure in one shape. Messages never contain keys. */
export class ProviderError extends Error {
  constructor(
    readonly provider: ProviderId,
    readonly kind: ProviderErrorKind,
    message: string,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}

export interface AiProvider {
  readonly id: ProviderId;
  /** Pinned model id, recorded on each run as the model that answered. */
  readonly model: string;
  configured(): boolean;
  /**
   * The model's JSON text for RESPONSE_SCHEMA. Throws ProviderError. With a
   * `deadline` (epoch ms), attempts are cut short and not retried past it.
   */
  generate(system: string, user: string, options?: { deadline?: number }): Promise<string>;
}

export const PROVIDERS: Readonly<Record<ProviderId, AiProvider>> = {
  gemini: {
    id: "gemini",
    model: GEMINI_MODEL,
    configured: () => geminiConfigured(),
    async generate(system, user, options) {
      try {
        return await generateJson({ system, user, schema: RESPONSE_SCHEMA, deadline: options?.deadline });
      } catch (error) {
        if (error instanceof GeminiError) throw new ProviderError("gemini", error.kind, error.message, error.retryAfterSeconds);
        throw error;
      }
    },
  },
  groq: {
    id: "groq",
    model: GROQ_MODEL,
    configured: () => groqConfigured(),
    async generate(system, user, options) {
      try {
        // generateGroqJson converts the schema to Groq's strict form.
        return await generateGroqJson({ system, user, schema: RESPONSE_SCHEMA, deadline: options?.deadline });
      } catch (error) {
        if (error instanceof GroqError) throw new ProviderError("groq", error.kind, error.message, error.retryAfterSeconds);
        throw error;
      }
    },
  },
};

/** Default order when the visitor's country does not change it. */
export const DEFAULT_ORDER: readonly ProviderId[] = ["gemini", "groq"];

/**
 * Failures the next provider may fix: quota/rate limit, a missing or rejected
 * key, server errors, timeouts, network errors, and blocked or empty answers.
 * A rejected request (bad_request) is not retried elsewhere, and neither is an
 * answer that fails our own validation (handled in service.ts).
 */
export const FALLBACK_KINDS: ReadonlySet<ProviderErrorKind> = new Set([
  "rate_limited",
  "not_configured",
  "upstream",
  "timeout",
  "network",
  "blocked",
  "invalid_response",
]);

/**
 * EEA (EU 27, including outermost regions with their own ISO codes, plus
 * Iceland, Liechtenstein and Norway), the United Kingdom and Switzerland.
 */
export const GEMINI_RESTRICTED_COUNTRIES: ReadonlySet<string> = new Set([
  // EU 27
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  // EU outermost regions and Åland, which geo-IP may report separately
  "AX", "GF", "GP", "MQ", "RE", "YT", "MF",
  // Rest of the EEA
  "IS", "LI", "NO",
  // United Kingdom ("UK" is not ISO but some sources use it) and Switzerland
  "GB", "UK", "CH",
]);

/** An ISO 3166-1 alpha-2 code in upper case, or null (missing, "XX" unknown, "T1" Tor, malformed). */
export function normalizeCountry(value: string | null | undefined): string | null {
  const code = (value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === "XX") return null;
  return code;
}

/** The visitor's country from the hosting proxy's header (Vercel, then Cloudflare), or null. */
export function countryFromHeaders(headers: { get(name: string): string | null }): string | null {
  return normalizeCountry(headers.get("x-vercel-ip-country")) ?? normalizeCountry(headers.get("cf-ipcountry"));
}

/** True when the visitor's country is one where Gemini must not be used. */
export function isGeminiRestricted(country: string | null | undefined): boolean {
  const code = normalizeCountry(country);
  return code !== null && GEMINI_RESTRICTED_COUNTRIES.has(code);
}

/**
 * Providers to try, in order, for a visitor's country and the configured keys.
 * Pure. An empty list means no configured provider may serve this visitor.
 */
export function providerOrder(country: string | null | undefined, configured: Readonly<Record<ProviderId, boolean>>): ProviderId[] {
  const preferred: readonly ProviderId[] = isGeminiRestricted(country) ? ["groq"] : DEFAULT_ORDER;
  return preferred.filter((id) => configured[id]);
}

/** Which providers have a key on the server right now. */
export function configuredProviders(): Record<ProviderId, boolean> {
  return { gemini: PROVIDERS.gemini.configured(), groq: PROVIDERS.groq.configured() };
}
