// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MintLine, SharedSymbolBadge } from "@/components/market/token-identity";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const MINT = "MUxEsUKSMACyw5fZf68wxf5FLnZVhtU9CwH8uNNGay1";

function stubClipboard() {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  return writeText;
}

describe("MintLine", () => {
  it("shows the short mint and copies the full one without triggering the row", async () => {
    const writeText = stubClipboard();
    const rowClick = vi.fn();
    render(
      <div onClick={rowClick}>
        <MintLine token={{ mint: MINT, source: "coingecko" }} symbol="MU" />
      </div>,
    );
    expect(screen.getByText("MUxE…Gay1")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy MU mint" }));
    });
    expect(writeText).toHaveBeenCalledWith(MINT);
    expect(rowClick).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toBe("Copied");
  });

  it("warns above the address when it is not the token's own Solana mint, and still copies", async () => {
    const writeText = stubClipboard();
    render(
      <MintLine
        variant="full"
        token={{ mint: "", coingeckoId: "catcoin-eth", otherContract: { chain: "Ethereum", address: "0x1234abcd" } }}
        symbol="CAT"
      />,
    );
    expect(screen.getByRole("note").textContent).toContain("No Solana mint on record; this copies its contract on Ethereum");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy CAT contract" }));
    });
    expect(writeText).toHaveBeenCalledWith("0x1234abcd");
  });

  it("marks a mint the blockchain confirmed", () => {
    render(<MintLine variant="full" token={{ mint: MINT }} symbol="MU" onchainProgram="spl-token-2022" />);
    expect(screen.getByText("✓ on-chain").getAttribute("title")).toContain("Token-2022");
  });
});

describe("SharedSymbolBadge", () => {
  it("shows only when another token shares the symbol", () => {
    const { rerender } = render(<SharedSymbolBadge symbol="PUNCH" count={1} />);
    expect(screen.queryByText("×1")).toBeNull();
    rerender(<SharedSymbolBadge symbol="PUNCH" count={2} />);
    expect(screen.getByLabelText("2 listed tokens use the symbol PUNCH")).toBeTruthy();
  });
});
