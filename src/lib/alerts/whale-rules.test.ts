import { describe, expect, it } from "vitest";
import { ALERT_EVENT_KINDS } from "@/lib/alerts/schema";
import { ALERT_KINDS } from "@/lib/alerts/rules";
import { DEFAULT_WHALE_ALERTS, MAX_FOLLOWED_WALLETS, usdShort, whaleAlertPrefsFrom } from "@/lib/alerts/whale-prefs";
import {
  ACCUMULATION_EVERY_MS,
  MAX_WHALE_EVENTS_PER_RUN,
  matchWhaleAlerts,
  WHALE_ALERT_KINDS,
  whaleAlertEvent,
  whaleAlertSettingsFrom,
  type AlertTokenInfo,
  type AlertTrade,
  type MatchInput,
  type WhaleAlertSettings,
} from "@/lib/alerts/whale-rules";

/** Invented addresses and trades only. */

const NOW = Date.UTC(2026, 11, 15, 12);
const MINUTE = 60_000;
const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const MINT_B = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const MINT_C = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
const W1 = "9PCDdqnKsWzHvbbYgRjnyR9Jj1iE5pS9xh7LpRHnXnyG";
const W2 = "HKkLxw2aTnpQ8sUwD3fnBv6VYGqJxMcJ3K7dMeWbR6R";
const W3 = "3Bp9hYz4kSxQwTnVfGd8RcMjL2aEuN7tPqHvXyZ5mWk";
const W4 = "5tYhG8kPqRsWxZ2cVbN3mJ4dLfE6uA7nHg9iKoQwXyz";

const TOKENS = new Map<string, AlertTokenInfo>([
  [MINT, { slug: "bonk", symbol: "BONK" }],
  [MINT_B, { slug: MINT_B, symbol: "BEE" }],
  [MINT_C, { slug: "jupiter", symbol: "JUP" }],
]);

let nextId = 0;
function trade(mint: string, wallet: string | null, side: "buy" | "sell", volumeUsd: number, minutesAgo: number, id?: string): AlertTrade {
  nextId += 1;
  return { id: id ?? `${mint}:t${nextId}`, mint, wallet, side, volumeUsd, priceUsd: 2, at: NOW - minutesAgo * MINUTE };
}

function settings(partial: Partial<WhaleAlertSettings> = {}): WhaleAlertSettings {
  return { minUsd: 50_000, watchlist: true, accumulation: false, wallets: new Set([W1]), tokens: new Set([MINT_B]), ...partial };
}

function input(partial: Partial<MatchInput>): MatchInput {
  return { fresh: [], recent: [], settings: settings(), watchIds: new Set(["bonk"]), tokens: TOKENS, lastAccumulation: new Map(), now: NOW, ...partial };
}

describe("whale alert preferences", () => {
  it("validates every field and falls back to the defaults", () => {
    expect(whaleAlertPrefsFrom(undefined)).toEqual(DEFAULT_WHALE_ALERTS);
    expect(whaleAlertPrefsFrom({ enabled: "yes", minUsd: 12_345, watchlist: 1, accumulation: null, wallets: "x", tokens: {} })).toEqual(DEFAULT_WHALE_ALERTS);
    expect(
      whaleAlertPrefsFrom({ enabled: true, minUsd: 100_000, watchlist: false, accumulation: true, wallets: [W1, W1, "0OIl", 42, W2], tokens: [MINT, "not a mint"] }),
    ).toEqual({ enabled: true, minUsd: 100_000, watchlist: false, accumulation: true, wallets: [W1, W2], tokens: [MINT] });
    const many = Array.from({ length: 80 }, (_, index) => `${W1.slice(0, 40)}${"ABCDEFGHJK"[index % 10]}${"abcdefghij"[Math.floor(index / 10)]}`);
    expect(whaleAlertPrefsFrom({ wallets: many }).wallets).toHaveLength(MAX_FOLLOWED_WALLETS);
  });

  it("writes short dollar amounts", () => {
    expect([999, 10_000, 50_000, 120_400, 1_500_000, 2.5e9].map(usdShort)).toEqual(["$999", "$10K", "$50K", "$120K", "$1.5M", "$2.5B"]);
  });

  it("lists every alert kind in the event table's check", () => {
    expect([...ALERT_EVENT_KINDS].sort()).toEqual([...ALERT_KINDS, ...WHALE_ALERT_KINDS].sort());
  });
});

describe("whaleAlertSettingsFrom", () => {
  it("is null unless alerts and whale alerts are both on and something is chosen", () => {
    expect(whaleAlertSettingsFrom(null)).toBeNull();
    expect(whaleAlertSettingsFrom({ alerts: { enabled: true, whales: { enabled: false, wallets: [W1] } } })).toBeNull();
    expect(whaleAlertSettingsFrom({ alerts: { enabled: false, whales: { enabled: true, wallets: [W1] } } })).toBeNull();
    expect(whaleAlertSettingsFrom({ alerts: { enabled: true, whales: { enabled: true, watchlist: false, accumulation: false } } })).toBeNull();
    const parsed = whaleAlertSettingsFrom({ alerts: { enabled: true, whales: { enabled: true, minUsd: 10_000, watchlist: false, wallets: [W1, "bad"] } } });
    expect(parsed).toMatchObject({ minUsd: 10_000, watchlist: false, accumulation: false });
    expect([...(parsed?.wallets ?? [])]).toEqual([W1]);
  });
});

describe("matchWhaleAlerts", () => {
  it("alerts followed wallets at any whale size and the account's tokens from its minimum, once per trade", () => {
    const fresh = [
      trade(MINT, W1, "buy", 20_000, 10), // followed wallet: below the minimum still counts
      trade(MINT_B, W2, "buy", 60_000, 5, "dup"), // token page choice
      trade(MINT_B, W2, "buy", 60_000, 5, "dup"), // the same trade twice
      trade(MINT_B, W2, "sell", 40_000, 4), // below the minimum
      trade(MINT, W3, "buy", 80_000, 3), // watchlist, by the token's page slug
      trade(MINT_C, W3, "buy", 500_000, 3), // not watched
      trade(MINT_B, W2, "buy", 100_000, 120), // too old when found
      trade(MINT_B, W1, "buy", 70_000, 2), // followed wallet and a chosen token: alerts once, as the wallet
      trade(MINT_B, W4, "buy", 90_000, -60), // an hour in the future: a bad clock
    ];
    const found = matchWhaleAlerts(input({ fresh }));
    expect(found.map((match) => [match.kind, match.kind === "whale_accumulation" ? 0 : match.trade.volumeUsd])).toEqual([
      ["whale_wallet", 70_000],
      ["whale_wallet", 20_000],
      ["whale_token", 80_000],
      ["whale_token", 60_000],
    ]);
    // Watchlist off: only the token page choice and the wallet are left.
    const off = matchWhaleAlerts(input({ fresh, settings: settings({ watchlist: false }) }));
    expect(off.map((match) => match.kind)).toEqual(["whale_wallet", "whale_wallet", "whale_token"]);
  });

  it("matches a watchlist entry by mint too, and keeps at most MAX_WHALE_EVENTS_PER_RUN", () => {
    const fresh = Array.from({ length: MAX_WHALE_EVENTS_PER_RUN + 5 }, (_, index) => trade(MINT_C, W2, "buy", 50_000 + index, 1));
    const found = matchWhaleAlerts(input({ fresh, watchIds: new Set([MINT_C]) }));
    expect(found).toHaveLength(MAX_WHALE_EVENTS_PER_RUN);
    expect(found[0].kind === "whale_token" && found[0].trade.volumeUsd).toBe(50_000 + MAX_WHALE_EVENTS_PER_RUN + 4);
  });

  it("alerts accumulation when 3+ wallets bought the minimum within an hour and buys beat sells 2 to 1", () => {
    const hour = [
      trade(MINT_C, W1, "buy", 60_000, 50),
      trade(MINT_C, W2, "buy", 55_000, 30),
      trade(MINT_C, W4, "sell", 50_000, 20),
      trade(MINT_C, W1, "buy", 90_000, 70), // more than an hour before the newest buy
    ];
    const newest = trade(MINT_C, W3, "buy", 70_000, 5);
    const on = settings({ accumulation: true, watchlist: false, wallets: new Set(), tokens: new Set() });
    const found = matchWhaleAlerts(input({ fresh: [newest], recent: [...hour, newest], settings: on }));
    expect(found).toEqual([{ kind: "whale_accumulation", mint: MINT_C, at: newest.at, buyers: 3, boughtUsd: 185_000, soldUsd: 50_000, minUsd: 50_000 }]);

    // Two qualifying buyers only (one bought less than the minimum).
    const small = [trade(MINT_C, W1, "buy", 60_000, 50), trade(MINT_C, W2, "buy", 40_000, 30), newest];
    expect(matchWhaleAlerts(input({ fresh: [newest], recent: small, settings: on }))).toEqual([]);
    // Sells too large.
    const sold = [...hour, trade(MINT_C, W4, "sell", 50_000, 10), newest];
    expect(matchWhaleAlerts(input({ fresh: [newest], recent: sold, settings: on }))).toEqual([]);
    // Fired for this token 2 hours ago: waits; after 6 hours it may fire again.
    expect(matchWhaleAlerts(input({ fresh: [newest], recent: [...hour, newest], settings: on, lastAccumulation: new Map([[MINT_C, NOW - 2 * 3_600_000]]) }))).toEqual([]);
    expect(
      matchWhaleAlerts(input({ fresh: [newest], recent: [...hour, newest], settings: on, lastAccumulation: new Map([[MINT_C, NOW - ACCUMULATION_EVERY_MS]]) })),
    ).toHaveLength(1);
    // Off: never.
    expect(matchWhaleAlerts(input({ fresh: [newest], recent: [...hour, newest], settings: { ...on, accumulation: false } }))).toEqual([]);
  });
});

describe("whaleAlertEvent", () => {
  it("names the trade, the wallet and its label, and never calls it a signal", () => {
    const buy = trade(MINT, W3, "buy", 80_000, 5);
    const event = whaleAlertEvent({ kind: "whale_token", mint: MINT, trade: buy, minUsd: 50_000 }, TOKENS.get(MINT), "Smart money");
    expect(event).toEqual({
      kind: "whale_token",
      mint: MINT,
      tokenId: "bonk",
      title: "Whale buy · $80K of BONK",
      body: "Wallet 3Bp9…5mWk (Smart money) bought $80K of BONK at 11:55 UTC. A large trade is not a signal.",
      url: "/token/bonk",
      price: 2,
      threshold: 50_000,
      direction: "up",
      tag: `whale:${MINT}`,
    });

    const sell = trade(MINT_B, W1, "sell", 1_250_000, 1);
    expect(whaleAlertEvent({ kind: "whale_wallet", mint: MINT_B, trade: sell, minUsd: 50_000 }, TOKENS.get(MINT_B), null)).toMatchObject({
      title: "Followed wallet sold BEE · $1.3M",
      body: "Wallet 9PCD…XnyG sold $1.3M of BEE at 11:59 UTC. A large trade is not a signal.",
      url: `/whales/wallet/${W1}`,
      direction: "down",
      threshold: null,
      tag: `whale-wallet:${W1}`,
    });

    const accumulation = whaleAlertEvent(
      { kind: "whale_accumulation", mint: MINT_C, at: NOW - 5 * MINUTE, buyers: 4, boughtUsd: 620_000, soldUsd: 90_000, minUsd: 50_000 },
      TOKENS.get(MINT_C),
      null,
    );
    expect(accumulation).toMatchObject({ title: "JUP: 4 wallets bought $50K+ within an hour", url: "/token/jupiter", direction: "up", tag: `whale-acc:${MINT_C}` });
    expect(accumulation.body).toBe("4 different wallets each bought $50K or more of JUP in the hour to 11:55 UTC ($620K bought, $90K sold in whale trades). Not a signal.");
  });

  it("cleans symbols and falls back to the mint for an unknown token", () => {
    const buy = trade(MINT, W3, "buy", 80_000, 5);
    const unknown = whaleAlertEvent({ kind: "whale_token", mint: MINT, trade: buy, minUsd: 50_000 }, undefined, null);
    expect(unknown).toMatchObject({ title: "Whale buy · $80K of DezX…B263", url: `/token/${MINT}`, tokenId: MINT });
    const marked = whaleAlertEvent({ kind: "whale_token", mint: MINT, trade: buy, minUsd: 50_000 }, { slug: "a/b", symbol: "<b>X\u202e</b>" }, "<i>");
    expect(marked.title).not.toMatch(/[<>\u202e]/);
    expect(marked.body).not.toMatch(/[<>]/);
    expect(marked.url).toBe("/token/a%2Fb");
  });
});
