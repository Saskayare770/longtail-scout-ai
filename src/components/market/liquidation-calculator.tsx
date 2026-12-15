"use client";

import { useState } from "react";
import type { PriceLevel } from "@/components/charts/price-chart";
import { Field, TextInput } from "@/components/ui/controls";
import { SegmentedControl } from "@/components/ui/segmented";
import { CURRENCY_SYMBOL, convertFromUsd, convertToUsd } from "@/lib/currency";
import { formatPct, formatPrice } from "@/lib/format";
import {
  DEFAULT_MAINTENANCE,
  LEVERAGE_PRESETS,
  MAX_LEVERAGE,
  distancePct,
  liquidationPrice,
  liquidationProblem,
  parseDecimal,
  plainNumber,
  type LiquidationEstimate,
  type LiquidationProblem,
  type PositionSide,
} from "@/lib/liquidation";
import type { Currency } from "@/lib/types";
import { cn } from "@/lib/utils";

const PROBLEM_TEXT: Record<LiquidationProblem, string> = {
  entry: "Enter an entry price above 0.",
  leverage: `Leverage must be between 1× and ${MAX_LEVERAGE}×.`,
  maintenance: "Maintenance margin must be between 0% and 10%.",
  instant: "At this leverage the margin does not cover the maintenance margin: the position would be liquidated at once.",
};

export interface LiquidationCalc {
  open: boolean;
  setOpen: (open: boolean) => void;
  side: PositionSide;
  setSide: (side: PositionSide) => void;
  leverageText: string;
  setLeverageText: (text: string) => void;
  /** Typed entry in the display currency, or null to follow the current price. */
  entryText: string | null;
  setEntryText: (text: string | null) => void;
  maintenanceText: string;
  setMaintenanceText: (text: string) => void;
}

/**
 * The calculator's inputs, kept in the token page only (nothing is stored or sent). Closed by default, so the
 * chart shows no lines until a visitor opens it.
 */
export function useLiquidationCalc(): LiquidationCalc {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<PositionSide>("long");
  const [leverageText, setLeverageText] = useState("10");
  const [entryText, setEntryText] = useState<string | null>(null);
  const [maintenanceText, setMaintenanceText] = useState(String(DEFAULT_MAINTENANCE * 100));
  return { open, setOpen, side, setSide, leverageText, setLeverageText, entryText, setEntryText, maintenanceText, setMaintenanceText };
}

interface Derived {
  entryUsd: number;
  leverage: number;
  estimate: LiquidationEstimate | null;
  problem: LiquidationProblem | null;
}

function derive(calc: LiquidationCalc, priceUsd: number | null, currency: Currency): Derived {
  const typed = calc.entryText === null ? null : parseDecimal(calc.entryText);
  const entryUsd = calc.entryText === null ? (priceUsd ?? Number.NaN) : typed === null ? Number.NaN : convertToUsd(typed, currency);
  const leverage = parseDecimal(calc.leverageText) ?? Number.NaN;
  const maintenancePct = parseDecimal(calc.maintenanceText);
  const input = { side: calc.side, entryUsd, leverage, maintenance: maintenancePct === null ? Number.NaN : maintenancePct / 100 };
  return { entryUsd, leverage, estimate: liquidationPrice(input), problem: liquidationProblem(input) };
}

/** The lines the price chart draws while the calculator is open and has an estimate (liquidation and entry). */
export function liquidationLevels(calc: LiquidationCalc, priceUsd: number | null, currency: Currency): PriceLevel[] {
  if (!calc.open) return [];
  const { entryUsd, leverage, estimate } = derive(calc, priceUsd, currency);
  if (!estimate) return [];
  const liq = formatPrice(estimate.liquidationUsd, currency);
  const entry = formatPrice(entryUsd, currency);
  return [
    { valueUsd: estimate.liquidationUsd, tone: "danger", label: `Liq. ${liq}`, description: `estimated liquidation price ${liq} (${calc.side}, ${leverage}×)` },
    { valueUsd: entryUsd, tone: "muted", label: `Entry ${entry}`, description: `entry ${entry}` },
  ];
}

const chip =
  "rounded-md px-2 py-1 text-[11px] font-medium ring-1 ring-inset transition-colors pointer-coarse:min-h-9 pointer-coarse:px-2.5";

/**
 * Estimated liquidation price of a leveraged position on this token (src/lib/liquidation.ts), under the price
 * chart. Arithmetic on what the visitor enters, never market data or advice, and it says so.
 */
export function LiquidationCalculator({
  calc,
  priceUsd,
  currency,
  symbol,
  panelId,
}: {
  calc: LiquidationCalc;
  /** The current price in USD, the default entry; null when unknown (the visitor types one). */
  priceUsd: number | null;
  currency: Currency;
  symbol: string;
  panelId: string;
}) {
  const { entryUsd, estimate, problem } = derive(calc, priceUsd, currency);
  const entryShown = calc.entryText ?? (priceUsd === null ? "" : plainNumber(convertFromUsd(priceUsd, currency)));
  const fromCurrent = estimate ? distancePct(priceUsd, estimate.liquidationUsd) : null;

  return (
    <div className="border-t border-line">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <button
          type="button"
          aria-expanded={calc.open}
          aria-controls={panelId}
          onClick={() => calc.setOpen(!calc.open)}
          className="inline-flex items-center gap-1.5 rounded-md text-[11.5px] font-medium text-accent hover:underline pointer-coarse:min-h-9"
        >
          <svg viewBox="0 0 12 12" className={cn("size-2.5 transition-transform", calc.open && "rotate-90")} aria-hidden>
            <path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Liquidation calculator
        </button>
        <span className="text-[10.5px] text-dim">Estimate for a leveraged {symbol} position</span>
      </div>

      {calc.open ? (
        <div id={panelId} className="border-t border-line/60 px-3.5 pb-3">
          <div className="grid gap-x-4 sm:grid-cols-2">
            <Field label="Position">
              <SegmentedControl
                options={[
                  { value: "long", label: "Long" },
                  { value: "short", label: "Short" },
                ]}
                value={calc.side}
                onChange={calc.setSide}
                size="xs"
              />
            </Field>
            <Field label="Leverage" hint={`1–${MAX_LEVERAGE}×`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <TextInput
                  inputMode="decimal"
                  autoComplete="off"
                  value={calc.leverageText}
                  onChange={(event) => calc.setLeverageText(event.target.value)}
                  className="w-16 font-mono"
                />
                {LEVERAGE_PRESETS.map((preset) => {
                  const active = parseDecimal(calc.leverageText) === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => calc.setLeverageText(String(preset))}
                      className={cn(chip, active ? "bg-brand text-white ring-brand" : "text-muted ring-line hover:text-ink")}
                    >
                      {preset}×
                    </button>
                  );
                })}
              </div>
            </Field>
            <Field label="Entry price" hint={CURRENCY_SYMBOL[currency].trim() || currency}>
              <div className="flex items-center gap-1.5">
                <TextInput
                  inputMode="decimal"
                  autoComplete="off"
                  value={entryShown}
                  placeholder={priceUsd === null ? "Price" : undefined}
                  onChange={(event) => calc.setEntryText(event.target.value)}
                  className="font-mono"
                />
                {calc.entryText !== null && priceUsd !== null ? (
                  <button
                    type="button"
                    onClick={() => calc.setEntryText(null)}
                    className={cn(chip, "shrink-0 whitespace-nowrap text-muted ring-line hover:text-ink")}
                  >
                    Use current price
                  </button>
                ) : null}
              </div>
            </Field>
            <Field label="Maintenance margin" hint="%">
              <TextInput
                inputMode="decimal"
                autoComplete="off"
                value={calc.maintenanceText}
                onChange={(event) => calc.setMaintenanceText(event.target.value)}
                className="w-20 font-mono"
              />
            </Field>
          </div>

          <div aria-live="polite" className="mt-1 rounded-lg bg-glass/[0.04] px-3 py-2.5 ring-1 ring-inset ring-line">
            {estimate ? (
              <>
                <p className="text-[9.5px] uppercase tracking-[0.1em] text-dim">Est. liquidation price</p>
                <p className="num font-mono text-[16px] font-semibold text-rose">{formatPrice(estimate.liquidationUsd, currency)}</p>
                <p className="num mt-0.5 font-mono text-[11px] text-muted">
                  {formatPct(estimate.fromEntryPct)} from entry {formatPrice(entryUsd, currency)}
                  {fromCurrent !== null && calc.entryText !== null ? ` · ${formatPct(fromCurrent)} from current price` : null}
                </p>
              </>
            ) : (
              <p className="text-[11.5px] text-amber">{problem ? PROBLEM_TEXT[problem] : null}</p>
            )}
          </div>
          <p className="mt-2 text-[10.5px] leading-snug text-dim">
            Estimate for an isolated-margin perpetual. Exchanges add fees, funding and tiered margins and can liquidate
            earlier. Most Solana tokens have no leveraged market. Not financial advice.
          </p>
        </div>
      ) : null}
    </div>
  );
}
