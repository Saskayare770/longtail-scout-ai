import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AsyncLocalStorage } from "node:async_hooks";
import { config, plainPath, proxy } from "@/proxy";

type Prefetch = "none" | "router" | "router-header-only" | "purpose";

const PREFETCH_HEADERS: Record<Prefetch, Record<string, string>> = {
  none: {},
  // What the Next router really sends for a prefetch.
  router: { "next-router-prefetch": "1", rsc: "1" },
  // Headers anyone can add to a normal page request.
  "router-header-only": { "next-router-prefetch": "1" },
  purpose: { purpose: "prefetch" },
};

// The trusted proxy appends the real address on the right; anything left of it is client-supplied.
const request = (ip: string, prefetch: Prefetch = "none", spoofed = "10.0.0.1", path = "/token/bonk") =>
  new NextRequest(`http://localhost${path}`, {
    headers: { "x-forwarded-for": `${spoofed}, ${ip}`, ...PREFETCH_HEADERS[prefetch] },
  });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("token page rate limit", () => {
  it("allows 40 token pages a minute per visitor, then answers 429 with Retry-After", () => {
    for (let i = 0; i < 40; i += 1) expect(proxy(request("203.0.113.7")).status).toBe(200);
    const blocked = proxy(request("203.0.113.7"));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    // A new spoofed left-most entry does not reset the visitor's count.
    expect(proxy(request("203.0.113.7", "none", "1.2.3.4")).status).toBe(429);
    // Other visitors are unaffected.
    expect(proxy(request("198.51.100.4")).status).toBe(200);
  });

  it("does not count genuine router prefetches (next-router-prefetch and rsc together)", () => {
    for (let i = 0; i < 100; i += 1) expect(proxy(request("192.0.2.9", "router")).status).toBe(200);
    expect(proxy(request("192.0.2.9")).status).toBe(200);
  });

  it("counts requests that only claim to be prefetches", () => {
    for (const [index, kind] of (["router-header-only", "purpose"] as const).entries()) {
      const ip = `192.0.2.${20 + index}`;
      for (let i = 0; i < 40; i += 1) expect(proxy(request(ip, kind)).status, kind).toBe(200);
      expect(proxy(request(ip, kind)).status, kind).toBe(429);
    }
  });

  it("limits /research?tokens= links the same way", () => {
    const ip = "192.0.2.40";
    for (let i = 0; i < 40; i += 1) expect(proxy(request(ip, "none", "10.0.0.1", "/research?tokens=bonk")).status).toBe(200);
    expect(proxy(request(ip, "none", "10.0.0.1", "/research?tokens=bonk")).status).toBe(429);
    // Pages that cannot trigger lookups are never limited.
    expect(proxy(request(ip, "none", "10.0.0.1", "/research")).status).toBe(200);
  });

  it("limits whale wallet pages the same way, but not the whale page itself", () => {
    const ip = "192.0.2.41";
    const wallet = `/whales/wallet/${"9".repeat(44)}`;
    for (let i = 0; i < 40; i += 1) expect(proxy(request(ip, "none", "10.0.0.1", wallet)).status).toBe(200);
    expect(proxy(request(ip, "none", "10.0.0.1", wallet)).status).toBe(429);
    expect(proxy(request(ip, "none", "10.0.0.1", "/whales")).status).toBe(200);
  });
});

describe("custom domain redirect", () => {
  const visit = (url: string) => new NextRequest(url, { headers: { host: new URL(url).host, "x-forwarded-for": "203.0.113.50" } });

  it("sends production visits on *.vercel.app to SITE_URL, keeping path and query", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SITE_URL", "https://longtail.example");
    const response = proxy(visit("https://longtail-scout-ai.vercel.app/explorer?sector=Meme"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("https://longtail.example/explorer?sector=Meme");
  });

  it("leaves previews, the site's own host, other hosts and an unset SITE_URL alone", () => {
    vi.stubEnv("SITE_URL", "https://longtail.example");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(proxy(visit("https://longtail-scout-ai-git-x.vercel.app/")).status).toBe(200);
    vi.stubEnv("VERCEL_ENV", "production");
    expect(proxy(visit("https://longtail.example/")).status).toBe(200);
    expect(proxy(visit("http://localhost:3000/")).status).toBe(200);
    vi.stubEnv("SITE_URL", "https://longtail-scout-ai.vercel.app");
    expect(proxy(visit("https://longtail-scout-ai.vercel.app/")).status).toBe(200);
    vi.stubEnv("SITE_URL", "");
    expect(proxy(visit("https://longtail-scout-ai.vercel.app/")).status).toBe(200);
  });

  it("never turns a path into another host (no open redirect)", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SITE_URL", "https://longtail.example");
    for (const path of ["//evil.example/login", "///evil.example", "/%2F%2Fevil.example"]) {
      const location = proxy(visit(`https://longtail-scout-ai.vercel.app${path}`)).headers.get("location");
      expect(new URL(location ?? "").host).toBe("longtail.example");
    }
  });
});

describe("percent-encoded page paths", () => {
  const visit = (path: string) => new NextRequest(`http://localhost${path}`, { headers: { "x-forwarded-for": "203.0.113.60" } });

  it("redirects an encoded page path to its plain form", () => {
    const response = proxy(visit("/%65xplorer?sector=Meme"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("http://localhost/explorer?sector=Meme");
  });

  it("answers 404 when the decoded path is not a plain path", () => {
    for (const path of ["/%2F%2Fevil.example", "/a%20b", "/%E0%A4%A", "/token/%3Cscript%3E"]) {
      expect(proxy(visit(path)).status).toBe(404);
    }
  });

  it("leaves plain paths alone", () => {
    expect(plainPath("/token/bonk")).toBe("/token/bonk");
    expect(proxy(visit("/explorer")).status).toBe(200);
  });
});

describe("matcher coverage", () => {
  it("runs on every page, including ones whose name starts with api or a file name, but not on /api or static files", async () => {
    globalThis.AsyncLocalStorage ??= AsyncLocalStorage as unknown as typeof globalThis.AsyncLocalStorage;
    const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
    const runs = (url: string) => unstable_doesMiddlewareMatch({ config, url });
    for (const url of ["/", "/explorer", "/token/bonk", "/apix", "/apis/docs", "/robots.txtx", "/favicon.icox", "/opengraph-image"]) {
      expect(runs(url), url).toBe(true);
    }
    for (const url of ["/api", "/api/me", "/_next/static/chunk.js", "/_next/image", "/favicon.ico", "/robots.txt", "/sitemap.xml"]) {
      expect(runs(url), url).toBe(false);
    }
  });
});

describe("matcher", () => {
  it("never skips the proxy because of a request header", () => {
    for (const entry of config.matcher) {
      expect(entry).not.toHaveProperty("missing");
      expect(entry).not.toHaveProperty("has");
    }
  });
});

describe("content security policy", () => {
  it("allows scripts only from this site with the per-request nonce, and logos only from allow-listed hosts", async () => {
    const { contentSecurityPolicy } = await import("@/proxy");
    const policy = contentSecurityPolicy("abc123");
    expect(policy).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("https://coin-images.coingecko.com");
    expect(policy).toContain("https://cdn.dexscreener.com");
    expect(policy).not.toContain("unsafe-eval");
  });

  it("is sent in production on every request the proxy sees, prefetches included", () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const kind of ["none", "router", "router-header-only", "purpose"] as const) {
      const response = proxy(request("198.51.100.77", kind, "10.0.0.1", "/explorer"));
      expect(response.headers.get("content-security-policy"), kind).toContain("script-src 'self' 'nonce-");
    }
  });
});
