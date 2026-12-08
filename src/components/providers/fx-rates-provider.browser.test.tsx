// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { convertFromUsd, currentFx, setFxRates } from "@/lib/currency";
import type { FxSnapshot } from "@/lib/data/fx";
import { FxRatesNote, FxRatesProvider } from "@/components/providers/fx-rates-provider";

// Invented rates.
const FIAT_UNAVAILABLE: FxSnapshot = {
  rates: { USD: 1, EUR: 0.921, GBP: 0.789, SOL: 1 / 250 },
  asOf: null,
  live: false,
  fallback: "fiat_unavailable",
};

afterEach(() => {
  cleanup();
  setFxRates(null);
});

describe("FxRatesProvider in the browser", () => {
  it("makes the snapshot's rates the ones conversions use, and labels them from context", () => {
    render(
      <FxRatesProvider value={FIAT_UNAVAILABLE}>
        <p data-testid="note">
          <FxRatesNote />
        </p>
      </FxRatesProvider>,
    );
    expect(convertFromUsd(250, "SOL")).toBeCloseTo(1, 10);
    expect(currentFx().live).toBe(false);
    expect(screen.getByTestId("note").textContent).toBe("Approximate EUR/GBP rates (live rates unavailable) · SOL live");
  });
});
