import { describe, expect, it } from "vitest";
import { isWhaleAlert, parseAlertEvents, safeAlertPath } from "@/components/alerts/alerts-feed";
import { deviceLabel } from "@/components/alerts/push-client";

describe("alert feed parsing", () => {
  it("keeps valid events and drops malformed ones", () => {
    const events = parseAlertEvents([
      { id: "a", tokenId: "bonk", kind: "price_above", title: "BONK is above $0.00003", body: "", url: "/token/bonk", price: 0.00003, threshold: 0.00003, createdAt: "2026-12-08T10:00:00Z", read: false },
      { id: "b", tokenId: "wif", kind: "nope", title: "x" },
      null,
      "junk",
      { id: 3, tokenId: "x", kind: "move_24h" },
    ]);
    expect(events.map((event) => event.id)).toEqual(["a"]);
    expect(events[0].read).toBe(false);
    expect(parseAlertEvents("not a list")).toEqual([]);
  });

  it("only links to pages on this site", () => {
    const [outside, protocolRelative] = parseAlertEvents([
      { id: "a", tokenId: "bonk", kind: "price_below", title: "t", url: "https://evil.example/" },
      { id: "b", tokenId: "wif token", kind: "move_24h", title: "t", url: "//evil.example" },
    ]);
    expect(outside.url).toBe("/token/bonk");
    expect(protocolRelative.url).toBe("/token/wif%20token");
  });

  it("rejects paths that a browser would resolve to another site", () => {
    const tricky = ["/\\evil.example", "/\\/evil.example", "/\t/evil.example", "/.//evil.example", "\\\\evil.example", "javascript:alert(1)", "token/bonk", ""];
    for (const url of tricky) {
      expect(safeAlertPath(url), url).toBeNull();
      const [parsed] = parseAlertEvents([{ id: "a", tokenId: "bonk", kind: "price_above", title: "t", url }]);
      expect(parsed.url, url).toBe("/token/bonk");
    }
  });

  it("keeps same-site paths with their query", () => {
    expect(safeAlertPath("/token/bonk")).toBe("/token/bonk");
    expect(safeAlertPath("/alerts?from=push")).toBe("/alerts?from=push");
    const [parsed] = parseAlertEvents([{ id: "a", tokenId: "bonk", kind: "price_above", title: "t", url: "/token/7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" }]);
    expect(parsed.url).toBe("/token/7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU");
  });

  it("treats non-numeric prices as unknown, never zero", () => {
    const [event] = parseAlertEvents([{ id: "a", tokenId: "bonk", kind: "price_above", title: "t", price: "12", threshold: Number.NaN }]);
    expect(event.price).toBeNull();
    expect(event.threshold).toBeNull();
  });
});

describe("alert direction", () => {
  const parse = (fields: Record<string, unknown>) => parseAlertEvents([{ id: "a", tokenId: "bonk", title: "t", ...fields }])[0];

  it("uses the direction the server sends", () => {
    expect(parse({ kind: "move_24h", title: "BONK moved +12.0% in 24h", direction: "down" }).direction).toBe("down");
    expect(parse({ kind: "price_below", direction: "up" }).direction).toBe("up");
  });

  it("falls back to the kind for price levels", () => {
    expect(parse({ kind: "price_above" }).direction).toBe("up");
    expect(parse({ kind: "price_below" }).direction).toBe("down");
    expect(parse({ kind: "price_above", direction: "sideways" }).direction).toBe("up");
  });

  it("reads a 24h move's sign from the title (minus sign or hyphen)", () => {
    expect(parse({ kind: "move_24h", title: "BONK moved −12.3% in 24h" }).direction).toBe("down");
    expect(parse({ kind: "move_24h", title: "BONK moved -12.3% in 24h" }).direction).toBe("down");
    expect(parse({ kind: "move_24h", title: "BONK moved +12.3% in 24h" }).direction).toBe("up");
    // A hyphen inside a token name is not a minus sign.
    expect(parse({ kind: "move_24h", title: "X-2 moved +8.0% in 24h" }).direction).toBe("up");
  });

  it("keeps whale alerts: a sell is down, and the title is never read for a sign", () => {
    const sell = parse({ kind: "whale_wallet", title: "Followed wallet sold BEE · $12K", direction: "down", url: "/whales/wallet/abc" });
    expect(sell).toMatchObject({ kind: "whale_wallet", direction: "down", url: "/whales/wallet/abc" });
    expect(isWhaleAlert(sell.kind)).toBe(true);
    expect(parse({ kind: "whale_token", title: "Whale buy · -$1 of X" }).direction).toBe("up");
    expect(parse({ kind: "whale_accumulation", title: "" })).toMatchObject({ title: "Whale alert", url: "/token/bonk" });
    expect(isWhaleAlert(parse({ kind: "price_above" }).kind)).toBe(false);
  });
});

describe("device labels", () => {
  it("names browser and system without anything identifying", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36")).toBe("Chrome on Android");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iOS");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0")).toBe("Edge on Windows");
    expect(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:132.0) Gecko/20100101 Firefox/132.0")).toBe("Firefox on macOS");
  });
});
