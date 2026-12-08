// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { CommandPalette } from "@/components/layout/command-palette";
import type { PaletteToken } from "@/lib/types";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

afterEach(() => {
  cleanup();
  push.mockReset();
  vi.unstubAllGlobals();
});

const TOKENS: PaletteToken[] = [
  {
    id: "tok-1",
    slug: "zeta-test",
    symbol: "ZETA",
    name: "Zeta Test Token",
    sector: "DeFi",
    accent: "#888888",
    mint: "ZetaMint1111111111111111111111111111111111",
    change24h: 1.5,
  },
];

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open palette
      </button>
      <button type="button">Elsewhere</button>
      {open ? <CommandPalette onClose={() => setOpen(false)} tokens={TOKENS} /> : null}
    </>
  );
}

async function openPalette() {
  render(<Harness />);
  const opener = screen.getByRole("button", { name: "Open palette" });
  opener.focus();
  fireEvent.click(opener);
  const input = screen.getByRole("combobox", { name: "Search tokens, pages and sectors" });
  await waitFor(() => expect(document.activeElement).toBe(input));
  return { opener, input };
}

describe("CommandPalette", () => {
  it("is a modal dialog whose combobox points at the highlighted option", async () => {
    const { input } = await openPalette();
    const dialog = screen.getByRole("dialog", { name: "Command palette" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");

    const listbox = screen.getByRole("listbox");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.getAttribute("aria-controls")).toBe(listbox.id);

    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThan(1);
    expect(options.every((option) => option.tabIndex === -1)).toBe(true);
    expect(input.getAttribute("aria-activedescendant")).toBe(options[0].id);
    expect(options[0].getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);
    expect(options[1].getAttribute("aria-selected")).toBe("true");
    expect(options[0].getAttribute("aria-selected")).toBe("false");
  });

  it("keeps Tab focus inside the dialog", async () => {
    const { input } = await openPalette();
    expect(fireEvent.keyDown(input, { key: "Tab" })).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(fireEvent.keyDown(input, { key: "Tab", shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(input);
    // Focus that escaped (e.g. by a click outside) is pulled back in.
    act(() => screen.getByRole("button", { name: "Elsewhere", hidden: true }).focus());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Tab" });
    expect(document.activeElement).toBe(input);
  });

  it("closes on Escape and returns focus to the opener", async () => {
    const { opener, input } = await openPalette();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("opens the highlighted result with Enter", async () => {
    const { input } = await openPalette();
    fireEvent.change(input, { target: { value: "zeta" } });
    const option = screen.getByRole("option", { name: /ZETA/ });
    expect(input.getAttribute("aria-activedescendant")).toBe(option.id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/token/zeta-test");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("loads the token list on first open, for the page's data source", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ tokens: TOKENS }), { status: 200, headers: { "content-type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<CommandPalette onClose={() => {}} source="mock" />);
    const input = screen.getByRole("combobox", { name: "Search tokens, pages and sectors" });
    fireEvent.change(input, { target: { value: "zeta" } });
    expect(await screen.findByRole("option", { name: /ZETA/ })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]).toEqual(["/api/palette?source=mock", expect.anything()]);
  });

  it("keeps page navigation and says so when token search is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "unavailable" }), { status: 503 })),
    );
    render(<CommandPalette onClose={() => {}} source="coingecko" />);
    const input = screen.getByRole("combobox", { name: "Search tokens, pages and sectors" });
    fireEvent.change(input, { target: { value: "set" } });
    expect(await screen.findByText("Token search is unavailable right now. Try again shortly.")).toBeTruthy();
    expect(screen.getByRole("option", { name: /Settings/ })).toBeTruthy();
  });

  it("collapses the listbox when nothing matches", async () => {
    const { input } = await openPalette();
    fireEvent.change(input, { target: { value: "no-such-thing" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input.getAttribute("aria-expanded")).toBe("false");
    expect(input.hasAttribute("aria-controls")).toBe(false);
    expect(input.hasAttribute("aria-activedescendant")).toBe(false);
  });
});
