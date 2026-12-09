import "server-only";

/**
 * Server-only Gemini client (Gemini Developer API, generateContent with JSON
 * schema output).
 *
 * - The key comes only from GEMINI_API_KEY and travels only in the
 *   x-goog-api-key header to the fixed Google host. Never NEXT_PUBLIC_.
 * - The model id is pinned (no "-latest" aliases).
 * - 429 is never retried here: the caller pauses research instead.
 * - Free-tier note: Google may use free-tier prompts to improve its products,
 *   so callers send only public market data.
 */

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const GEMINI_MODEL = "gemini-3.5-flash-lite";

export type GeminiErrorKind = "not_configured" | "rate_limited" | "bad_request" | "blocked" | "upstream" | "timeout" | "network" | "invalid_response";

export class GeminiError extends Error {
  readonly kind: GeminiErrorKind;
  readonly retryAfterSeconds: number | null;

  constructor(kind: GeminiErrorKind, message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "GeminiError";
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function apiKey(): string | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  return key ? key : null;
}

export function geminiConfigured(): boolean {
  return apiKey() !== null;
}

/** Seconds to wait from a Retry-After header or Google's RetryInfo ("30s"). */
function retryAfter(response: Response, body: unknown): number | null {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) return Math.ceil(header);
  const details = (body as { error?: { details?: Array<{ retryDelay?: unknown }> } } | null)?.error?.details;
  const delay = details?.find((detail) => typeof detail?.retryDelay === "string")?.retryDelay as string | undefined;
  const seconds = delay ? Number.parseFloat(delay) : Number.NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

export interface GenerateOptions {
  system: string;
  user: string;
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
export async function generateJson(options: GenerateOptions): Promise<string> {
  const key = apiKey();
  if (!key) throw new GeminiError("not_configured", "GEMINI_API_KEY is not set on the server");
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: options.system }] },
    contents: [{ role: "user", parts: [{ text: options.user }] }],
    generationConfig: {
      responseMimeType: "application/json",
      responseJsonSchema: options.schema,
      temperature: 0.2,
      maxOutputTokens: 1_500,
    },
  });

  const deadline = options.deadline ?? Number.POSITIVE_INFINITY;
  for (let attempt = 0; ; attempt += 1) {
    const left = deadline - Date.now();
    if (left <= 0) throw new GeminiError("timeout", "Gemini did not answer in time");
    try {
      return await callOnce(fetchImpl, key, body, Math.min(options.timeoutMs ?? 30_000, left));
    } catch (error) {
      const retryable = error instanceof GeminiError && ["upstream", "timeout", "network"].includes(error.kind);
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
    response = await fetchImpl(`${GEMINI_BASE}/models/${GEMINI_MODEL}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      // fetch would forward the custom key header to wherever a redirect points: never follow one.
      redirect: "error",
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(Math.max(1, Math.ceil(timeoutMs))),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    if (name === "TimeoutError" || name === "AbortError") throw new GeminiError("timeout", "Gemini did not answer in time");
    throw new GeminiError("network", "Could not reach Gemini");
  }
  const json: unknown = await response.json().catch(() => null);
  if (response.status === 429) throw new GeminiError("rate_limited", "Gemini quota or rate limit reached", retryAfter(response, json));
  if (response.status === 401 || response.status === 403) throw new GeminiError("not_configured", "Gemini rejected the API key");
  if (response.status === 400) throw new GeminiError("bad_request", "Gemini rejected the request");
  if (response.status >= 500) throw new GeminiError("upstream", `Gemini server error ${response.status}`);
  if (!response.ok) throw new GeminiError("upstream", `Gemini returned ${response.status}`);

  const data = json as {
    promptFeedback?: { blockReason?: string };
    candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: unknown }> } }>;
  } | null;
  if (data?.promptFeedback?.blockReason) throw new GeminiError("blocked", "Gemini declined the request");
  const candidate = data?.candidates?.[0];
  const reason = candidate?.finishReason;
  if (reason && !["STOP", "MAX_TOKENS"].includes(reason)) throw new GeminiError("blocked", `Gemini stopped early (${reason})`);
  const text = (candidate?.content?.parts ?? []).map((part) => (typeof part.text === "string" ? part.text : "")).join("");
  if (!text) throw new GeminiError("invalid_response", "Gemini returned no text");
  return text;
}
