// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ResearchComposer, type RunFeedback } from "@/components/research/research-composer";
import { EMPTY_PREFILL, type ResearchPrefill } from "@/components/research/composer-logic";
import { PICKER_TOKENS } from "@/components/research/test-fixtures";
import type { AiLanguage } from "@/lib/ai/types";

afterEach(cleanup);

function setup({
  prefill = EMPTY_PREFILL,
  running = null,
  remaining = null,
  feedback = null,
  defaultLanguage = "en",
}: {
  prefill?: ResearchPrefill;
  running?: { startedAt: number } | null;
  remaining?: number | null;
  feedback?: RunFeedback | null;
  defaultLanguage?: AiLanguage;
} = {}) {
  const onRun = vi.fn();
  const onCancel = vi.fn();
  render(
    <ResearchComposer
      tokens={PICKER_TOKENS}
      prefill={prefill}
      defaultLanguage={defaultLanguage}
      running={running}
      remaining={remaining}
      feedback={feedback}
      onRun={onRun}
      onCancel={onCancel}
    />,
  );
  return { onRun, onCancel };
}

const runButton = () => screen.getByRole("button", { name: /Run research|Running/ });
const picker = () => screen.getByRole("combobox", { name: "Tokens" });

function pick(query: string) {
  fireEvent.focus(picker());
  fireEvent.change(picker(), { target: { value: query } });
  fireEvent.keyDown(picker(), { key: "Enter" });
}

describe("ResearchComposer", () => {
  it("starts from the URL prefill and runs with the chosen inputs", () => {
    const { onRun } = setup({ prefill: { template: "risk_review", tokenIds: ["zeta-test"], unmatched: [{ id: "gone-coin", reason: "not_found" }] } });
    expect(screen.getByRole("radio", { name: "Risk review" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: "Remove ZETA" })).toBeTruthy();
    expect(screen.getByText(/No token found for gone-coin/)).toBeTruthy();

    fireEvent.change(screen.getByRole("textbox", { name: "Question (optional)" }), { target: { value: "  Is depth enough?  " } });
    fireEvent.click(screen.getByRole("radio", { name: "Soomaali" }));
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenCalledWith({
      template: "risk_review",
      tokenIds: ["zeta-test"],
      question: "Is depth enough?",
      language: "so",
    });
  });

  it("enforces the template's token count", () => {
    const { onRun } = setup({ prefill: { template: "compare", tokenIds: ["zeta-test"], unmatched: [] } });
    expect(runButton()).toHaveProperty("disabled", true);
    expect(screen.getByText("Pick at least 2 tokens (1 selected).")).toBeTruthy();

    pick("omg");
    expect(screen.getByRole("button", { name: "Remove OMG" })).toBeTruthy();
    expect(runButton()).toHaveProperty("disabled", false);

    // Switching to a single-token template keeps the picks but blocks the run until one is removed.
    fireEvent.click(screen.getByRole("radio", { name: "Explain 24h move" }));
    expect(runButton()).toHaveProperty("disabled", true);
    expect(screen.getByText("Explain 24h move takes 1 token: remove 1.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove ZETA" }));
    fireEvent.click(runButton());
    expect(onRun).toHaveBeenCalledWith({ template: "move_24h", tokenIds: ["omega-coin"], language: "en" });
  });

  it("searches by symbol, name or id and never submits from the search box", () => {
    const { onRun } = setup();
    fireEvent.focus(picker());
    fireEvent.change(picker(), { target: { value: "finance" } });
    expect(screen.getByRole("option", { name: /ALF/ })).toBeTruthy();
    fireEvent.change(picker(), { target: { value: "no-such-token" } });
    expect(screen.getByText("No tracked token matches “no-such-token”.")).toBeTruthy();
    fireEvent.keyDown(picker(), { key: "Enter" });
    expect(onRun).not.toHaveBeenCalled();

    // A single-token template swaps the pick instead of adding a second one.
    pick("zeta-test");
    pick("omega");
    expect(screen.queryByRole("button", { name: "Remove ZETA" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove OMG" })).toBeTruthy();
  });

  it("counts question characters and uses the saved default language", () => {
    setup({ defaultLanguage: "so" });
    expect(screen.getByRole("radio", { name: "Soomaali" }).getAttribute("aria-checked")).toBe("true");
    const question = screen.getByRole("textbox", { name: "Question (optional)" });
    expect(question.getAttribute("maxlength")).toBe("200");
    fireEvent.change(question, { target: { value: "abc" } });
    expect(screen.getByText("3/200")).toBeTruthy();
  });

  it("shows elapsed time and a cancel button while running", () => {
    const { onCancel } = setup({ running: { startedAt: Date.now() }, prefill: { template: "risk_review", tokenIds: ["zeta-test"], unmatched: [] } });
    expect(runButton()).toHaveProperty("disabled", true);
    // The live status stays static; the ticking counter is hidden from screen readers.
    expect(screen.getByRole("status").textContent).toBe("Working");
    expect(screen.getByText(/^\d+s$/).closest('[aria-hidden="true"]')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel run" }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("shows the server's error with a retry time and the runs left", () => {
    setup({
      remaining: 0,
      feedback: { tone: "error", message: "You have used this hour's research runs.", retryAfterSeconds: 1500 },
    });
    expect(screen.getByRole("alert").textContent).toBe("You have used this hour's research runs. — try again in ~25 min.");
    expect(screen.getByText(/runs left this hour/).textContent).toBe("0 runs left this hour");
  });
});
