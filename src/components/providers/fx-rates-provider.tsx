"use client";

import { currentFx, setFxRates } from "@/lib/currency";
import type { FxSnapshot } from "@/lib/data/fx";
import { formatScanTime } from "@/lib/format";

/**
 * Makes the server's exchange rates the ones every screen converts with.
 * Sets them during render, before any child renders, on the server (SSR) and
 * in the browser (hydration), so both produce the same figures. Idempotent.
 */
export function FxRatesProvider({ value, children }: { value: FxSnapshot; children: React.ReactNode }) {
  setFxRates(value);
  return children;
}

/** One-line note on the rates in use: live with their UTC time, or the labelled fixed table. */
export function FxRatesNote() {
  const fx = currentFx();
  if (!fx.live) return "Fixed demo rates (simulated data)";
  return fx.asOf ? `Live rates · updated ${formatScanTime(fx.asOf)}` : "Live rates";
}
