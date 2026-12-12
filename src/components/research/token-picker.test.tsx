// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TokenPicker } from "@/components/research/token-picker";
import { lookupHref } from "@/components/research/composer-logic";
import { PICKER_TOKENS } from "@/components/research/test-fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ZETA_MINT = "ZetaMint9kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eW";
const UNLISTED = "NewMint7kQ3vXwR7pLmN2bYcT5hJ8aF4dS6gH1eWpump";

function setup() {
  const fetchMock = vi.fn(async () =>
    Response.json({ tokens: [{ id: "zeta-test", slug: "zeta-test", symbol: "ZETA", name: "Zeta Test Token", sector: "DeFi", accent: "", mint: ZETA_MINT, change24h: null }] }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const onAdd = vi.fn();
  render(
    <TokenPicker
      tokens={PICKER_TOKENS}
      selected={[]}
      max={1}
      onAdd={onAdd}
      onRemove={() => undefined}
      source="coingecko"
      lookupHref={(address) => lookupHref("risk_review", [], address)}
    />,
  );
  const input = screen.getByRole("combobox");
  const type = async (text: string) => {
    await act(async () => {
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: text } });
    });
  };
  return { fetchMock, onAdd, input, type };
}

describe("TokenPicker address search", () => {
  it("loads mints only when the search looks like an address, then finds the token by it", async () => {
    const { fetchMock, onAdd, input, type } = setup();
    await type("zeta");
    expect(fetchMock).not.toHaveBeenCalled();
    await type(ZETA_MINT);
    expect(fetchMock).toHaveBeenCalledWith("/api/palette?source=coingecko", expect.anything());
    const option = await screen.findByRole("option");
    expect(option.textContent).toContain("ZETA");
    expect(option.textContent).toContain("Zeta…H1eW");
    await act(async () => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(onAdd).toHaveBeenCalledWith("zeta-test");
  });

  it("offers a lookup for a full address no listed token has", async () => {
    const { type } = setup();
    await type(UNLISTED);
    const link = await screen.findByRole("link", { name: "Look up this address →" });
    expect(link.getAttribute("href")).toBe(`/research?template=risk_review&tokens=${UNLISTED}`);
  });
});
