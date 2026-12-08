import { NextResponse, type NextRequest } from "next/server";
import { countryFromHeaders, ResearchFailure, runResearch, visitorKey } from "@/lib/ai/service";
import type { AiErrorKind, AiResearchError } from "@/lib/ai/types";
import { parseRequest } from "@/lib/ai/validate";
import { clientIp, sameOrigin } from "@/lib/http/request";

/**
 * POST /api/research — one AI research run from live data.
 * Same-origin only, small JSON bodies, per-visitor and daily limits (see
 * src/lib/ai/limits.ts). Responses are never cached by browsers or proxies.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Set explicitly (the host default may be lower); runResearch keeps each run within RESEARCH_BUDGET_MS (45s).
export const maxDuration = 60;

const MAX_BODY_BYTES = 4_096;

const STATUS: Record<AiErrorKind, number> = {
  bad_request: 400,
  not_configured: 503,
  unavailable: 503,
  rate_limited: 429,
  quota: 429,
  busy: 503,
  invalid_output: 502,
  upstream: 502,
};

function fail(kind: AiErrorKind, message: string, retryAfterSeconds?: number) {
  const body: AiResearchError = { error: message, kind, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) };
  return NextResponse.json(body, {
    status: STATUS[kind],
    headers: { "cache-control": "no-store", ...(retryAfterSeconds ? { "retry-after": String(retryAfterSeconds) } : {}) },
  });
}

async function readCapped(request: NextRequest, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}


export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return fail("bad_request", "Research can only be started from this site.");
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return fail("bad_request", "Send JSON.");

  // Never buffer an unbounded body: check the declared size, then read with a hard cap.
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isInteger(declared) || declared <= 0 || declared > MAX_BODY_BYTES) return fail("bad_request", "Request is too large.");
  const text = await readCapped(request, MAX_BODY_BYTES);
  if (text === null) return fail("bad_request", "Request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail("bad_request", "Request is not valid JSON.");
  }
  const parsed = parseRequest(body);
  if (!parsed.ok) return fail("bad_request", parsed.error);

  // Shared visitor address (right-most trusted X-Forwarded-For entry, IPv4-mapped IPv6 unwrapped); see clientIp.
  const ip = clientIp(request);
  try {
    const result = await runResearch(parsed.value, visitorKey(ip), countryFromHeaders(request.headers));
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ResearchFailure) return fail(error.kind, error.message, error.retryAfterSeconds);
    console.warn("[research] unexpected failure:", error instanceof Error ? error.message : String(error));
    return fail("upstream", "Research failed unexpectedly. Try again in a moment.");
  }
}
