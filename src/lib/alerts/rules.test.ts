import { describe, expect, it } from "vitest";
import {
  alertLabel,
  alertSettingsFrom,
  alertTargetsFrom,
  evaluateAlerts,
  formatAlertUsd,
  MOVE_COOLDOWN_MS,
  needsQuote,
  stateKey,
  type AlertSettings,
  type AlertState,
  type AlertTarget,
  type EvaluateResult,
  type Quote,
} from "@/lib/alerts/rules";

const T0 = Date.UTC(2026, 11, 8, 12);
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const PRICE_ONLY: AlertSettings = { enabled: true, priceMovePct: 0 };
const MOVES: AlertSettings = { enabled: true, priceMovePct: 15 };

function target(partial: Partial<AlertTarget> = {}): AlertTarget {
  return { tokenId: "bonk", alertAbove: null, alertBelow: null, symbol: "BONK", ...partial };
}

/** Evaluates once and applies the state changes the way the store does. */
function makeRunner(items: AlertTarget[], settings: AlertSettings) {
  const state = new Map<string, AlertState>();
  return {
    state,
    run(quote: Quote | null, now: number, override: Partial<{ items: AlertTarget[]; settings: AlertSettings }> = {}): EvaluateResult {
      const quotes = new Map<string, Quote>();
      if (quote) for (const item of override.items ?? items) quotes.set(item.tokenId, quote);
      const result = evaluateAlerts({ items: override.items ?? items, quotes, settings: override.settings ?? settings, state, now });
      for (const change of result.changes) {
        const key = stateKey(change.tokenId, change.kind);
        if (change.state) state.set(key, change.state);
        else state.delete(key);
      }
      return result;
    },
  };
}

const price = (value: number | null, change24h: number | null = null): Quote => ({ price: value, change24h });

describe("price_above", () => {
  it("fires once at the threshold, re-arms only below 98% of it, then fires again", () => {
    const runner = makeRunner([target({ alertAbove: 0.000031 })], PRICE_ONLY);
    expect(runner.run(price(0.00003), T0).fired).toEqual([]);

    const first = runner.run(price(0.000031), T0 + 1).fired;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      tokenId: "bonk",
      kind: "price_above",
      title: "BONK is above $0.000031",
      body: "Price $0.000031 reached your alert at $0.000031.",
      url: "/token/bonk",
      price: 0.000031,
      threshold: 0.000031,
      tag: "price_above:bonk",
    });

    expect(runner.run(price(0.000035), T0 + 2).fired).toEqual([]);
    // 0.0000305 is still above 0.98 × threshold (0.00003038): stays disarmed.
    expect(runner.run(price(0.0000305), T0 + 3).fired).toEqual([]);
    expect(runner.state.get(stateKey("bonk", "price_above"))?.armed).toBe(false);
    // Clearly back below: re-armed, no alert.
    expect(runner.run(price(0.00003), T0 + 4).fired).toEqual([]);
    expect(runner.state.get(stateKey("bonk", "price_above"))?.armed).toBe(true);
    expect(runner.run(price(0.000032), T0 + 5).fired.map((alert) => alert.kind)).toEqual(["price_above"]);
  });

  it("starts fresh when the threshold changes", () => {
    const runner = makeRunner([target({ alertAbove: 1 })], PRICE_ONLY);
    expect(runner.run(price(1.5), T0).fired).toHaveLength(1);
    expect(runner.run(price(1.5), T0 + 1).fired).toHaveLength(0);
    const raised = runner.run(price(1.5), T0 + 2, { items: [target({ alertAbove: 1.2 })] });
    expect(raised.fired.map((alert) => alert.title)).toEqual(["BONK is above $1.20"]);
  });

  it("forgets the state when the threshold is cleared", () => {
    const runner = makeRunner([target({ alertAbove: 1 })], PRICE_ONLY);
    runner.run(price(2), T0);
    expect(runner.state.size).toBe(1);
    const cleared = runner.run(price(2), T0 + 1, { items: [target({ alertAbove: null })] });
    expect(cleared.changes).toEqual([{ tokenId: "bonk", kind: "price_above", state: null }]);
    expect(runner.state.size).toBe(0);
  });
});

describe("price_below", () => {
  it("mirrors price_above with re-arming above 102% of the threshold", () => {
    const runner = makeRunner([target({ alertBelow: 0.5 })], PRICE_ONLY);
    expect(runner.run(price(0.6), T0).fired).toEqual([]);
    const fired = runner.run(price(0.5), T0 + 1).fired;
    expect(fired.map((alert) => [alert.kind, alert.title])).toEqual([["price_below", "BONK is below $0.50"]]);
    expect(runner.run(price(0.4), T0 + 2).fired).toEqual([]);
    expect(runner.run(price(0.505), T0 + 3).fired).toEqual([]);
    expect(runner.state.get(stateKey("bonk", "price_below"))?.armed).toBe(false);
    expect(runner.run(price(0.52), T0 + 4).fired).toEqual([]);
    expect(runner.state.get(stateKey("bonk", "price_below"))?.armed).toBe(true);
    expect(runner.run(price(0.49), T0 + 5).fired).toHaveLength(1);
  });
});

describe("move_24h", () => {
  it("fires on a big 24h move, at most once per 12 hours, re-arming below 80% of the setting", () => {
    const runner = makeRunner([target()], MOVES);
    expect(runner.run(price(1, 10), T0).fired).toEqual([]);
    const fired = runner.run(price(1.2, 18.24), T0 + 1).fired;
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ kind: "move_24h", title: "BONK moved +18.2% in 24h", threshold: 15, price: 1.2 });
    expect(fired[0].body).toBe("Price now $1.20. Your move alert is set at 15.0%.");

    // Still a big move: disarmed.
    expect(runner.run(price(1.2, 19), T0 + 60_000).fired).toEqual([]);
    // Calmer (below 12%): re-armed, but the 12-hour cooldown still holds.
    expect(runner.run(price(1.1, 11), T0 + 3_600_000).fired).toEqual([]);
    expect(runner.run(price(1.25, 20), T0 + 2 * 3_600_000).fired).toEqual([]);
    const later = runner.run(price(0.8, -16), T0 + 1 + MOVE_COOLDOWN_MS).fired;
    expect(later.map((alert) => alert.title)).toEqual(["BONK moved −16.0% in 24h"]);
  });

  it("is off when priceMovePct is 0 and skipped when the 24h change is unknown", () => {
    expect(makeRunner([target()], PRICE_ONLY).run(price(1, 90), T0).fired).toEqual([]);
    const runner = makeRunner([target({ alertAbove: 0.9 })], MOVES);
    const result = runner.run(price(1, null), T0);
    expect(result.fired.map((alert) => alert.kind)).toEqual(["price_above"]);
    expect(runner.state.has(stateKey("bonk", "move_24h"))).toBe(false);
  });
});

describe("never alerting on missing data or when disabled", () => {
  it("fires nothing and changes nothing when alerts are disabled", () => {
    const runner = makeRunner([target({ alertAbove: 1, alertBelow: 5 })], { enabled: false, priceMovePct: 15 });
    const result = runner.run(price(2, 50), T0);
    expect(result).toEqual({ fired: [], changes: [] });
  });

  it("treats an unknown price as unknown, never as 0", () => {
    const runner = makeRunner([target({ alertBelow: 0.5 })], MOVES);
    expect(runner.run(price(null, -90), T0)).toEqual({ fired: [], changes: [] });
    expect(runner.run(null, T0)).toEqual({ fired: [], changes: [] });
    expect(runner.run(price(0, -90), T0)).toEqual({ fired: [], changes: [] });
    expect(runner.run(price(Number.NaN, -90), T0)).toEqual({ fired: [], changes: [] });
  });

  it("keeps the saved state while the price is unknown", () => {
    const runner = makeRunner([target({ alertAbove: 1 })], PRICE_ONLY);
    runner.run(price(2), T0);
    const before = runner.state.get(stateKey("bonk", "price_above"));
    expect(runner.run(price(null), T0 + 1).changes).toEqual([]);
    expect(runner.state.get(stateKey("bonk", "price_above"))).toEqual(before);
  });
});

describe("parsing synced data", () => {
  it("reads alert settings with the app defaults for anything missing or invalid", () => {
    expect(alertSettingsFrom(null)).toEqual({ enabled: true, priceMovePct: 15 });
    expect(alertSettingsFrom({ alerts: { enabled: false, priceMovePct: 7.5 } })).toEqual({ enabled: false, priceMovePct: 7.5 });
    expect(alertSettingsFrom({ alerts: { enabled: "no", priceMovePct: -1 } })).toEqual({ enabled: true, priceMovePct: 15 });
    expect(alertSettingsFrom({ alerts: { priceMovePct: 0 } }).priceMovePct).toBe(0);
  });

  it("keeps only usable, unique watch items with positive thresholds", () => {
    const targets = alertTargetsFrom([
      { tokenId: "bonk", alertAbove: 0.00004, alertBelow: "1", symbol: "BONK" },
      { tokenId: "bonk", alertAbove: 1 },
      { tokenId: MINT, alertAbove: 0, alertBelow: Number.POSITIVE_INFINITY, symbol: 42 },
      { tokenId: "Not A Coin!" },
      { tokenId: "../../admin" },
      { tokenId: "" },
      "bonk",
      null,
    ]);
    expect(targets).toEqual([
      { tokenId: "bonk", alertAbove: 0.00004, alertBelow: null, symbol: "BONK" },
      { tokenId: MINT, alertAbove: null, alertBelow: null, symbol: null },
    ]);
    expect(alertTargetsFrom({ not: "a list" })).toEqual([]);
  });

  it("only asks for a quote when something can fire", () => {
    expect(needsQuote(target(), PRICE_ONLY)).toBe(false);
    expect(needsQuote(target(), MOVES)).toBe(true);
    expect(needsQuote(target({ alertBelow: 1 }), PRICE_ONLY)).toBe(true);
    expect(needsQuote(target({ alertBelow: 1 }), { enabled: false, priceMovePct: 15 })).toBe(false);
  });
});

describe("notification text", () => {
  it("cleans the saved symbol and falls back to a short token id", () => {
    const rlo = String.fromCharCode(0x202e);
    const zwsp = String.fromCharCode(0x200b);
    expect(alertLabel({ tokenId: "bonk", symbol: `<b>${rlo}BO${zwsp}NK</b>` })).toBe("b BO NK/b");
    expect(alertLabel({ tokenId: "bonk", symbol: "AVERYLONGSYMBOLNAME" })).toBe("AVERYLONGSYM");
    expect(alertLabel({ tokenId: MINT, symbol: "   " })).toBe("DezX…B263");
    expect(alertLabel({ tokenId: "jupiter-exchange-solana", symbol: null })).toBe("jupiter-exchange-solana");
  });

  it("formats USD with enough precision to see the crossing", () => {
    expect(formatAlertUsd(0.000031)).toBe("$0.000031");
    expect(formatAlertUsd(0.0000315)).toBe("$0.0000315");
    expect(formatAlertUsd(0.5)).toBe("$0.50");
    expect(formatAlertUsd(0.12345678)).toBe("$0.1235");
    expect(formatAlertUsd(1.23456)).toBe("$1.2346");
    expect(formatAlertUsd(1234.5)).toBe("$1,234.50");
    expect(formatAlertUsd(1e-12)).toBe("$0.000000000001");
  });

  it("uses the mint's short form in titles when no symbol was saved", () => {
    const runner = makeRunner([{ tokenId: MINT, alertAbove: 2, alertBelow: null }], PRICE_ONLY);
    const [alert] = runner.run(price(2.5), T0).fired;
    expect(alert.title).toBe("DezX…B263 is above $2.00");
    expect(alert.url).toBe(`/token/${MINT}`);
  });
});
