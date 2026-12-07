import type { Currency } from "@/lib/types";

/**
 * Simulated FX table. The USD→SOL rate mirrors the mock SOL price so the
 * dashboard stays internally consistent. A live provider would replace this.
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

export function convertFromUsd(usd: number, currency: Currency): number {
  return usd * FX_RATES[currency];
}

