import { describe, expect, it } from "vitest";
import { agentLabel, browserFamily, deviceClass, headerValue, isBotAgent } from "@/lib/telemetry/agent";

const UA = {
  chromeDesktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  chromeAndroid:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  chromeIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  safariMac:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
  safariIphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
  firefoxDesktop: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  firefoxIos:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
  edgeDesktop:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70",
  opera:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0",
  googlebot: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  headless:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
};

describe("browserFamily", () => {
  it("reduces user agents to five families", () => {
    expect(browserFamily(UA.chromeDesktop)).toBe("Chrome");
    expect(browserFamily(UA.chromeAndroid)).toBe("Chrome");
    expect(browserFamily(UA.chromeIos)).toBe("Chrome");
    expect(browserFamily(UA.safariMac)).toBe("Safari");
    expect(browserFamily(UA.safariIphone)).toBe("Safari");
    expect(browserFamily(UA.firefoxDesktop)).toBe("Firefox");
    expect(browserFamily(UA.firefoxIos)).toBe("Firefox");
    expect(browserFamily(UA.edgeDesktop)).toBe("Edge");
    expect(browserFamily(UA.opera)).toBe("Other");
    expect(browserFamily("curl/8.4.0")).toBe("Other");
    expect(browserFamily("")).toBe("Other");
    expect(browserFamily(undefined)).toBe("Other");
  });
});

describe("deviceClass / agentLabel", () => {
  it("splits mobile from desktop", () => {
    expect(deviceClass(UA.chromeAndroid)).toBe("mobile");
    expect(deviceClass(UA.safariIphone)).toBe("mobile");
    expect(deviceClass(UA.chromeDesktop)).toBe("desktop");
    expect(deviceClass(null)).toBe("desktop");
    expect(agentLabel(UA.safariIphone)).toBe("Safari · mobile");
    expect(agentLabel(UA.edgeDesktop)).toBe("Edge · desktop");
  });

  it("never carries version numbers or platform details", () => {
    for (const ua of Object.values(UA)) expect(agentLabel(ua)).toMatch(/^(Chrome|Safari|Firefox|Edge|Other) · (mobile|desktop)$/);
  });
});

describe("isBotAgent", () => {
  it("spots crawlers and headless browsers", () => {
    expect(isBotAgent(UA.googlebot)).toBe(true);
    expect(isBotAgent(UA.headless)).toBe(true);
    expect(isBotAgent("Mozilla/5.0 (compatible; AhrefsSpider)")).toBe(true);
    expect(isBotAgent("SomeCrawler/1.0")).toBe(true);
    expect(isBotAgent(UA.chromeDesktop)).toBe(false);
    expect(isBotAgent(undefined)).toBe(false);
  });
});

describe("headerValue", () => {
  it("takes the first value of a repeated header", () => {
    expect(headerValue(["a", "b"])).toBe("a");
    expect(headerValue("x")).toBe("x");
    expect(headerValue(undefined)).toBe("");
  });
});
