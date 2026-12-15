import { describe, expect, it } from "vitest";
import {
  BOT_TRADES_PER_DAY,
  isProfitable,
  LABEL_GLOSSARY,
  MISSING_LABELS_NOTE,
  walletLabels,
  type WalletFacts,
  type WalletTradeFact,
  type WalletTraderFact,
} from "@/lib/whale-labels";

const NOW = Date.UTC(2026, 11, 15, 12);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MINT_A = "A".repeat(44);
const MINT_B = "B".repeat(44);

function facts(partial: Partial<WalletFacts> = {}): WalletFacts {
  return { trades: [], traders: [], holders: [], firstTxAt: null, ...partial };
}

function trade(volumeUsd: number, at: number, side: WalletTradeFact["side"] = "buy", mint = MINT_A): WalletTradeFact {
  return { mint, side, volumeUsd, at };
}

function trader(symbol: string, realizedPnl: number | null, extra: Partial<WalletTraderFact> = {}): WalletTraderFact {
  return { mint: `${symbol}`.padEnd(44, "x"), symbol, realizedPnl, unrealizedPnl: null, name: null, label: null, ...extra };
}

const kinds = (labels: ReturnType<typeof walletLabels>) => labels.map((label) => label.kind);

describe("walletLabels", () => {
  it("gives no label without facts", () => {
    expect(walletLabels(facts(), NOW)).toEqual([]);
  });

  it("names an address the market data knows, first", () => {
    const labels = walletLabels(facts({ traders: [trader("JUP", 5, { label: "  Big\n Exchange " })] }), NOW);
    expect(labels[0]).toEqual({ kind: "entity", text: "Big Exchange", reason: 'The market data names this address "Big Exchange".' });
    const long = walletLabels(facts({ holders: [{ mint: MINT_A, symbol: "JUP", percentage: null, label: "x".repeat(50) }] }), NOW);
    expect(long[0].text).toHaveLength(32);
    expect(long[0].text.endsWith("…")).toBe(true);
  });

  it("calls a wallet smart money for profit in two followed tokens, or a large one in one", () => {
    const two = walletLabels(facts({ traders: [trader("JUP", 12_000), trader("BONK", 30_000), trader("WIF", 2_000)] }), NOW);
    expect(two).toEqual([
      { kind: "smart", text: "Smart money", reason: "Realized profit of at least $10K in 2 followed tokens (BONK, JUP), $42K in all." },
    ]);
    const one = walletLabels(facts({ traders: [trader("JUP", 1_250_000)] }), NOW);
    expect(one).toEqual([{ kind: "smart", text: "Smart money", reason: "Realized profit of $1.25M in JUP." }]);
    const profitable = walletLabels(facts({ traders: [trader("JUP", 15_000), trader("BONK", null)] }), NOW);
    expect(profitable).toEqual([{ kind: "profitable", text: "Profitable trader", reason: "Realized profit of $15K in JUP." }]);
    // Losses and small gains give nothing.
    expect(walletLabels(facts({ traders: [trader("JUP", -50_000), trader("BONK", 9_999)] }), NOW)).toEqual([]);
  });

  it("lists at most three tokens in a reason", () => {
    const many = ["A1", "B2", "C3", "D4", "E5"].map((symbol, index) => trader(symbol, 20_000 + index));
    expect(walletLabels(facts({ traders: many }), NOW)[0].reason).toContain("(E5, D4, C3 and 2 more)");
  });

  it("calls a wallet a whale for one $100K trade or $250K in a week", () => {
    expect(walletLabels(facts({ trades: [trade(150_000, NOW - HOUR)] }), NOW)).toEqual([
      { kind: "whale", text: "Whale", reason: "Largest single trade in the last 7 days: $150K." },
    ]);
    const week = [trade(90_000, NOW - 1 * DAY), trade(90_000, NOW - 2 * DAY), trade(90_000, NOW - 3 * DAY, "sell", MINT_B)];
    const labels = walletLabels(facts({ trades: week }), NOW);
    expect(labels[0]).toEqual({ kind: "whale", text: "Whale", reason: "Traded $270K in trades of $10K and more over the last 7 days." });
    // Trades older than 7 days do not count.
    expect(kinds(walletLabels(facts({ trades: [trade(500_000, NOW - 8 * DAY)] }), NOW))).toEqual([]);
  });

  it("calls a wallet new when its first transaction is under 7 days old", () => {
    expect(walletLabels(facts({ firstTxAt: NOW - 3 * HOUR }), NOW)).toEqual([{ kind: "new", text: "New wallet", reason: "First transaction on Solana today." }]);
    expect(walletLabels(facts({ firstTxAt: NOW - DAY - HOUR }), NOW)[0].reason).toBe("First transaction on Solana 1 day ago.");
    expect(walletLabels(facts({ firstTxAt: NOW - 6 * DAY }), NOW)[0].reason).toBe("First transaction on Solana 6 days ago.");
    expect(walletLabels(facts({ firstTxAt: NOW - 7 * DAY }), NOW)).toEqual([]);
    expect(walletLabels(facts({ firstTxAt: NOW + HOUR }), NOW)).toEqual([]);
  });

  it("calls a wallet bot-like for many trades a day or a quick round trip, else a repeat trader", () => {
    const busy = Array.from({ length: BOT_TRADES_PER_DAY }, (_, index) => trade(11_000, NOW - index * 30 * 60_000));
    expect(walletLabels(facts({ trades: busy }), NOW).find((label) => label.kind === "bot")?.reason).toBe(
      "25 trades of $10K and more in the last 24 hours.",
    );
    const roundTrip = [trade(20_000, NOW - 2 * DAY, "buy"), trade(20_000, NOW - 2 * DAY + 4 * 60_000, "sell")];
    expect(walletLabels(facts({ trades: roundTrip }), NOW)).toEqual([
      { kind: "bot", text: "Bot-like", reason: "Bought and sold the same token within 5 minutes." },
    ]);
    // A sell of another token, or ten minutes later, is no round trip.
    const apart = [trade(20_000, NOW - 2 * DAY, "buy"), trade(20_000, NOW - 2 * DAY + 10 * 60_000, "sell"), trade(20_000, NOW - DAY, "sell", MINT_B)];
    expect(walletLabels(facts({ trades: apart }), NOW)).toEqual([
      { kind: "repeat", text: "Repeat trader", reason: "3 trades of $10K and more in the last 7 days, in 2 tokens." },
    ]);
  });

  it("names the largest top-holder position", () => {
    const labels = walletLabels(
      facts({
        holders: [
          { mint: MINT_A, symbol: "JUP", percentage: 1.25, label: null },
          { mint: MINT_B, symbol: "BONK", percentage: 3.5, label: null },
          { mint: "C".repeat(44), symbol: "WIF", percentage: null, label: null },
        ],
      }),
      NOW,
    );
    expect(labels).toEqual([
      { kind: "holder", text: "Top holder", reason: "Holds 3.5% of BONK's supply, among its 40 largest holders (and among the top holders of JUP)." },
    ]);
  });

  it("orders labels from most telling to least", () => {
    const labels = walletLabels(
      facts({
        traders: [trader("JUP", 200_000, { name: "Fund" })],
        trades: [trade(120_000, NOW - HOUR), trade(30_000, NOW - 2 * HOUR), trade(30_000, NOW - 3 * HOUR)],
        holders: [{ mint: MINT_A, symbol: "JUP", percentage: 2, label: null }],
        firstTxAt: NOW - DAY * 2,
      }),
      NOW,
    );
    expect(kinds(labels)).toEqual(["entity", "smart", "whale", "new", "repeat", "holder"]);
  });
});

describe("isProfitable", () => {
  it("needs $10K realized in one token", () => {
    expect(isProfitable([{ realizedPnl: 9_999 }, { realizedPnl: null }])).toBe(false);
    expect(isProfitable([{ realizedPnl: 10_000 }])).toBe(true);
  });
});

describe("label glossary", () => {
  it("explains every label kind once and says which labels are not guessed", () => {
    expect(new Set(LABEL_GLOSSARY.map((entry) => entry.kind)).size).toBe(LABEL_GLOSSARY.length);
    expect(LABEL_GLOSSARY.map((entry) => entry.kind).sort()).toEqual(["bot", "entity", "holder", "new", "profitable", "repeat", "smart", "whale"]);
    expect(LABEL_GLOSSARY.find((entry) => entry.kind === "smart")?.rule).toContain("$10K in 2 or more followed tokens, or $100K in one");
    expect(MISSING_LABELS_NOTE).toMatch(/Sniper, insider and influencer/);
  });
});
