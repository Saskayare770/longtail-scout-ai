import { afterEach, describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { convertFromUsd, currentFx, FX_RATES, setFxRates } from "@/lib/currency";
import type { FxSnapshot } from "@/lib/data/fx";
import { FxRatesNote, FxRatesProvider, fxNoteText } from "@/components/providers/fx-rates-provider";

// Runs in the node environment (no window), like a server render. Invented rates.
const LIVE: FxSnapshot = {
  rates: { USD: 1, EUR: 0.8, GBP: 0.7, SOL: 1 / 250 },
  asOf: "2026-12-08T10:00:00.000Z",
  live: true,
  fallback: null,
};
const FIAT_UNAVAILABLE: FxSnapshot = {
  rates: { USD: 1, EUR: FX_RATES.EUR, GBP: FX_RATES.GBP, SOL: 1 / 250 },
  asOf: null,
  live: false,
  fallback: "fiat_unavailable",
};
const SIMULATED: FxSnapshot = { rates: FX_RATES, asOf: null, live: false, fallback: "simulated" };
const UNAVAILABLE: FxSnapshot = { rates: FX_RATES, asOf: null, live: false, fallback: "unavailable" };

afterEach(() => setFxRates(null));

describe("fxNoteText", () => {
  it("labels each kind of snapshot", () => {
    expect(fxNoteText(LIVE)).toBe("Live rates · updated 2026-12-08 10:00 UTC");
    expect(fxNoteText({ ...LIVE, asOf: null })).toBe("Live rates");
    expect(fxNoteText(FIAT_UNAVAILABLE)).toBe("Approximate EUR/GBP rates (live rates unavailable) · SOL live");
    expect(fxNoteText(SIMULATED)).toBe("Fixed demo rates (simulated data)");
    expect(fxNoteText(UNAVAILABLE)).toBe("Approximate fixed rates (live rates unavailable)");
  });

  it("never calls rates live without a snapshot", () => {
    expect(fxNoteText(null)).not.toMatch(/^Live/);
  });
});

describe("FxRatesProvider on the server", () => {
  const render = (value: FxSnapshot) =>
    renderToString(
      <FxRatesProvider value={value}>
        <p>
          <FxRatesNote />
        </p>
      </FxRatesProvider>,
    );

  it("renders each request's own label from context, whatever rendered before it", () => {
    expect(render(LIVE)).toContain("Live rates · updated 2026-12-08 10:00 UTC");
    expect(render(FIAT_UNAVAILABLE)).toContain("Approximate EUR/GBP rates (live rates unavailable) · SOL live");
    expect(render(SIMULATED)).toContain("Fixed demo rates (simulated data)");
    expect(render(LIVE)).toContain("Live rates · updated");
  });

  it("never writes the shared module rates during a server render", () => {
    render(LIVE);
    expect(currentFx()).toEqual({ asOf: null, live: false });
    expect(convertFromUsd(100, "EUR")).toBeCloseTo(100 * FX_RATES.EUR, 10);
    // USD, the only currency SSR formats, is identical in every table.
    expect(convertFromUsd(100, "USD")).toBe(100);
  });

  it("labels a note rendered outside the provider as not live", () => {
    expect(renderToString(<FxRatesNote />)).not.toContain("Live");
  });
});
