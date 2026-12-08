// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { AiRunCard, DISCLAIMER_TEXT } from "@/components/research/run-card";
import { makeRun } from "@/components/research/test-fixtures";

afterEach(cleanup);

describe("AiRunCard", () => {
  it("shows the run header, summary and the fixed disclaimer", () => {
    render(<AiRunCard run={makeRun({ question: "Is the pool deep enough?", cached: true })} />);
    expect(screen.getByRole("heading", { name: /Risk review · ZETA/ })).toBeTruthy();
    expect(screen.getByText("2026-12-08 10:05 UTC")).toBeTruthy();
    expect(screen.getByText("cached")).toBeTruthy();
    expect(screen.getByText("English")).toBeTruthy();
    expect(screen.getByText("Is the pool deep enough?")).toBeTruthy();
    expect(screen.getByText("ZETA trades thin pools relative to its volume.")).toBeTruthy();
    expect(
      screen.getByText("AI interpretation of the data above — not financial advice. Check the facts before acting."),
    ).toBeTruthy();
    expect(screen.getByText(DISCLAIMER_TEXT)).toBeTruthy();
    // No model or provider name anywhere in the card.
    expect(document.body.textContent).not.toMatch(/test-model-1/);
  });

  it("lists claims with chips for their cited facts, unknowns and coverage", () => {
    render(<AiRunCard run={makeRun()} defaultOpen />);
    const toggle = screen.getByRole("button", { name: "Hide details" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");

    expect(screen.getByRole("heading", { name: "What the data shows" })).toBeTruthy();
    expect(screen.getByText("Volume is high relative to market cap.")).toBeTruthy();
    expect(screen.getByText("ZETA 24h volume = $1.25M")).toBeTruthy();
    expect(screen.getByText("ZETA 24h volume as % of market cap = 41.50%")).toBeTruthy();
    // A null fact is "unknown", never 0.
    expect(screen.getByText("ZETA holders = unknown")).toBeTruthy();

    const unknowns = screen.getByRole("heading", { name: "Unknown inputs" }).parentElement as HTMLElement;
    expect(within(unknowns).getByText("ZETA holders")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Data coverage 86%" })).toBeTruthy();
    expect(screen.getByText(/not a confidence score from the model/)).toBeTruthy();
    // Source lines are shown without provider names.
    expect(screen.getByText("ZETA: market and on-chain data")).toBeTruthy();
    expect(screen.queryByText(/statements? (was|were) removed/)).toBeNull();
  });

  it("discloses every fact sent to the AI in a table", () => {
    render(<AiRunCard run={makeRun()} defaultOpen />);
    const table = screen.getByRole("table", { name: "Every fact sent to the AI for this run" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(1 + 5);
    const holders = rows.find((row) => row.textContent?.includes("ZETA holders")) as HTMLElement;
    expect(within(holders).getByText("unknown")).toBeTruthy();
    expect(within(holders).getByText("—")).toBeTruthy();
    expect(within(holders).getByText("Market data")).toBeTruthy();
    expect(within(table).getByText("$0.00002340")).toBeTruthy();
  });

  it("never names a data provider, in text or tooltips", () => {
    const { container } = render(<AiRunCard run={makeRun()} defaultOpen />);
    expect(container.textContent).not.toMatch(/CoinGecko|DexScreener|GeckoTerminal/i);
    const titles = [...container.querySelectorAll("[title]")].map((element) => element.getAttribute("title") ?? "");
    expect(titles.join(" ")).not.toMatch(/CoinGecko|DexScreener|GeckoTerminal/i);
  });

  it("notes removed statements and starts collapsed unless asked", () => {
    render(<AiRunCard run={makeRun({ droppedClaims: 2, unknowns: [] })} />);
    const toggle = screen.getByRole("button", { name: "Show statements, sources and data" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(screen.getByText("2 statements were removed because they had no valid source, were too long, or read as advice or a prediction.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Unknown inputs" })).toBeNull();
  });

  it("marks Somali text with its language", () => {
    render(<AiRunCard run={makeRun({ language: "so", summary: "Xogta ZETA way yar tahay." })} />);
    expect(screen.getByText("Soomaali")).toBeTruthy();
    expect(screen.getByText("Xogta ZETA way yar tahay.").getAttribute("lang")).toBe("so");
  });
});

describe("stale data warning", () => {
  it("measures how old the inputs were when the run started", async () => {
    const { dataAgeMinutes, formatDataAge, STALE_DATA_MINUTES } = await import("@/components/research/run-card");
    expect(dataAgeMinutes({ createdAt: "2026-12-07T22:19:00.000Z", dataAsOf: "2026-12-07T17:16:00.000Z" })).toBe(303);
    expect(dataAgeMinutes({ createdAt: "2026-12-07T22:19:00.000Z", dataAsOf: null })).toBeNull();
    expect(303).toBeGreaterThanOrEqual(STALE_DATA_MINUTES);
    expect(formatDataAge(303)).toBe("5 hours");
    expect(formatDataAge(45)).toBe("45 minutes");
  });
});
