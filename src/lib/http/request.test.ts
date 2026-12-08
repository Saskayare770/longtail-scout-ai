import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIp, clientNetwork, networkOf, normaliseIp, sameOrigin, siteOrigin, trustedProxyHops } from "@/lib/http/request";

const withHeaders = (headers: Record<string, string>) => new NextRequest("http://localhost:3000/api/x", { method: "POST", headers });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("normaliseIp / networkOf", () => {
  it("unwraps IPv4-mapped IPv6 so IPv4 visitors are not all one network", () => {
    expect(normaliseIp("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(normaliseIp("::FFFF:203.0.113.7")).toBe("203.0.113.7");
    expect(normaliseIp("0:0:0:0:0:ffff:198.51.100.4")).toBe("198.51.100.4");
    expect(normaliseIp("::ffff:cb00:7107")).toBe("203.0.113.7");
    expect(networkOf("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(networkOf("::ffff:198.51.100.4")).not.toBe(networkOf("::ffff:203.0.113.7"));
  });

  it("strips brackets, ports and zone ids", () => {
    expect(normaliseIp("[2001:db8::1]:443")).toBe("2001:db8::1");
    expect(normaliseIp("[::ffff:203.0.113.7]")).toBe("203.0.113.7");
    expect(normaliseIp("203.0.113.7:51000")).toBe("203.0.113.7");
    expect(normaliseIp("fe80::1%eth0")).toBe("fe80::1");
    expect(normaliseIp("not an ip")).toBeNull();
    expect(normaliseIp("")).toBeNull();
  });

  it("groups IPv6 by /64", () => {
    expect(networkOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:0DB8:0001:0002::9%eth0")).toBe("2001:db8:1:2::/64");
    expect(networkOf("[2001:db8:1:2::9]:8080")).toBe("2001:db8:1:2::/64");
    expect(networkOf("local")).toBe("local");
  });
});

describe("clientIp", () => {
  it("uses the right-most X-Forwarded-For entry by default (left entries are client-chosen)", () => {
    expect(clientIp(withHeaders({ "x-forwarded-for": "1.1.1.1, 203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientIp(withHeaders({ "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
    // A spoofed left entry does not change the key.
    expect(clientNetwork(withHeaders({ "x-forwarded-for": "9.9.9.9, 203.0.113.7" }))).toBe(
      clientNetwork(withHeaders({ "x-forwarded-for": "8.8.8.8, 203.0.113.7" })),
    );
  });

  it("honours TRUSTED_PROXY_HOPS as the n-th entry from the right", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    expect(trustedProxyHops()).toBe(2);
    expect(clientIp(withHeaders({ "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.2" }))).toBe("203.0.113.7");
    // Fewer entries than hops: the left-most one (all of them were added by trusted proxies).
    expect(clientIp(withHeaders({ "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "zero");
    expect(trustedProxyHops()).toBe(1);
    vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
    expect(trustedProxyHops()).toBe(1);
  });

  it("falls back to X-Real-IP, then local", () => {
    expect(clientIp(withHeaders({ "x-real-ip": "::ffff:198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(withHeaders({ "x-forwarded-for": "garbage", "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIp(withHeaders({}))).toBe("local");
    expect(clientNetwork(withHeaders({}))).toBe("local");
  });
});

describe("siteOrigin / sameOrigin", () => {
  it("with SITE_URL set, trusts only that origin — never Host or X-Forwarded-Host", () => {
    vi.stubEnv("SITE_URL", "https://longtail.example");
    const evil = withHeaders({ origin: "https://evil.example", host: "evil.example", "x-forwarded-host": "evil.example" });
    expect(siteOrigin(evil)).toBe("https://longtail.example");
    expect(sameOrigin(evil)).toBe(false);
    const good = withHeaders({ origin: "https://longtail.example", host: "internal:3000" });
    expect(sameOrigin(good)).toBe(true);
    expect(sameOrigin(withHeaders({ host: "longtail.example" }))).toBe(false);
  });

  it("without SITE_URL, trusts only local and preview hosts for the sign-in message", () => {
    vi.stubEnv("SITE_URL", "");
    vi.stubEnv("FREECODE_PREVIEW_HOST", "preview.example.dev");
    expect(siteOrigin(withHeaders({ origin: "http://localhost:3000" }))).toBe("http://localhost:3000");
    expect(siteOrigin(withHeaders({ origin: "http://127.0.0.1:3000" }))).toBe("http://127.0.0.1:3000");
    expect(siteOrigin(withHeaders({ origin: "http://[::1]:3000" }))).toBe("http://[::1]:3000");
    expect(siteOrigin(withHeaders({ origin: "https://preview.example.dev" }))).toBe("https://preview.example.dev");
    // An attacker's backend can choose Origin and Host freely; neither makes its domain trusted.
    expect(siteOrigin(withHeaders({ origin: "https://evil.example", host: "evil.example" }))).toBeNull();
    expect(siteOrigin(withHeaders({ origin: "null" }))).toBeNull();
    expect(siteOrigin(withHeaders({}))).toBeNull();
  });

  it("without SITE_URL, keeps the host comparison for same-origin checks", () => {
    vi.stubEnv("SITE_URL", "");
    expect(sameOrigin(withHeaders({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
    expect(sameOrigin(withHeaders({ origin: "http://evil.example", host: "localhost:3000" }))).toBe(false);
    expect(sameOrigin(withHeaders({ host: "localhost:3000" }))).toBe(false);
  });
});
