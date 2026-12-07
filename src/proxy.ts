import { NextResponse, type NextRequest } from "next/server";

/**
 * Per-visitor limit on token pages, which are the only pages whose URL can
 * trigger new upstream API calls (any Solana mint is a valid slug).
 *
 * Best effort: the counter lives in this server process, so with several
 * instances (serverless) each one counts separately. A hosted deploy should
 * add a platform rate-limit rule (e.g. Vercel WAF) on /token/* as well.
 * Link prefetches are not counted: token pages have no loading boundary, so a
 * prefetch never renders the page (and never reaches the data layer).
 */
const WINDOW_MS = 60_000;
const LIMIT = 40;
const MAX_TRACKED = 5_000;

const hits = new Map<string, { count: number; start: number }>();

function clientKey(request: NextRequest): string {
  // Behind a trusted proxy (e.g. Vercel) the first x-forwarded-for entry is the client.
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip") || "local";
}

export function proxy(request: NextRequest) {
  if (request.headers.get("next-router-prefetch") === "1") return NextResponse.next();

  const key = clientKey(request);
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now - entry.start >= WINDOW_MS) {
    if (hits.size >= MAX_TRACKED) {
      // Drop the oldest windows first (Map keeps insertion order).
      for (const [oldKey, value] of hits) {
        if (now - value.start >= WINDOW_MS || hits.size >= MAX_TRACKED) hits.delete(oldKey);
        if (hits.size < MAX_TRACKED * 0.9) break;
      }
    }
    hits.delete(key);
    hits.set(key, { count: 1, start: now });
    return NextResponse.next();
  }

  entry.count += 1;
  if (entry.count <= LIMIT) return NextResponse.next();

  const retryAfter = Math.max(1, Math.ceil((entry.start + WINDOW_MS - now) / 1000));
  return new NextResponse("Too many token pages opened in a short time. Please wait a minute and try again.", {
    status: 429,
    headers: { "retry-after": String(retryAfter), "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

export const config = {
  matcher: "/token/:path*",
};
