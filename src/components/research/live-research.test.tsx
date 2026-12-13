// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EMPTY_PREFILL } from "@/components/research/composer-logic";
import { makeRun, PICKER_TOKENS } from "@/components/research/test-fixtures";

/** Stands in for POST /api/research; nothing leaves the test. */
const fetchMock = vi.fn<typeof fetch>();
/** Stands in for GET /api/research/tokens, the picker list loaded after render. */
const listMock = vi.fn<typeof fetch>();

beforeEach(() => {
  window.localStorage.clear();
  fetchMock.mockReset();
  listMock.mockReset();
  listMock.mockImplementation(async () => json({ tokens: PICKER_TOKENS }));
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).startsWith("/api/research/tokens") ? listMock(input, init) : fetchMock(input, init),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

/** Fresh modules per test: the history and preference stores keep module-level state. */
async function renderLive(available = true) {
  vi.resetModules();
  const { PreferencesProvider } = await import("@/components/providers/preferences-provider");
  const { LiveResearch } = await import("@/components/research/live-research");
  render(
    <PreferencesProvider>
      <LiveResearch
        availability={{ available, model: "test-model-1", reason: available ? null : "No AI provider key is configured on the server." }}
        tokens={available ? PICKER_TOKENS.slice(0, 1) : []}
        prefill={available ? { template: "risk_review", tokenIds: ["zeta-test"], unmatched: [] } : EMPTY_PREFILL}
      />
    </PreferencesProvider>,
  );
}

describe("LiveResearch", () => {
  it("posts the request as same-origin JSON and shows the run with the runs left", async () => {
    fetchMock.mockResolvedValueOnce(json({ run: makeRun({ id: "fresh" }), remainingThisHour: 4 }));
    await renderLive();
    fireEvent.click(screen.getByRole("button", { name: "Run research" }));

    await waitFor(() => expect(screen.getByText("ZETA trades thin pools relative to its volume.")).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/research");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({ template: "risk_review", tokenIds: ["zeta-test"], language: "en" });

    expect(screen.getAllByText(/runs left this hour/)[0].textContent).toBe("4 runs left this hour");
    expect(JSON.parse(window.localStorage.getItem("ltsai.research.v1") ?? "[]")[0].id).toBe("fresh");
  });

  it("shows the server's rate-limit message with when to retry, and no run", async () => {
    fetchMock.mockResolvedValueOnce(
      json({ error: "You have used this hour's research runs.", kind: "rate_limited", retryAfterSeconds: 600 }, 429),
    );
    await renderLive();
    fireEvent.click(screen.getByRole("button", { name: "Run research" }));
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("You have used this hour's research runs. — try again in ~10 min."),
    );
    expect(screen.getByText("No runs yet. Pick a template and tokens above, then run research.")).toBeTruthy();
    expect(window.localStorage.getItem("ltsai.research.v1")).toBeNull();
  });

  it("rejects a malformed answer instead of showing it", async () => {
    fetchMock.mockResolvedValueOnce(json({ run: { ...makeRun(), facts: "everything" }, remainingThisHour: 4 }));
    await renderLive();
    fireEvent.click(screen.getByRole("button", { name: "Run research" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/answer was incomplete/));
    expect(screen.queryByText("ZETA trades thin pools relative to its volume.")).toBeNull();
  });

  it("can cancel a run that is still waiting", async () => {
    fetchMock.mockImplementationOnce(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    await renderLive();
    fireEvent.click(screen.getByRole("button", { name: "Run research" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel run" }));
    await waitFor(() => expect(screen.getByText(/Run cancelled\./)).toBeTruthy());
    expect(screen.getByRole("button", { name: "Run research" })).toHaveProperty("disabled", false);
  });

  it("explains why research is unavailable and still lists saved runs", async () => {
    window.localStorage.setItem("ltsai.research.v1", JSON.stringify([makeRun({ id: "saved" })]));
    await renderLive(false);
    expect(screen.getByText("No AI provider key is configured on the server.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run research" })).toBeNull();
    expect(screen.getByText("ZETA trades thin pools relative to its volume.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete history" }));
    expect(screen.queryByText("ZETA trades thin pools relative to its volume.")).toBeNull();
    expect(window.localStorage.getItem("ltsai.research.v1")).toBeNull();
    // No composer, so no picker list is loaded.
    expect(listMock).not.toHaveBeenCalled();
  });

  it("starts with the preselected token and loads the rest of the picker list after render", async () => {
    let answer: (response: Response) => void = () => undefined;
    listMock.mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)));
    await renderLive();
    expect(screen.getByText("ZETA")).toBeTruthy();
    expect(listMock).toHaveBeenCalledWith("/api/research/tokens?source=coingecko", undefined);

    const search = screen.getByRole("combobox");
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "omega" } });
    expect(screen.getByText("Loading the token list…")).toBeTruthy();

    answer(json({ tokens: PICKER_TOKENS }));
    await waitFor(() => expect(screen.getByRole("option", { name: /OMG/ })).toBeTruthy());
  });

  it("says when the picker list could not load and tries again on request", async () => {
    listMock.mockImplementationOnce(async () => json({ error: "Token search is unavailable right now." }, 503));
    await renderLive();
    const search = screen.getByRole("combobox");
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: "omega" } });
    await waitFor(() => expect(screen.getByText(/Token search could not load right now/)).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("option", { name: /OMG/ })).toBeTruthy());
    expect(listMock).toHaveBeenCalledTimes(2);
  });
});
