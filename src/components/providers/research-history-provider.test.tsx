// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { makeRun } from "@/components/research/test-fixtures";

const KEY = "ltsai.research.v1";

/** A fresh copy of the module per test: the store keeps module-level state. */
async function loadModule() {
  vi.resetModules();
  return import("@/components/providers/research-history-provider");
}

async function mount() {
  const { ResearchHistoryProvider, useResearchHistory } = await loadModule();
  let counter = 0;
  function Probe() {
    const { runs, add, clear } = useResearchHistory();
    return (
      <>
        <p data-testid="ids">{runs.map((run) => run.id).join(",")}</p>
        <button type="button" onClick={() => add(makeRun({ id: `n${(counter += 1)}` }))}>
          add
        </button>
        <button type="button" onClick={clear}>
          clear
        </button>
      </>
    );
  }
  render(
    <ResearchHistoryProvider>
      <Probe />
    </ResearchHistoryProvider>,
  );
  return {
    ids: () => screen.getByTestId("ids").textContent,
    add: () => fireEvent.click(screen.getByRole("button", { name: "add" })),
    clear: () => fireEvent.click(screen.getByRole("button", { name: "clear" })),
  };
}

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("ResearchHistoryProvider", () => {
  it("reads saved runs and drops malformed entries", async () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify([makeRun({ id: "a" }), { id: "bad", summary: 3 }, "junk", makeRun({ id: "b" })]),
    );
    const view = await mount();
    expect(view.ids()).toBe("a,b");
  });

  it("starts empty on corrupt storage and saves new runs newest first", async () => {
    window.localStorage.setItem(KEY, "{oops");
    const view = await mount();
    expect(view.ids()).toBe("");
    view.add();
    view.add();
    expect(view.ids()).toBe("n2,n1");
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as Array<{ id: string }>;
    expect(saved.map((run) => run.id)).toEqual(["n2", "n1"]);
  });

  it("keeps only the last 10 runs", async () => {
    const view = await mount();
    for (let index = 0; index < 12; index += 1) view.add();
    expect(view.ids()?.split(",")).toEqual(["n12", "n11", "n10", "n9", "n8", "n7", "n6", "n5", "n4", "n3"]);
    expect((JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown[]).length).toBe(10);
  });

  it("clears the history and its storage key", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([makeRun({ id: "a" })]));
    const view = await mount();
    view.clear();
    expect(view.ids()).toBe("");
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("follows changes made in another tab", async () => {
    const view = await mount();
    const next = JSON.stringify([makeRun({ id: "other-tab" })]);
    window.localStorage.setItem(KEY, next);
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: next }));
    });
    expect(view.ids()).toBe("other-tab");
  });

  it("renders no saved runs on the server, so hydration never mismatches", async () => {
    window.localStorage.setItem(KEY, JSON.stringify([makeRun({ id: "a" })]));
    const { ResearchHistoryProvider, useResearchHistory } = await loadModule();
    function Probe() {
      const { runs } = useResearchHistory();
      return <p>{`runs:${runs.length}`}</p>;
    }
    const html = renderToString(
      <ResearchHistoryProvider>
        <Probe />
      </ResearchHistoryProvider>,
    );
    expect(html).toContain("runs:0");
  });
});
