"use client";

import { createContext, useContext } from "react";
import { setFxRates } from "@/lib/currency";
import type { FxSnapshot } from "@/lib/data/fx";
import { formatScanTime } from "@/lib/format";

/** The snapshot this request was rendered with; null outside the provider. */
const FxSnapshotContext = createContext<FxSnapshot | null>(null);

/**
 * Provides the server's exchange-rate snapshot to the tree (for labels) and,
 * in the browser only, makes its rates the ones every conversion uses.
 *
 * Why the module write is browser-only: `src/lib/currency.ts` keeps the rates
 * in module state, which on the server is shared by every concurrent SSR
 * request, so writing it there could hand one visitor's rates (and, before
 * this provider used context, their label) to another. SSR never formats a
 * non-USD amount: the preferences provider's server snapshot is
 * DEFAULT_PREFERENCES (currency "USD") and the saved currency only applies
 * after hydration, and USD converts at exactly 1 in every table. So the
 * server can keep the fixed table and still render the same figures the
 * browser hydrates with. In the browser the write happens during render,
 * before any child renders, so the first non-USD render already converts
 * with these rates. Idempotent.
 */
export function FxRatesProvider({ value, children }: { value: FxSnapshot; children: React.ReactNode }) {
  if (typeof window !== "undefined") setFxRates(value);
  return <FxSnapshotContext.Provider value={value}>{children}</FxSnapshotContext.Provider>;
}

/** The exchange-rate snapshot of this render (per request on the server); null outside FxRatesProvider. */
export function useFxSnapshot(): FxSnapshot | null {
  return useContext(FxSnapshotContext);
}

/** One-line description of a snapshot: live with its UTC time, approximate, or the simulated table. */
export function fxNoteText(fx: FxSnapshot | null): string {
  if (fx?.live) return fx.asOf ? `Live rates · updated ${formatScanTime(fx.asOf)}` : "Live rates";
  switch (fx?.fallback) {
    case "fiat_unavailable":
      return "Approximate EUR/GBP rates (live rates unavailable) · SOL live";
    case "simulated":
      return "Fixed demo rates (simulated data)";
    default:
      // Live data without any usable live rate, or rendered outside the provider: never "live", never "simulated".
      return "Approximate fixed rates (live rates unavailable)";
  }
}

/** One-line note on the rates in use, read from context so SSR never shows another visitor's label. */
export function FxRatesNote() {
  return fxNoteText(useFxSnapshot());
}
