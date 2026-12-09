// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { OnchainCard } from "@/components/market/onchain-card";
import type { LargestAccounts, OnchainMint } from "@/lib/types";

afterEach(cleanup);

const AT = "2026-12-09T10:00:00.000Z";
const ACCOUNT = "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R";

const mint: OnchainMint = {
  address: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
  program: "spl-token",
  mintAuthority: null,
  freezeAuthority: null,
  supplyRaw: "1000",
  decimals: 0,
  supply: 1000,
  warnings: [],
  notes: [],
  slot: 5,
  fetchedAt: AT,
};

const holders: LargestAccounts = {
  accounts: [{ address: ACCOUNT, amount: 250, sharePct: 25 }],
  top10Pct: 25,
  slot: 6,
  fetchedAt: AT,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

describe("OnchainCard", () => {
  it("shows the mint facts at once and streams the largest accounts in when they arrive", async () => {
    const pending = deferred<LargestAccounts | null>();
    await act(async () => {
      render(<OnchainCard mint={mint} holders={pending.promise} />);
    });
    expect(screen.getByText("Mint authority")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("Reading from the Solana blockchain");
    expect(screen.queryByText(/top 10:/)).toBeNull();

    // The card renders inside an async act, so React retries the suspended list once the promise settles.
    await act(async () => pending.resolve(holders));
    expect(await screen.findByText("top 10: 25.00%")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("link", { name: /Token account 1/ }).getAttribute("href")).toBe(`https://solscan.io/account/${ACCOUNT}`);
  });

  it("says so when the largest accounts could not be read", async () => {
    const pending = deferred<LargestAccounts | null>();
    await act(async () => {
      render(<OnchainCard mint={mint} holders={pending.promise} />);
    });
    await act(async () => pending.resolve(null));
    expect(await screen.findByText(/could not be read right now/)).toBeTruthy();
    expect(screen.queryByText(/top 10:/)).toBeNull();
  });

  it("leaves the section out when holders are never read (public endpoint)", () => {
    render(<OnchainCard mint={mint} holders={null} />);
    expect(screen.queryByText("Largest token accounts")).toBeNull();
    expect(screen.queryByText(/could not be read/)).toBeNull();
  });
});
