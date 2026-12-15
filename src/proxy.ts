import { NextResponse, type NextRequest } from "next/server";
import { IMAGE_HOSTS } from "@/lib/data/coingecko/images";
import { clientNetwork } from "@/lib/http/request";
import { canonicalRedirect } from "@/lib/site";

/**
 * Runs before every page request (not static files), prefetches included:
 *
 * 0. On the production deployment's *.vercel.app address, once SITE_URL is a
 *    custom domain: a permanent redirect there (`canonicalRedirect`). A page
 *    path with percent-encoding (e.g. /%65xplorer, which Next answered with a
 *    500) is redirected to its plain form, or answered 404 when that form is
 *    not a plain path (page paths and slugs never need encoding).
 * 1. Rate limit on token pages, whale wallet pages and /research?tokens= links,
 *    the pages whose URL can trigger new upstream API calls or database reads
 *    (any Solana mint is a valid slug, any address a wallet page). Best effort: the
 *    counter lives in this server process, so with several instances
 *    (serverless) each counts separately; a hosted deploy should also add a
 *    platform rule (e.g. Vercel WAF) on /token/*. Only genuine Next router
 *    prefetches (`next-router-prefetch: 1` together with `rsc: 1`, which get
 *    an RSC payload, not a full page) are not counted; a lone `purpose:
 *    prefetch` or `next-router-prefetch` header no longer skips the limit.
 * 2. In production, a per-request nonce Content-Security-Policy. Next reads
 *    the nonce from the request header and adds it to its own scripts; the
 *    layout adds it to the pre-paint theme script. Styles allow
 *    'unsafe-inline' because charts and token marks use inline style
 *    attributes, which nonces cannot cover.
 */
const WINDOW_MS = 60_000;
const LIMIT = 40;
const MAX_TRACKED = 5_000;

const hits = new Map<string, { count: number; start: number }>();

/** Counts a token-page view; returns the seconds to wait when the visitor is over the limit. */
function overLimit(request: NextRequest): number | null {
  // Same visitor key as every other limiter (right-most trusted X-Forwarded-For entry, IPv6 by /64).
  const key = clientNetwork(request);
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
    return null;
  }
  entry.count += 1;
  if (entry.count <= LIMIT) return null;
  return Math.max(1, Math.ceil((entry.start + WINDOW_MS - now) / 1000));
}

export function contentSecurityPolicy(nonce: string): string {
  const images = [...IMAGE_HOSTS].map((host) => `https://${host}`).join(" ");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${images}`,
    "font-src 'self' data:",
    "connect-src 'self'",
    // Service worker for push notifications, and the web app manifest (both same-origin only).
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ].join("; ");
}

/** A Next router prefetch: both headers the router sends, which also make Next answer with an RSC payload. */
function isRouterPrefetch(request: NextRequest): boolean {
  return request.headers.get("next-router-prefetch") === "1" && request.headers.get("rsc") === "1";
}

/** Characters a page path can contain here: route segments, coin ids and base58 mints. */
const PLAIN_PATH = /^\/[A-Za-z0-9._~-]*(\/[A-Za-z0-9._~-]+)*\/?$/;

/** The decoded form of a percent-encoded page path, or null when it is not a plain single-slash path. */
export function plainPath(pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  return PLAIN_PATH.test(decoded) ? decoded : null;
}

export function proxy(request: NextRequest) {
  // Production on *.vercel.app once a custom domain is SITE_URL: send visitors and crawlers there (pages only;
  // /api is outside the matcher, so scheduled jobs that still call the old address keep working).
  const canonical = canonicalRedirect(request.nextUrl, request.headers.get("host") ?? request.nextUrl.host);
  if (canonical) return NextResponse.redirect(canonical, 308);

  if (request.nextUrl.pathname.includes("%")) {
    const plain = plainPath(request.nextUrl.pathname);
    if (!plain) {
      return new NextResponse("Not found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }
    const target = request.nextUrl.clone();
    target.pathname = plain;
    return NextResponse.redirect(target, 308);
  }

  const prefetch = isRouterPrefetch(request);
  const { pathname, searchParams } = request.nextUrl;
  // Token pages, wallet pages and research links that prefill tokens can trigger lookups.
  const costly =
    pathname.startsWith("/token/") || pathname.startsWith("/whales/wallet/") || (pathname === "/research" && searchParams.has("tokens"));
  if (!prefetch && costly) {
    const retryAfter = overLimit(request);
    if (retryAfter !== null) {
      return new NextResponse("Too many pages opened in a short time. Please wait a minute and try again.", {
        status: 429,
        headers: { "retry-after": String(retryAfter), "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }
  }

  // Development and previews embed the app in an iframe and need eval for React's dev tooling.
  if (process.env.NODE_ENV !== "production") return NextResponse.next();

  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", policy);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", policy);
  return response;
}

// No `missing` header rules: any client can send a prefetch header, and a request that skipped the
// proxy would get a full render with neither the rate limit nor the CSP. The exclusions are anchored
// ("api/" or exactly "api", "robots.txt$" …), so pages such as /apix or /robots.txtx still get the CSP.
export const config = {
  matcher: [{ source: "/((?!api/|api$|_next/static/|_next/image|favicon\\.ico$|robots\\.txt$|sitemap\\.xml$).*)" }],
};
