import { describe, expect, it } from "vitest";
import { buildFactSheet } from "@/lib/ai/facts";
import { ResearchLimiter } from "@/lib/ai/limits";
import { networkOf } from "@/lib/ai/service";
import { isAdvice, parseModelOutput, statesNumber } from "@/lib/ai/validate";
import { TOKENS } from "@/lib/mock/tokens";

describe("advice filter", () => {
  it("catches English advice and predictions", () => {
    for (const text of [
      "BONK looks like a strong buy.",
      "It is likely to double this week.",
      "You should take profit here.",
      "Buy before the listing.",
      "This has 10x upside potential.",
      "The price will reach $0.01 soon.",
    ]) {
      expect(isAdvice(text), text).toBe(true);
    }
  });

  it("catches Somali advice and predictions", () => {
    for (const text of [
      "Waxaan kugula talinayaa inaad iibsato BONK.",
      "Hadda iibso.",
      "Waa inaad iibisaa maanta.",
      "Qiimuhu wuxuu gaari doonaa $0.01.",
      "Waa la hubaa in uu kor u kaco.",
    ]) {
      expect(isAdvice(text), text).toBe(true);
    }
  });

  it("does not flag neutral risk descriptions", () => {
    for (const text of [
      "Concentrated holders could sell the token into a $40K pool.",
      "A $10K sell would hit the thin pool hard.",
      "Liquidity is not guaranteed to stay in the pool.",
      "Iibsiga iyo iibinta saacaddii u dambeysay waa isku dhow.",
      "Volume was 150% of market cap in 24 hours.",
    ]) {
      expect(isAdvice(text), text).toBe(false);
    }
  });
});

describe("model output limits", () => {
  const ids = new Set(["t1.price"]);

  it("drops over-long claims instead of cutting them, with a higher cap for Somali", () => {
    const long = "word ".repeat(80).trim(); // ~400 characters
    const body = JSON.stringify({ summary: "Short summary.", thesis: [{ text: long, facts: ["t1.price"] }, { text: "Fits.", facts: ["t1.price"] }], risks: [] });
    const en = parseModelOutput(body, ids, "en");
    expect(en?.thesis.map((claim) => claim.text)).toEqual(["Fits."]);
    expect(en?.dropped).toBe(1);
    const so = parseModelOutput(body, ids, "so");
    expect(so?.thesis).toHaveLength(2);
  });

  it("removes advice sentences from the summary and keeps the rest", () => {
    const parsed = parseModelOutput(
      JSON.stringify({
        summary: "Liquidity is $1.2M [t1.liquidity]. You should buy now. Holders are unknown.",
        thesis: [{ text: "Price is known.", facts: ["t1.price"] }],
        risks: [],
      }),
      new Set(["t1.price", "t1.liquidity"]),
    );
    expect(parsed?.summary).toBe("Liquidity is $1.2M. Holders are unknown.");
    expect(parsed?.dropped).toBe(1);
  });

  it("drops summary sentences that state a number without citing a real fact", () => {
    const factIds = new Set(["t1.price", "t1.liquidity", "t2.volume24h"]);
    const parsed = parseModelOutput(
      JSON.stringify({
        summary: [
          "Liquidity is $1.2M [t1.liquidity].",
          "Volume rose 340% in a day.", // number, no citation
          "Holders number 5,210 [t9.holders].", // cites a fact that does not exist
          "Price is $0.02 (t1.price, t2.volume24h).",
          "Holder data is unknown.",
        ].join(" "),
        thesis: [{ text: "Price is known.", facts: ["t1.price"] }],
        risks: [],
      }),
      factIds,
    );
    expect(parsed?.summary).toBe("Liquidity is $1.2M. Price is $0.02. Holder data is unknown.");
    expect(parsed?.dropped).toBe(2);
  });

  it("keeps summary sentences whose digits are not figures (symbols, period labels)", () => {
    const parsed = parseModelOutput(
      JSON.stringify({ summary: "1INCH has no 24h volume data. W3B trades on one pool.", thesis: [{ text: "Price is known.", facts: ["t1.price"] }], risks: [] }),
      ids,
    );
    expect(parsed?.summary).toBe("1INCH has no 24h volume data. W3B trades on one pool.");
    expect(parsed?.dropped).toBe(0);
  });

  it("rejects a run whose only summary sentence is an uncited figure", () => {
    expect(
      parseModelOutput(JSON.stringify({ summary: "Liquidity is $1.2M.", thesis: [{ text: "Price is known.", facts: ["t1.price"] }], risks: [] }), ids),
    ).toBeNull();
  });
});

describe("statesNumber", () => {
  it("finds figures but not digits inside words", () => {
    for (const text of ["Liquidity is $1.2M.", "Up 12% today.", "Rank 5 of 9.", "It holds 2M tokens.", "Price ◎ 0.001."]) {
      expect(statesNumber(text), text).toBe(true);
    }
    for (const text of ["1INCH has no data.", "The 24h change is unknown.", "Web3 tokens.", "Holders are unknown."]) {
      expect(statesNumber(text), text).toBe(false);
    }
  });
});

describe("fact sheet details", () => {
  it("tells tokens with the same symbol apart and keeps price precision", () => {
    const a = { ...TOKENS[0], symbol: "TRUMP", metrics: { ...TOKENS[0].metrics, price: 251.34 } };
    const b = { ...TOKENS[1], symbol: "TRUMP", metrics: { ...TOKENS[1].metrics, price: 0.0000000012 } };
    const sheet = buildFactSheet([a, b]);
    const labels = sheet.facts.filter((fact) => fact.id.endsWith(".price")).map((fact) => fact.label);
    expect(labels).toEqual(["TRUMP (t1) price", "TRUMP (t2) price"]);
    expect(sheet.facts.find((fact) => fact.id === "t1.price")?.value).toBe(251.34);
    expect(sheet.facts.find((fact) => fact.id === "t2.price")?.value).toBe(0.0000000012);
    expect(sheet.facts.find((fact) => fact.id === "t1.score")?.label).toContain("default weights");
  });
});

describe("limits refund and visitor networks", () => {
  it("refunds a run that failed before reaching the model", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    const limiter = new ResearchLimiter({ perVisitorPerHour: 1, perDay: 1, concurrency: 1 }, () => now);
    const slot = limiter.acquire("v");
    if (!("refund" in slot)) throw new Error("expected a slot");
    slot.refund();
    expect(limiter.remaining("v")).toBe(1);
    expect(limiter.acquire("v")).toHaveProperty("release");
  });

  it("groups IPv6 addresses by /64 and leaves IPv4 alone", () => {
    expect(networkOf("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:db8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(networkOf("2001:0db8:0001:0002::1%eth0")).toBe("2001:db8:1:2::/64");
    expect(networkOf("203.0.113.7")).toBe("203.0.113.7");
  });
});
