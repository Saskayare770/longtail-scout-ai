import { NextResponse, type NextRequest } from "next/server";
import { siteUrl } from "@/lib/site";

/**
 * Shared guards for JSON API routes that change state: same-origin only,
 * JSON only, small bodies read with a hard cap. Also the one place that works
 * out the visitor's address for rate limits.
 */

const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * The one origin this server trusts as "itself", or null.
 *
 * - When SITE_URL is set (hosted): its origin, whatever the request says.
 * - Otherwise (local only): the request's Origin, but only for localhost,
 *   127.0.0.1, [::1] or the FREECODE_PREVIEW_HOST hostname.
 *
 * Host / X-Forwarded-Host are never used: a self-hosted server can receive
 * them from the client, so an attacker's backend could choose them.
 */
export function siteOrigin(request: NextRequest): string | null {
  const site = siteUrl();
  if (site) return site.origin;
  const origin = request.headers.get("origin");
  if (!origin) return null;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const preview = process.env.FREECODE_PREVIEW_HOST?.trim().toLowerCase();
  if (LOCAL_HOSTNAMES.has(url.hostname) || (preview && url.hostname === preview)) return url.origin;
  return null;
}

/**
 * Only pages of this site may call (blocks cross-site form posts and other
 * origins' scripts). Hosted (SITE_URL set): Origin must equal that origin
 * exactly. Local: Origin's host must match the Host the browser connected to.
 */
export function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const site = siteUrl();
  if (site) return origin === site.origin;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function jsonError(status: number, error: string, extra: Record<string, unknown> = {}, retryAfterSeconds?: number) {
  return NextResponse.json(
    { error, ...extra },
    { status, headers: { "cache-control": "no-store", ...(retryAfterSeconds ? { "retry-after": String(retryAfterSeconds) } : {}) } },
  );
}

export function jsonOk(body: unknown, init: { status?: number } = {}) {
  return NextResponse.json(body, { status: init.status ?? 200, headers: { "cache-control": "no-store" } });
}

/** Reads at most `max` bytes; null when the body is larger or the declared size is missing/too big. */
export async function readCapped(request: NextRequest, max: number): Promise<Uint8Array | null> {
  const declared = Number(request.headers.get("content-length"));
  if (!Number.isInteger(declared) || declared < 0 || declared > max) return null;
  if (!request.body) return new Uint8Array();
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
  return bytes;
}

/**
 * Guards + parses a small JSON body. Returns the parsed value, or a ready
 * error response to return as-is.
 */
export async function readJsonRequest(request: NextRequest, max: number): Promise<{ ok: true; value: unknown } | { ok: false; response: NextResponse }> {
  if (!sameOrigin(request)) return { ok: false, response: jsonError(403, "Requests must come from this site.") };
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) return { ok: false, response: jsonError(415, "Send JSON.") };
  const bytes = await readCapped(request, max);
  if (bytes === null) return { ok: false, response: jsonError(413, "Request is too large.") };
  try {
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false, response: jsonError(400, "Request is not valid JSON.") };
  }
}

// ---------------------------------------------------------------- visitor address

/**
 * A single address in canonical-enough form: brackets, port and zone id
 * removed, IPv4-mapped IPv6 (::ffff:1.2.3.4 / ::ffff:102:304) turned back
 * into IPv4, lower case. Null when it does not look like an IP address.
 */
export function normaliseIp(raw: string): string | null {
  let ip = raw.trim().toLowerCase();
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(ip);
  if (bracketed) ip = bracketed[1];
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
  ip = ip.split("%")[0];
  const mapped = /^(?:::|(?:0{1,4}:){5})ffff:(.+)$/.exec(ip);
  if (mapped) {
    const tail = mapped[1];
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(tail)) ip = tail;
    else {
      const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
      if (hex) {
        const high = parseInt(hex[1], 16);
        const low = parseInt(hex[2], 16);
        ip = [high >> 8, high & 255, low >> 8, low & 255].join(".");
      }
    }
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip)) return ip;
  if (ip.includes(":") && /^[0-9a-f:.]{2,45}$/.test(ip)) return ip;
  return null;
}

/** IPv6 visitors are grouped by their /64 network (one household or server can rotate the rest freely). */
export function networkOf(raw: string): string {
  const ip = normaliseIp(raw);
  if (!ip) return raw === "local" ? "local" : "unknown";
  if (!ip.includes(":")) return ip;
  const parts = ip.split("::");
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts[1] ? parts[1].split(":") : [];
  const groups = parts.length === 2 ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/**
 * How many proxies in front of the app append to X-Forwarded-For
 * (TRUSTED_PROXY_HOPS, integer ≥ 1, default 1). The client is the n-th
 * entry from the right; everything further left is client-supplied.
 */
export function trustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  if (!raw) return 1;
  const hops = Number(raw);
  return Number.isInteger(hops) && hops >= 1 && hops <= 20 ? hops : 1;
}

/**
 * The visitor's IP address for rate limits (normalised), or "local".
 *
 * Takes the TRUSTED_PROXY_HOPS-th X-Forwarded-For entry from the right —
 * correct on Vercel (which overwrites the header) and behind one appending
 * proxy (nginx `$proxy_add_x_forwarded_for`). Then X-Real-IP, then "local".
 * A server reached directly by visitors (no proxy) cannot tell addresses
 * apart reliably; put it behind one. Used by every limiter in the app
 * (account routes, AI research, the token-page limit in src/proxy.ts).
 */
export function clientIp(request: { headers: Headers }): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const entries = forwarded
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const entry = entries[Math.max(0, entries.length - trustedProxyHops())];
    const ip = entry ? normaliseIp(entry) : null;
    if (ip) return ip;
  }
  const real = request.headers.get("x-real-ip");
  const ip = real ? normaliseIp(real) : null;
  return ip ?? "local";
}

/** The visitor's network (IPv4 address or IPv6 /64) — the key for per-visitor limits. */
export function clientNetwork(request: { headers: Headers }): string {
  return networkOf(clientIp(request));
}
