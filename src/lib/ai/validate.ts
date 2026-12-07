import { AI_QUESTION_MAX, AI_TEMPLATES, type AiClaim, type AiLanguage, type AiResearchRequest, type AiTemplate } from "@/lib/ai/types";

/** Validates the browser's request. Returns the clean request or an error message. */
export function parseRequest(body: unknown): { ok: true; value: AiResearchRequest } | { ok: false; error: string } {
  const record = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  if (!record) return { ok: false, error: "Send a JSON object." };
  const template = record.template;
  if (typeof template !== "string" || !Object.hasOwn(AI_TEMPLATES, template)) return { ok: false, error: "Unknown research template." };
  const rules = AI_TEMPLATES[template as AiTemplate];
  const language = record.language;
  if (language !== "en" && language !== "so") return { ok: false, error: "Language must be en or so." };
  const ids = Array.isArray(record.tokenIds) ? record.tokenIds : null;
  if (!ids || !ids.every((id) => typeof id === "string" && /^[A-Za-z0-9._-]{1,80}$/.test(id))) {
    return { ok: false, error: "Token ids are missing or malformed." };
  }
  const unique = [...new Set(ids as string[])];
  if (unique.length < rules.minTokens || unique.length > rules.maxTokens) {
    return {
      ok: false,
      error: rules.minTokens === rules.maxTokens ? `${rules.label} needs exactly ${rules.minTokens} token.` : `${rules.label} needs ${rules.minTokens}–${rules.maxTokens} tokens.`,
    };
  }
  let question: string | undefined;
  if (record.question !== undefined && record.question !== null && record.question !== "") {
    if (typeof record.question !== "string") return { ok: false, error: "Question must be text." };
    const trimmed = record.question.trim();
    if (trimmed.length > AI_QUESTION_MAX) return { ok: false, error: `Question is longer than ${AI_QUESTION_MAX} characters.` };
    question = trimmed || undefined;
  }
  return { ok: true, value: { template: template as AiTemplate, tokenIds: unique, question, language: language as AiLanguage } };
}

/**
 * Phrases that turn analysis into advice or a price prediction, in English and
 * Somali. Best effort: they target imperative / second-person advice and
 * future-price statements, not neutral descriptions such as "holders could
 * sell into a thin pool". The model is also instructed never to advise.
 */
const ADVICE: readonly RegExp[] = [
  // English
  /\b(you should|you must|you may want to|we recommend|i recommend|consider (buying|selling))\b/i,
  /\b(buy|sell) (now|today|before|immediately)\b/i,
  /^(buy|sell|hold|accumulate)\b/i,
  /\b(strong|good|great) (buy|sell|entry)\b/i,
  /\b(price target|entry point|take profit)\b/i,
  /\b(likely|expected|poised|set|bound|projected) to (rise|climb|double|triple|recover|rebound|pump|moon|fall|drop|dump|reach)\b/i,
  /\bwill (rise|climb|double|triple|moon|pump|go up|go down|reach \$)/i,
  /\b\d+x (return|gain|upside|potential)\b/i,
  /(?<!\b(no|not|never|isn't|is not)\s)\b(guaranteed|risk[- ]free|sure profit|to the moon)\b/i,
  // Somali: buy/sell imperatives and subjunctives, "I advise you", "you must", future price moves, "it is certain".
  /\biibs(o|ato|ado|ada|ana|anaya|anayaa)\b/i,
  /\biibi(so|siso)?\b/i,
  /\bku(gula|la) tal(in|iy)\w*/i,
  /\bwaa inaad\b/i,
  /\b(gaar|kac|kor u kac|hoos u dhac|labanlaab)\w* doonaa\b/i,
  /\bwaa la hubaa\b/i,
];

export function isAdvice(text: string): boolean {
  return ADVICE.some((pattern) => pattern.test(text));
}

/** Fact ids the model sometimes writes into its text, e.g. "[t1.price, t1.change24h]". */
const INLINE_IDS = /\s*[[(]\s*t\d+\.[A-Za-z0-9]+(?:\s*,\s*t\d+\.[A-Za-z0-9]+)*\s*[\])]/g;

function cleanClaimText(value: string): string {
  return value.replace(INLINE_IDS, "").replace(/\s+/g, " ").trim();
}

/** Somali takes more characters for the same content, so its caps are higher. */
const LIMITS = { en: { claim: 320, summary: 600 }, so: { claim: 420, summary: 800 } } as const;

/** Splits at sentence ends followed by whitespace, so "$1.2M" or "0.5%" stay intact. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export interface ParsedOutput {
  summary: string;
  thesis: AiClaim[];
  risks: AiClaim[];
  dropped: number;
}

/**
 * Checks the model's JSON: shape, citations that point at real facts, and no
 * advice or predictions. Claims that fail (no valid citation, advice, or
 * longer than the cap — never cut mid-sentence) are dropped and counted;
 * summary sentences with advice are removed, and whole sentences are kept up
 * to the cap. No summary or no surviving claims makes the run invalid.
 */
export function parseModelOutput(text: string, factIds: ReadonlySet<string>, language: AiLanguage = "en"): ParsedOutput | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null;
  if (!record || typeof record.summary !== "string") return null;
  const caps = LIMITS[language];

  let dropped = 0;
  const kept: string[] = [];
  let length = 0;
  for (const sentence of sentences(cleanClaimText(record.summary))) {
    if (isAdvice(sentence)) {
      dropped += 1;
      continue;
    }
    if (length + sentence.length + 1 > caps.summary) break;
    kept.push(sentence);
    length += sentence.length + 1;
  }
  const summary = kept.join(" ");
  if (!summary) return null;

  const claims = (value: unknown, max: number): AiClaim[] => {
    const list = Array.isArray(value) ? value : [];
    const out: AiClaim[] = [];
    for (const item of list) {
      const claim = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
      const textValue = typeof claim?.text === "string" ? cleanClaimText(claim.text) : "";
      const facts = Array.isArray(claim?.facts)
        ? [...new Set(claim.facts.filter((id): id is string => typeof id === "string" && factIds.has(id)))].slice(0, 4)
        : [];
      if (!textValue || textValue.length > caps.claim || facts.length === 0 || isAdvice(textValue) || out.length >= max) {
        dropped += 1;
        continue;
      }
      out.push({ text: textValue, facts });
    }
    return out;
  };
  const thesis = claims(record.thesis, 4);
  const risks = claims(record.risks, 5);
  if (thesis.length + risks.length === 0) return null;
  return { summary, thesis, risks, dropped };
}
