import { describe, expect, it } from "vitest";
import { parseAlertEvents } from "@/components/alerts/alerts-feed";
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

  it("treats non-numeric prices as unknown, never zero", () => {
    const [event] = parseAlertEvents([{ id: "a", tokenId: "bonk", kind: "price_above", title: "t", price: "12", threshold: Number.NaN }]);
    expect(event.price).toBeNull();
    expect(event.threshold).toBeNull();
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
