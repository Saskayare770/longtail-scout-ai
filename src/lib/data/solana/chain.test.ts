import { describe, expect, it, vi } from "vitest";
import { createSolanaChain, isMintAddress, LARGEST_TIMEOUT_MS, MINT_LOOKUPS_PER_MINUTE, MINT_TTL_MS, NETWORK_TTL_MS } from "@/lib/data/solana/chain";
import { TOKEN_PROGRAM } from "@/lib/data/solana/parse";
import { SolanaRpcError, type SolanaRpcClient } from "@/lib/data/solana/rpc";
import { withChainRisk } from "@/lib/data/solana/apply";
import { emptyRisk, riskSummary } from "@/lib/data/coingecko/normalize";

/** A fake RPC client; never the network. */

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Test helper: base58 for 32 bytes (no leading zero bytes in the inputs used here). */
function base58(bytes: Uint8Array): string {
  let value = BigInt("0x" + Buffer.from(bytes).toString("hex"));
  let text = "";
  const base = BigInt(58);
  while (value > BigInt(0)) {
    text = ALPHABET[Number(value % base)] + text;
    value /= base;
  }
  return text;
}

const MINT = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const AT = "2026-12-09T10:00:00.000Z";

const mintAnswer = {
  context: { slot: 5 },
  value: {
    owner: TOKEN_PROGRAM,
    data: { parsed: { type: "mint", info: { isInitialized: true, decimals: 0, supply: "100", mintAuthority: null, freezeAuthority: null } } },
  },
};

function fakeRpc(handler: (method: string) => unknown, isPublic = false) {
  const calls: string[] = [];
  const rpc: SolanaRpcClient = {
    isPublic,
    call: vi.fn(async (method: string) => {
      calls.push(method);
      const result = handler(method);
      if (result instanceof Error) throw result;
      return { result, fetchedAt: AT } as never;
    }),
  };
  return { rpc, calls };
}

function setup(handler: (method: string) => unknown, isPublic = false) {
  let now = Date.parse(AT);
  const { rpc, calls } = fakeRpc(handler, isPublic);
  const chain = createSolanaChain(rpc, { now: () => now, log: () => undefined });
  return { chain, calls, rpc, advance: (ms: number) => (now += ms) };
}

describe("isMintAddress", () => {
  it("accepts base58 that decodes to 32 bytes only", () => {
    expect(isMintAddress(MINT)).toBe(true);
    expect(isMintAddress("So11111111111111111111111111111111111111112")).toBe(true);
    expect(isMintAddress("1111111111111111111111111111111")).toBe(false);
    expect(isMintAddress("not-a-mint")).toBe(false);
  });
});

describe("createSolanaChain", () => {
  it("memoizes mint answers, including 'not a mint', and shares concurrent loads", async () => {
    const { chain, calls, advance } = setup(() => mintAnswer);
    const [first, second] = await Promise.all([chain.mint(MINT), chain.mint(MINT)]);
    expect(first?.supply).toBe(100);
    expect(second).toBe(first);
    expect(calls).toEqual(["getAccountInfo"]);
    advance(MINT_TTL_MS + 1);
    await chain.mint(MINT);
    expect(calls).toHaveLength(2);
  });

  it("never sends something that is not a mint address", async () => {
    const { chain, calls } = setup(() => mintAnswer);
    expect(await chain.mint("abc")).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it("pauses a method for a minute after a rate limit and does not remember the failure", async () => {
    let fail = true;
    const { chain, calls, advance } = setup(() => (fail ? new SolanaRpcError("rate_limited", "slow down", 429) : mintAnswer));
    expect(await chain.mint(MINT)).toBeNull();
    fail = false;
    expect(await chain.mint(MINT)).toBeNull();
    expect(calls).toHaveLength(1);
    advance(60_001);
    expect((await chain.mint(MINT))?.address).toBe(MINT);
    expect(calls).toHaveLength(2);
  });

  it("caps new mint lookups per minute", async () => {
    const { chain, calls } = setup(() => ({ context: { slot: 1 }, value: null }));
    const mints = Array.from({ length: MINT_LOOKUPS_PER_MINUTE + 5 }, (_, index) => {
      const bytes = Buffer.alloc(32, 7);
      bytes.writeUInt32BE(index + 1, 28);
      return base58(bytes);
    });
    expect(mints.every(isMintAddress)).toBe(true);
    for (const mint of mints) await chain.mint(mint);
    expect(calls).toHaveLength(MINT_LOOKUPS_PER_MINUTE);
  });

  it("skips the largest-accounts call on the public endpoint", async () => {
    const { chain, calls } = setup(() => mintAnswer, true);
    const mint = await chain.mint(MINT);
    expect(await chain.largestAccounts(mint!)).toBeNull();
    expect(calls).toEqual(["getAccountInfo"]);
    expect(chain.largestAccountsEnabled).toBe(false);
  });

  it("gives the largest-accounts call one long attempt and retries it on the next visit", async () => {
    let fail = true;
    const { chain, rpc, calls } = setup((method) => {
      if (method === "getAccountInfo") return mintAnswer;
      return fail ? new SolanaRpcError("timeout", "slow") : { context: { slot: 6 }, value: [{ address: MINT, amount: "25" }] };
    });
    expect(chain.largestAccountsEnabled).toBe(true);
    const mint = await chain.mint(MINT);
    expect(await chain.largestAccounts(mint!)).toBeNull();
    expect(rpc.call).toHaveBeenLastCalledWith("getTokenLargestAccounts", [MINT, { commitment: "confirmed" }], {
      timeoutMs: LARGEST_TIMEOUT_MS,
      maxRetries: 0,
    });
    fail = false;
    expect((await chain.largestAccounts(mint!))?.accounts).toHaveLength(1);
    expect(calls.filter((method) => method === "getTokenLargestAccounts")).toHaveLength(2);
  });

  it("loads the largest accounts on a dedicated endpoint", async () => {
    const { chain } = setup((method) => (method === "getAccountInfo" ? mintAnswer : { context: { slot: 6 }, value: [{ address: MINT, amount: "25" }] }));
    const mint = await chain.mint(MINT);
    const holders = await chain.largestAccounts(mint!);
    expect(holders?.accounts).toEqual([{ address: MINT, amount: 25, sharePct: 25 }]);
  });

  it("remembers the network status only when both calls answered", async () => {
    let epochFails = true;
    const { chain, calls, advance } = setup((method) => {
      if (method === "getEpochInfo") return epochFails ? new SolanaRpcError("upstream", "down", 503) : { epoch: 1, slotIndex: 1, slotsInEpoch: 4 };
      return [{ numNonVoteTransactions: 600, samplePeriodSecs: 60, numSlots: 150, slot: 9 }];
    });
    expect((await chain.network())?.tps).toBe(10);
    epochFails = false;
    expect((await chain.network())?.epoch).toBe(1);
    expect(calls).toHaveLength(4);
    await chain.network();
    expect(calls).toHaveLength(4);
    advance(NETWORK_TTL_MS + 1);
    await chain.network();
    expect(calls).toHaveLength(6);
  });
});

describe("withChainRisk", () => {
  it("lets the chain decide the authorities and counts Token-2022 warnings as flags", () => {
    const risk = withChainRisk(emptyRisk(), {
      address: MINT,
      program: "spl-token-2022",
      mintAuthority: null,
      freezeAuthority: MINT,
      supplyRaw: "1",
      decimals: 0,
      supply: 1,
      warnings: ["Transfers are paused"],
      notes: [],
      slot: 1,
      fetchedAt: AT,
    });
    expect(risk).toMatchObject({ mintAuthority: "no", freezeAuthority: "yes", honeypot: "unknown" });
    const summary = riskSummary(risk);
    expect(summary.flags).toBe(2);
    expect(summary.reasons).toEqual(["Freeze authority not renounced", "Honeypot check unknown", "Transfers are paused", "Holder concentration unknown"]);
    expect(withChainRisk(emptyRisk(), null)).toEqual(emptyRisk());
  });
});
