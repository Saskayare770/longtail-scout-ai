// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TokenPicker } from "@/components/research/token-picker";
import { loadedLists } from "@/components/layout/palette-tokens";
import { PICKER_TOKENS } from "@/components/research/test-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  loadedLists.clear();
});

const ZETA_MINT = "ZetaMint9kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eW";
const UNLISTED = "NewMint7kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eWpump";
const OTHER_UNLISTED = "BtherMint7kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eW";

function setup({ selected = [] as string[], max = 1 } = {}) {
  const fetchMock = vi.fn(async () =>
    Response.json({
      tokens: [{ id: "zeta-test", slug: "zeta-test", symbol: "ZETA", name: "Zeta Test Token", sector: "DeFi", accent: "", mint: ZETA_MINT, change24h: null }],
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const onAdd = vi.fn();
  render(<TokenPicker tokens={PICKER_TOKENS} selected={selected} max={max} onAdd={onAdd} onRemove={() => undefined} source="coingecko" />);
  const input = screen.getByRole("combobox") as HTMLInputElement;
  const type = async (text: string) => {
    await act(async () => {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: text } });
    });
  };
  const paste = async (text: string) => {
    await act(async () => {
      fireEvent.focus(input);
      fireEvent.paste(input, { clipboardData: { getData: () => text } });
    });
  };
  return { fetchMock, onAdd, input, type, paste };
}

describe("TokenPicker address search", () => {
  it("loads mints only when the search looks like an address, then lists the token it belongs to", async () => {
    const { fetchMock, onAdd, input, type } = setup();
    await type("zeta");
    expect(fetchMock).not.toHaveBeenCalled();
    await type(ZETA_MINT.slice(0, 10));
    expect(fetchMock).toHaveBeenCalledWith("/api/palette?source=coingecko", expect.anything());
    const option = await screen.findByRole("option");
    expect(option.textContent).toContain("ZETA");
    expect(option.textContent).toContain("Zeta…H1eW");
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(onAdd).toHaveBeenCalledWith("zeta-test");
  });

  it("picks a pasted address at once, as the listed token it belongs to", async () => {
    const { onAdd, input, paste } = setup();
    await paste(`  ${ZETA_MINT} `);
    expect(onAdd).toHaveBeenCalledWith("zeta-test");
    expect(input.value).toBe("");
  });

  it("picks a pasted address no listed token has as the address, looked up when the run starts", async () => {
    const { onAdd, paste } = setup();
    await paste(UNLISTED);
    expect(onAdd).toHaveBeenCalledWith(UNLISTED);
  });

  it("picks a typed address when the box is left with it, so it is never left unpicked", async () => {
    const { onAdd, input, type } = setup();
    await type(ZETA_MINT);
    await act(async () => {
      fireEvent.blur(input);
    });
    expect(onAdd).toHaveBeenCalledWith("zeta-test");
  });

  it("shows an unlisted pick short and refuses a second address outside the list", async () => {
    const { onAdd, paste } = setup({ selected: [UNLISTED], max: 5 });
    expect(screen.getByRole("button", { name: "Remove NewM…pump" })).toBeTruthy();
    expect(screen.getByText(/NewM…pump is not in the tracked list/)).toBeTruthy();
    await paste(OTHER_UNLISTED);
    expect(onAdd).not.toHaveBeenCalled();
    expect(screen.getByText(/Only one token outside the tracked list/)).toBeTruthy();
  });
});
