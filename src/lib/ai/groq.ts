import "server-only";

/**
 * Server-only Groq client (OpenAI-compatible chat completions with strict
 * JSON-schema output). The backup provider for AI research (owner decision
 * 2026-12-08); see src/lib/ai/providers.ts for when it is used.
 *
 * - The key comes only from GROQ_API_KEY and travels only in the
 *   Authorization: Bearer header to the fixed Groq host. Never NEXT_PUBLIC_.
 * - The model id is pinned. No streaming, no tools.
 * - 429 is never retried here: the caller pauses this provider instead.
 * - Strict structured output needs every property listed in `required` and
 *   additionalProperties:false, and may reject length/size keywords, so the
 *   schema is converted with toStrictSchema(). validate.ts still enforces the
 *   caps the stripped keywords expressed.
 */

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
export const GROQ_MODEL = "openai/gpt-oss-120b";

/** Name sent with the schema (letters, digits, _ and - only). */
const SCHEMA_NAME = "research_answer";

export type GroqErrorKind = "not_configured" | "rate_limited" | "bad_request" | "blocked" | "upstream" | "timeout" | "network" | "invalid_response";

export class GroqError extends Error {
  readonly kind: GroqErrorKind;
  readonly retryAfterSeconds: number | null;

  constructor(kind: GroqErrorKind, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "GroqError";
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function apiKey(): string | null {
  const key = process.env.GROQ_API_KEY?.trim();
  return key ? key : null;
}

export function groqConfigured(): boolean {
  return apiKey() !== null;
}

/** Keywords strict mode may reject. Dropping them only loosens the schema; validate.ts enforces the caps. */
const UNSUPPORTED = new Set([
  "minItems",
  "maxItems",
  "uniqueItems",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minProperties",
  "maxProperties",
]);

/**
 * A strict-mode copy of a JSON schema: unsupported keywords removed, and every
 * object closed (additionalProperties:false) with all of its properties
 * required. Pure; the input is not changed. Only suitable for schemas whose
 * properties are all required already (RESPONSE_SCHEMA is).
 */
export function toStrictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(toStrictSchema);
  if (typeof schema !== "object" || schema === null) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED.has(key)) continue;
    if (key === "properties" && typeof value === "object" && value !== null && !Array.isArray(value)) {
      out.properties = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, toStrictSchema(child)]));
    } else {
      out[key] = toStrictSchema(value);
    }
  }
  if (out.type === "object") {
    const properties = (out.properties ?? {}) as Record<string, unknown>;
    out.properties = properties;
    out.required = Object.keys(properties);
    out.additionalProperties = false;
  }
  return out;
}

/** Seconds to wait from a Retry-After header (seconds form). */
function retryAfter(response: Response): number | null {
  const seconds = Number(response.headers.get("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

export interface GroqGenerateOptions {
  system: string;
  user: string;
  /** Converted with toStrictSchema() before it is sent. */
  schema: unknown;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Latest time (epoch ms) for the whole call: attempts are cut short and not retried past it. */
  deadline?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Shortest attempt worth starting before a deadline. */
const MIN_ATTEMPT_MS = 3_000;
const RETRY_DELAY_MS = 1_000;

/** One structured-output call. Returns the model's JSON text. One retry on 5xx/timeout/network, time permitting. */
export async function generateGroqJson(options: GroqGenerateOptions): Promise<string> {
  const key = apiKey();
  if (!key) throw new GroqError("not_configured", "GROQ_API_KEY is not set on the server");
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const body = JSON.stringify({
    model: GROQ_MODEL,
    messages: [
      { role: "system", content: options.system },
      { role: "user", content: options.user },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: SCHEMA_NAME, strict: true, schema: toStrictSchema(options.schema) },
    },
    temperature: 0.2,
    max_completion_tokens: 1_500,
    reasoning_effort: "low",
    stream: false,
  });

  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  for (let attempt = 0; ; attempt += 1) {
    const left = deadline - Date.now();
    if (left <= 0) throw new GroqError("timeout", "Groq did not answer in time");
    try {
      return await callOnce(fetchImpl, key, body, Math.min(options.timeoutMs ?? 30_000, left));
    } catch (error) {
      const retryable = error instanceof GroqError && ["upstream", "timeout", "network"].includes(error.kind);
      if (!retryable || attempt >= 1) throw error;
      // Not enough time left for a useful second attempt: report the first failure now.
      if (deadline - Date.now() < RETRY_DELAY_MS + MIN_ATTEMPT_MS) throw error;
      await sleep(RETRY_DELAY_MS);
    }
  }
}

async function callOnce(fetchImpl: typeof fetch, key: string, body: string, timeoutMs: number): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(GROQ_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      // The key only ever goes to the fixed Groq host: never follow a redirect elsewhere.
      redirect: "error",
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(Math.max(1, Math.ceil(timeoutMs))),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new GroqError("timeout", "Groq did not answer in time");
    throw new GroqError("network", "Could not reach Groq");
  }
  const json: unknown = await response.json().catch(() => null);
  if (response.status === 429) throw new GroqError("rate_limited", "Groq quota or rate limit reached", retryAfter(response));
  if (response.status === 401 || response.status === 403) throw new GroqError("not_configured", "Groq rejected the API key");
  if (response.status === 400) {
    // Groq answers 400 json_validate_failed when the generated JSON broke the schema: an invalid answer, not a bad request.
    const code = (json as { error?: { code?: unknown } } | null)?.error?.code;
    if (code === "json_validate_failed") throw new GroqError("invalid_response", "Groq's answer did not match the schema");
    throw new GroqError("bad_request", "Groq rejected the request");
  }
  if (response.status >= 500) throw new GroqError("upstream", `Groq server error ${response.status}`);
  if (!response.ok) throw new GroqError("upstream", `Groq returned ${response.status}`);

  const data = json as { choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; refusal?: unknown } }> } | null;
  const choice = data?.choices?.[0];
  if (typeof choice?.message?.refusal === "string" && choice.message.refusal) throw new GroqError("blocked", "Groq declined the request");
  const reason = choice?.finish_reason;
  if (typeof reason === "string" && !["stop", "length"].includes(reason)) throw new GroqError("blocked", `Groq stopped early (${reason})`);
  const text = typeof choice?.message?.content === "string" ? choice.message.content : "";
  if (!text.trim()) throw new GroqError("invalid_response", "Groq returned no text");
  return text;
}
