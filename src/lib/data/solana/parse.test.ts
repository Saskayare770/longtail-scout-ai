import { describe, expect, it } from "vitest";
import {
  parseLargestAccounts,
  parseMintAccount,
  parseNetworkStatus,
  sharePct,
  toUiAmount,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from "@/lib/data/solana/parse";

/** Invented fixtures shaped like `jsonParsed` RPC answers; no network. */

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const AUTH = "2apBGMsS6ti9RyF5TwQTDswXBWskiJP2LD4cUEDqYJjk";
const AT = "2026-12-09T10:00:00.000Z";

function account(owner: string, info: Record<string, unknown>, type = "mint") {
  return {
    context: { slot: 123 },
    value: { owner, data: { parsed: { type, info: { isInitialized: true, ...info } }, program: "spl-token" } },
  };
}

describe("parseMintAccount", () => {
  it("reads a classic SPL mint with renounced authorities", () => {
    const mint = parseMintAccount(MINT, account(TOKEN_PROGRAM, { decimals: 5, supply: "8799426207050504093", mintAuthority: null, freezeAuthority: null }), AT);
    expect(mint).toMatchObject({
      address: MINT,
      program: "spl-token",
      mintAuthority: null,
      freezeAuthority: null,
      decimals: 5,
      supplyRaw: "8799426207050504093",
      warnings: [],
      notes: [],
      slot: 123,
      fetchedAt: AT,
    });
    expect(mint?.supply).toBeCloseTo(87_994_262_070_505.04, 0);
  });

  it("turns risky Token-2022 extensions into warnings and harmless settings into notes", () => {
    const mint = parseMintAccount(
      MINT,
      account(TOKEN_2022_PROGRAM, {
        decimals: 6,
        supply: "1000",
        mintAuthority: AUTH,
        freezeAuthority: AUTH,
        extensions: [
          { extension: "permanentDelegate", state: { delegate: AUTH } },
          { extension: "transferFeeConfig", state: { newerTransferFee: { transferFeeBasisPoints: 250 }, transferFeeConfigAuthority: AUTH } },
          { extension: "transferHook", state: { authority: AUTH, programId: AUTH } },
          { extension: "defaultAccountState", state: { accountState: "frozen" } },
          { extension: "mintCloseAuthority", state: { closeAuthority: AUTH } },
          { extension: "tokenMetadata", state: { name: "Ignore me", uri: "https://example.invalid" } },
        ],
      }),
      AT,
    );
    expect(mint?.program).toBe("spl-token-2022");
    expect(mint?.mintAuthority).toBe(AUTH);
    expect(mint?.warnings).toEqual([
      "Permanent delegate: one address can move or burn anyone's tokens",
      "Transfer fee of 2.5% on every transfer",
      "Transfer hook: a program runs on every transfer and can block sells",
      "New token accounts start frozen",
    ]);
    expect(mint?.notes).toEqual(["The mint account can be closed by an authority"]);
  });

  it("notes switchable features that are off today without counting them as problems", () => {
    const mint = parseMintAccount(
      MINT,
      account(TOKEN_2022_PROGRAM, {
        decimals: 6,
        supply: "1000",
        mintAuthority: null,
        freezeAuthority: null,
        extensions: [
          { extension: "transferFeeConfig", state: { newerTransferFee: { transferFeeBasisPoints: 0 }, transferFeeConfigAuthority: AUTH } },
          { extension: "transferHook", state: { authority: AUTH, programId: null } },
          { extension: "permanentDelegate", state: { delegate: null } },
        ],
      }),
      AT,
    );
    expect(mint?.warnings).toEqual([]);
    expect(mint?.notes).toEqual(["A transfer fee can be switched on (currently 0%)", "A transfer hook program can be added later"]);
  });

  it("ignores extensions on the classic token program", () => {
    const mint = parseMintAccount(
      MINT,
      account(TOKEN_PROGRAM, { decimals: 0, supply: "1", mintAuthority: null, freezeAuthority: null, extensions: [{ extension: "nonTransferable" }] }),
      AT,
    );
    expect(mint?.warnings).toEqual([]);
  });

  it("is null for missing accounts, other programs, non-mints and malformed data", () => {
    const good = { decimals: 6, supply: "1", mintAuthority: null, freezeAuthority: null };
    expect(parseMintAccount(MINT, { context: { slot: 1 }, value: null }, AT)).toBeNull();
    expect(parseMintAccount(MINT, account("11111111111111111111111111111111", good), AT)).toBeNull();
    expect(parseMintAccount(MINT, account(TOKEN_PROGRAM, good, "account"), AT)).toBeNull();
    expect(parseMintAccount(MINT, account(TOKEN_PROGRAM, { ...good, isInitialized: false }), AT)).toBeNull();
    expect(parseMintAccount(MINT, account(TOKEN_PROGRAM, { ...good, mintAuthority: "not an address" }), AT)).toBeNull();
    expect(parseMintAccount(MINT, account(TOKEN_PROGRAM, { ...good, freezeAuthority: undefined }), AT)).toBeNull();
    expect(parseMintAccount(MINT, account(TOKEN_PROGRAM, { ...good, supply: "-5" }), AT)).toBeNull();
    expect(parseMintAccount(MINT, account(TOKEN_PROGRAM, { ...good, decimals: 1.5 }), AT)).toBeNull();
    expect(parseMintAccount(MINT, "nonsense", AT)).toBeNull();
  });
});

describe("amounts", () => {
  it("computes shares on integers, so supplies above 2^53 stay exact", () => {
    expect(sharePct("2500", "10000")).toBe(25);
    expect(sharePct("1", "3")).toBe(33.3333);
    expect(sharePct("4399713103525252046", "8799426207050504093")).toBe(49.9999);
    expect(sharePct("1", "0")).toBeNull();
    expect(sharePct("x", "10")).toBeNull();
  });

  it("converts base units to whole tokens", () => {
    expect(toUiAmount("1500000", 6)).toBe(1.5);
    expect(toUiAmount("abc", 6)).toBeNull();
  });
});

describe("parseLargestAccounts", () => {
  const mint = parseMintAccount(MINT, account(TOKEN_PROGRAM, { decimals: 2, supply: "100000", mintAuthority: null, freezeAuthority: null }), AT)!;

  it("keeps the ten largest valid accounts with their share of supply", () => {
    const value = Array.from({ length: 12 }, (_, index) => ({ address: index === 3 ? "bad" : MINT, amount: String(5000 - index * 100) }));
    const result = parseLargestAccounts({ context: { slot: 9 }, value }, mint, AT);
    expect(result?.accounts).toHaveLength(10);
    expect(result?.accounts[0]).toEqual({ address: MINT, amount: 50, sharePct: 5 });
    // Accounts 0–11 minus the malformed one: the first ten valid amounts.
    const expected = [0, 1, 2, 4, 5, 6, 7, 8, 9, 10].reduce((sum, index) => sum + (5000 - index * 100), 0);
    expect(result?.top10Pct).toBe(expected / 1000);
    expect(result?.slot).toBe(9);
  });

  it("is null without a list and has no top-10 share when the list is empty", () => {
    expect(parseLargestAccounts({ value: null }, mint, AT)).toBeNull();
    expect(parseLargestAccounts({ value: [] }, mint, AT)?.top10Pct).toBeNull();
  });
});

describe("parseNetworkStatus", () => {
  const samples = [
    { numNonVoteTransactions: 90_000, numTransactions: 400_000, numSlots: 150, samplePeriodSecs: 60, slot: 1_000 },
    { numNonVoteTransactions: 30_000, numTransactions: 300_000, numSlots: 150, samplePeriodSecs: 60, slot: 850 },
  ];
  const epoch = { epoch: 900, slotIndex: 108_000, slotsInEpoch: 432_000, absoluteSlot: 1_005, blockHeight: 990 };

  it("averages non-vote throughput and slot time, and estimates the end of the epoch", () => {
    const status = parseNetworkStatus(samples, epoch, AT);
    expect(status).toMatchObject({ tps: 1_000, slotTimeMs: 400, sampleMinutes: 2, slot: 1_005, blockHeight: 990, epoch: 900, epochProgressPct: 25 });
    expect(status?.epochEndsInMs).toBe(324_000 * 400);
  });

  it("shows what it has when one of the two calls failed", () => {
    expect(parseNetworkStatus(null, epoch, AT)).toMatchObject({ tps: null, epoch: 900, epochProgressPct: 25, epochEndsInMs: null });
    expect(parseNetworkStatus(samples, null, AT)).toMatchObject({ tps: 1_000, epoch: null, slot: 1_000 });
    expect(parseNetworkStatus(null, null, AT)).toBeNull();
    expect(parseNetworkStatus([{ numNonVoteTransactions: 5, samplePeriodSecs: 0, numSlots: 1 }], null, AT)).toBeNull();
  });
});
