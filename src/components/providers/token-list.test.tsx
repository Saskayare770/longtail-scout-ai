// @vitest-environment jsdom
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { TOKENS } from "@/lib/mock/tokens";
import { forList } from "@/lib/data/slim";
import { packList } from "@/lib/data/wire";
import { resetTokenLists, TOKEN_LIST_TTL_MS, useTokenList } from "@/components/providers/token-list";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  resetTokenLists();
});

const listBody = () => JSON.stringify({ packed: packList(forList(TOKENS)) });

function Probe({ name }: { name: string }) {
  const list = useTokenList("mock");
  return (
    <p data-testid={name}>
      {list.tokens ? `${list.tokens.length} tokens` : list.failed ? "failed" : "loading"}
      <button type="button" onClick={list.retry}>
        retry {name}
      </button>
    </p>
  );
}

const flush = () => act(async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
});

describe("the shared token list", () => {
  it("loads once for every page that asks and shares the result", async () => {
    const fetchMock = vi.fn(async () => new Response(listBody(), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <>
        <Probe name="explorer" />
        <Probe name="scanner" />
      </>,
    );
    expect(screen.getByTestId("explorer").textContent).toContain("loading");
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith("/api/tokens?source=mock");
    expect(screen.getByTestId("explorer").textContent).toContain(`${TOKENS.length} tokens`);
    expect(screen.getByTestId("scanner").textContent).toContain(`${TOKENS.length} tokens`);

    // Another page within the minute reuses it without a request.
    cleanup();
    render(<Probe name="overview" />);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("overview").textContent).toContain(`${TOKENS.length} tokens`);
  });

  it("refreshes an old list in the background, showing the old one meanwhile", async () => {
    const fetchMock = vi.fn(async () => new Response(listBody(), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    render(<Probe name="first" />);
    await flush();
    cleanup();

    clock.mockReturnValue(now + TOKEN_LIST_TTL_MS + 1);
    render(<Probe name="later" />);
    expect(screen.getByTestId("later").textContent).toContain(`${TOKENS.length} tokens`);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("says when the list failed and loads it on retry", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "unavailable" }), { status: 503 }))
      .mockResolvedValueOnce(new Response(listBody(), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Probe name="page" />);
    await flush();
    expect(screen.getByTestId("page").textContent).toContain("failed");

    await act(async () => {
      screen.getByRole("button", { name: "retry page" }).click();
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("page").textContent).toContain(`${TOKENS.length} tokens`);
  });
});
