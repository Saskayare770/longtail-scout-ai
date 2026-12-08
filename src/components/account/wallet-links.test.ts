import { describe, expect, it } from "vitest";
import { isMobileDevice, openablePageUrl, walletBrowseLink, WALLET_APPS, type WalletApp } from "@/components/account/wallet-links";

const app = (id: WalletApp["id"]) => WALLET_APPS.find((candidate) => candidate.id === id)!;

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const IPAD_DESKTOP_MODE = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

describe("wallet browse links", () => {
  const page = "https://scout.example/login?next=%2Fwatchlist#methods";

  it("builds each wallet's documented universal link with the encoded page and origin", () => {
    const url = "https%3A%2F%2Fscout.example%2Flogin%3Fnext%3D%252Fwatchlist";
    const ref = "https%3A%2F%2Fscout.example";
    expect(walletBrowseLink(app("phantom"), page)).toBe(`https://phantom.com/ul/browse/${url}?ref=${ref}`);
    expect(walletBrowseLink(app("solflare"), page)).toBe(`https://solflare.com/ul/v1/browse/${url}?ref=${ref}`);
    expect(walletBrowseLink(app("backpack"), page)).toBe(`https://backpack.app/ul/v1/browse/${url}?ref=${ref}`);
  });

  it("encodes characters that would otherwise end the path segment or start the query", () => {
    const link = walletBrowseLink(app("phantom"), "https://scout.example/a b/?q=x&y=1")!;
    const [path, query] = link.slice("https://phantom.com/ul/browse/".length).split("?");
    expect(path).not.toMatch(/[/?&#: ]/);
    expect(decodeURIComponent(path)).toBe("https://scout.example/a%20b/?q=x&y=1");
    expect(query).toBe("ref=https%3A%2F%2Fscout.example");
  });

  it("allows plain http only on this machine (local development)", () => {
    for (const local of ["http://localhost:3000/login", "http://127.0.0.1:3000/", "http://[::1]:3000/profile"]) {
      expect(walletBrowseLink(app("solflare"), local)).not.toBeNull();
    }
  });

  it("refuses anything that is not an https page or a local http page", () => {
    const refused = [
      "http://192.168.1.20:3000/login",
      "http://scout.example/login",
      "http://localhost.evil.example/",
      "javascript:alert(1)",
      "data:text/html,<p>hi</p>",
      "ftp://scout.example/file",
      "file:///C:/secrets.txt",
      "https://user:secret@scout.example/",
      "/login",
      "not a url",
      "",
    ];
    for (const value of refused) {
      expect(openablePageUrl(value), value).toBeNull();
      for (const wallet of WALLET_APPS) expect(walletBrowseLink(wallet, value), `${wallet.id} ${value}`).toBeNull();
    }
  });

  it("only ever links to the wallets' own https hosts", () => {
    for (const wallet of WALLET_APPS) {
      const link = new URL(walletBrowseLink(wallet, page)!);
      expect(link.protocol).toBe("https:");
      expect(["phantom.com", "solflare.com", "backpack.app"]).toContain(link.hostname);
    }
  });
});

describe("mobile detection", () => {
  it("trusts Chromium's userAgentData.mobile", () => {
    expect(isMobileDevice({ userAgent: WINDOWS, userAgentData: { mobile: true }, coarsePointer: false })).toBe(true);
  });

  it("needs a mobile OS in the user agent and a coarse pointer", () => {
    expect(isMobileDevice({ userAgent: IPHONE, coarsePointer: true })).toBe(true);
    expect(isMobileDevice({ userAgent: ANDROID_PHONE, userAgentData: { mobile: true }, coarsePointer: true })).toBe(true);
    expect(isMobileDevice({ userAgent: IPHONE, coarsePointer: false })).toBe(false);
  });

  it("counts tablets, which have no wallet extensions either", () => {
    expect(isMobileDevice({ userAgent: ANDROID_TABLET, userAgentData: { mobile: false }, coarsePointer: true })).toBe(true);
    expect(isMobileDevice({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 5, coarsePointer: true })).toBe(true);
  });

  it("keeps desktops, including touch laptops and Macs, on the desktop path", () => {
    expect(isMobileDevice({ userAgent: WINDOWS, userAgentData: { mobile: false }, maxTouchPoints: 10, coarsePointer: true })).toBe(false);
    expect(isMobileDevice({ userAgent: IPAD_DESKTOP_MODE, maxTouchPoints: 0, coarsePointer: false })).toBe(false);
    expect(isMobileDevice({ userAgent: "", coarsePointer: true })).toBe(false);
  });
});
