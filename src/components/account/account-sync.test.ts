import { describe, expect, it } from "vitest";
import { mergeHistories, mergeWatchlists, ownershipOf, reconcileKind } from "@/components/account/account-sync";
import { mergePreferences } from "@/components/providers/preferences-provider";
import { DEFAULT_PREFERENCES } from "@/lib/mock/defaults";
import type { AiResearchRun } from "@/lib/ai/types";
import type { WatchItem } from "@/lib/types";

const item = (tokenId: string, note = ""): WatchItem => ({
  tokenId,
  addedAt: "2026-12-08T10:00:00.000Z",
  alertAbove: null,
  alertBelow: null,
  note,
});

const run = (id: string, createdAt: string) => ({ id, createdAt }) as AiResearchRun;

describe("account sync merges", () => {
  it("keeps the account's entry and adds this browser's extra tokens", () => {
    const merged = mergeWatchlists([item("bonk", "account note")], [item("bonk", "local note"), item("wif")]);
    expect(merged.map((entry) => [entry.tokenId, entry.note])).toEqual([
      ["bonk", "account note"],
      ["wif", ""],
    ]);
  });

  it("unions research runs by id, newest first, at most ten", () => {
    const account = Array.from({ length: 8 }, (_, i) => run(`a${i}`, `2026-12-0${(i % 8) + 1}T00:00:00Z`));
    const local = [run("a0", "2026-12-01T00:00:00Z"), run("l1", "2026-12-09T00:00:00Z"), run("l2", "2026-11-01T00:00:00Z"), run("l3", "2026-11-02T00:00:00Z")];
    const merged = mergeHistories(account, local);
    expect(merged).toHaveLength(10);
    expect(merged[0].id).toBe("l1");
    expect(new Set(merged.map((entry) => entry.id)).size).toBe(10);
    expect(merged.some((entry) => entry.id === "l2")).toBe(false);
  });
});

describe("account sync decisions", () => {
  it("knows whose data this browser holds", () => {
    expect(ownershipOf(null, "u1")).toBe("anonymous");
    expect(ownershipOf("u1", "u1")).toBe("own");
    expect(ownershipOf("u2", "u1")).toBe("foreign");
  });

  it("merges anonymous data once, then lets the account copy win unless this browser has unsaved changes", () => {
    expect(reconcileKind("anonymous", false, true)).toBe("merge");
    // A token removed on another device stays removed here.
    expect(reconcileKind("own", false, true)).toBe("adopt");
    expect(reconcileKind("own", true, true)).toBe("upload");
    expect(reconcileKind("own", false, false)).toBe("upload");
  });

  it("never uploads another account's leftovers", () => {
    expect(reconcileKind("foreign", true, true)).toBe("adopt");
    expect(reconcileKind("foreign", true, false)).toBe("adopt");
  });
});

describe("synced preferences validation", () => {
  it("replaces corrupt fields with defaults and keeps valid ones", () => {
    const merged = mergePreferences({
      currency: "XYZ",
      density: "compact",
      showSparklines: "yes",
      scanner: { sectors: "DeFi", minScore: 500, minLiquidity: 200_000 },
      alerts: { channel: "sms", priceMovePct: Number.NaN },
      ai: { language: "so" },
    });
    expect(merged.currency).toBe("USD");
    expect(merged.density).toBe("compact");
    expect(merged.showSparklines).toBe(DEFAULT_PREFERENCES.showSparklines);
    expect(merged.scanner.sectors).toEqual([]);
    expect(merged.scanner.minScore).toBe(DEFAULT_PREFERENCES.scanner.minScore);
    expect(merged.scanner.minLiquidity).toBe(200_000);
    expect(merged.alerts.channel).toBe("in-app");
    expect(merged.alerts.priceMovePct).toBe(DEFAULT_PREFERENCES.alerts.priceMovePct);
    expect(merged.ai.language).toBe("so");
    expect(mergePreferences({ scanner: { sectors: ["DeFi", "Nope", "DeFi"] } }).scanner.sectors).toEqual(["DeFi"]);
    expect(mergePreferences("junk")).toEqual(DEFAULT_PREFERENCES);
  });

  it("validates whale alert settings field by field", () => {
    const wallet = "9PCDdqnKsWzHvbbYgRjnyR9Jj1iE5pS9xh7LpRHnXnyG";
    const merged = mergePreferences({ alerts: { enabled: true, whales: { enabled: true, minUsd: 7, wallets: [wallet, wallet, "<script>"], tokens: "x", accumulation: true } } });
    expect(merged.alerts.whales).toEqual({ ...DEFAULT_PREFERENCES.alerts.whales, enabled: true, accumulation: true, wallets: [wallet] });
    expect(mergePreferences({}).alerts.whales).toEqual(DEFAULT_PREFERENCES.alerts.whales);
  });
});
