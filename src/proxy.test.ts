import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

// The trusted proxy appends the real address on the right; anything left of it is client-supplied.
const request = (ip: string, prefetch = false, spoofed = "10.0.0.1") =>
  new NextRequest("http://localhost/token/bonk", {
    headers: { "x-forwarded-for": `${spoofed}, ${ip}`, ...(prefetch ? { "next-router-prefetch": "1" } : {}) },
  });

describe("token page rate limit", () => {
  it("allows 40 token pages a minute per visitor, then answers 429 with Retry-After", () => {
    for (let i = 0; i < 40; i += 1) expect(proxy(request("203.0.113.7")).status).toBe(200);
    const blocked = proxy(request("203.0.113.7"));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
    // A new spoofed left-most entry does not reset the visitor's count.
    expect(proxy(request("203.0.113.7", false, "1.2.3.4")).status).toBe(429);
    // Other visitors are unaffected.
    expect(proxy(request("198.51.100.4")).status).toBe(200);
  });

  it("does not count link prefetches", () => {
    for (let i = 0; i < 100; i += 1) expect(proxy(request("192.0.2.9", true)).status).toBe(200);
    expect(proxy(request("192.0.2.9")).status).toBe(200);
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
});
