import type { Currency } from "@/lib/types";

/**
 * Simulated FX table. The USD→SOL rate mirrors the mock SOL price so the
 * dashboard stays internally consistent. Used for the simulated dataset; on
 * live data only its EUR/GBP stand in while live rates are unavailable (see
 * `FxFallback` in `src/lib/data/fx.ts`). Never presented as live.
 */
export const FX_RATES: Record<Currency, number> = {
  USD: 1,
  EUR: 0.921,
  GBP: 0.789,
  SOL: 1 / 182.4,
};

export const CURRENCY_SYMBOL: Record<Currency, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  SOL: "◎",
};

export const CURRENCY_LABEL: Record<Currency, string> = {
  USD: "US Dollar",
  EUR: "Euro",
  GBP: "British Pound",
  SOL: "Solana",
};

/** The rates every conversion uses (same shape as `FxSnapshot` in `src/lib/data/fx.ts`). */
export interface FxTable {
  /** Multiply a USD amount by rates[currency]. */
  rates: Readonly<Record<Currency, number>>;
  /** When live rates were observed (ISO); null for the fixed table. */
  asOf: string | null;
  live: boolean;
}

const CURRENCIES: readonly Currency[] = ["USD", "EUR", "GBP", "SOL"];

const FIXED: FxTable = { rates: FX_RATES, asOf: null, live: false };

/**
 * Rates in use for conversions. Module state is per JavaScript realm: in the
 * browser that is one visitor, but on the server it is shared by every
 * concurrent SSR request. So `FxRatesProvider` writes it only in the browser
 * (during render, before any screen renders, from the value the server
 * resolved), and the server keeps the fixed table. That is safe because SSR
 * only ever formats USD (the preferences provider's server snapshot is the
 * USD default; the saved currency applies after hydration), and USD converts
 * at 1 in every table, so SSR and hydration still produce the same figures.
 * Labels about the rates (live, approximate, simulated) must read the
 * snapshot from `useFxSnapshot()` (React context), never `currentFx()`.
 */
let active: FxTable = FIXED;

function usable(table: FxTable): boolean {
  return (
    table.rates.USD === 1 &&
    CURRENCIES.every((currency) => {
      const rate = table.rates[currency];
      return typeof rate === "number" && Number.isFinite(rate) && rate > 0;
    })
  );
}

function sameTable(a: FxTable, b: FxTable): boolean {
  return a.live === b.live && a.asOf === b.asOf && CURRENCIES.every((currency) => a.rates[currency] === b.rates[currency]);
}

/**
 * Makes `table` the rates every conversion uses. Idempotent; an incomplete or
 * invalid table (or null) restores the fixed, non-live table.
 */
export function setFxRates(table: FxTable | null | undefined): void {
  const next: FxTable =
    table && usable(table)
      ? {
          rates: { USD: 1, EUR: table.rates.EUR, GBP: table.rates.GBP, SOL: table.rates.SOL },
          asOf: table.live ? table.asOf : null,
          live: table.live === true,
        }
      : FIXED;
  if (sameTable(next, active)) return;
  active = next;
}

/**
 * Whether conversions in this realm currently use live rates, and when they
 * were observed. Browser-side diagnostics only: on the server this is always
 * the fixed table, so a rendered label must use `useFxSnapshot()` instead.
 */
export function currentFx(): { asOf: string | null; live: boolean } {
  return { asOf: active.asOf, live: active.live };
}

/** USD → `currency` rate in use (live when available). */
export function fxRate(currency: Currency): number {
  return active.rates[currency];
}

export function convertFromUsd(usd: number, currency: Currency): number {
  return usd * active.rates[currency];
}

/** Inverse of `convertFromUsd`: an amount in `currency` back to USD. */
export function convertToUsd(amount: number, currency: Currency): number {
  return amount / active.rates[currency];
}
