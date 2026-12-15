import { describe, expect, it } from "vitest";
import {
  backFallback,
  MORE_ROUTES,
  NAV_ALL,
  NAV_MOBILE,
  NAV_MORE,
  NAV_PRIMARY,
  NAV_SECONDARY,
  isNavActive,
} from "@/components/layout/nav-config";

describe("nav-config", () => {
  it("keeps a unique G shortcut for every route, including ones outside the sidebar", () => {
    const keys = NAV_ALL.map((item) => item.shortcut.split(" ")[1].toLowerCase());
    expect(new Set(keys).size).toBe(keys.length);
    expect(NAV_ALL.map((item) => item.href).sort()).toEqual(
      ["/", "/alerts", "/bubbles", "/explorer", "/new", "/research", "/scanner", "/settings", "/watchlist", "/whales"].sort(),
    );
  });

  it("lists the desktop sidebar items in the agreed order", () => {
    expect(NAV_PRIMARY.map((item) => item.label)).toEqual(["Overview", "Token Explorer", "Bubbles", "Whales", "AI Research", "New"]);
    expect(NAV_MORE.map((item) => item.href)).toEqual(["/scanner", "/alerts"]);
    expect(NAV_SECONDARY.map((item) => item.href)).toEqual(["/settings"]);
    expect(MORE_ROUTES).toEqual(expect.arrayContaining(["/scanner", "/alerts", "/login", "/profile"]));
    // Watchlist lives in the top bar, not the sidebar.
    expect([...NAV_PRIMARY, ...NAV_MORE, ...NAV_SECONDARY].some((item) => item.href === "/watchlist")).toBe(false);
  });

  it("lists the mobile bottom bar in the agreed order with short visible labels", () => {
    expect(NAV_MOBILE.map((item) => item.href)).toEqual(["/", "/explorer", "/research", "/new", "/settings"]);
    expect(NAV_MOBILE.map((item) => item.shortLabel ?? item.label)).toEqual(["Overview", "Explorer", "AI Research", "New", "Settings"]);
    // The accessible name contains the visible label.
    for (const item of NAV_MOBILE) expect(item.label).toContain(item.shortLabel ?? item.label);
  });

  it("sends the back arrow one level up when there is no earlier page of the site", () => {
    expect(backFallback("/")).toBeNull();
    expect(backFallback("/token/bonk")).toBe("/explorer");
    expect(backFallback(`/whales/wallet/${"9".repeat(44)}`)).toBe("/whales");
    expect(backFallback("/bubbles")).toBe("/");
    expect(backFallback("/settings")).toBe("/");
  });

  it("matches the current page and its children, with / matching only itself", () => {
    expect(isNavActive("/", "/")).toBe(true);
    expect(isNavActive("/explorer", "/")).toBe(false);
    expect(isNavActive("/scanner", "/scanner")).toBe(true);
    expect(isNavActive("/scanner/x", "/scanner")).toBe(true);
    expect(isNavActive("/scannerx", "/scanner")).toBe(false);
  });
});
