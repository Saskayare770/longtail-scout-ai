import { formatCompact } from "@/lib/format";
import type { WhaleSide } from "@/lib/whales";

/**
 * Wallet labels for the whale pages, worked out by the app from facts it
 * stores (pure and client-safe; owner decision 2026-12-15: close to what
 * GMGN and Nansen show, from free sources and the CoinGecko plan we have).
 * Every label carries the reason it was given, shown next to it, so a label
 * is never a black box. No free source gives sniper, insider or KOL labels,
 * so there are none. A label describes past trades; it is never a signal.
 *
 * Facts used: the app's stored whale trades (7 days), CoinGecko's top
 * traders (realized profit per followed token) and top holders of followed
 * tokens with their address names, and a wallet's first transaction read
 * from the Solana blockchain.
 */

export type WalletLabelKind = "entity" | "smart" | "profitable" | "whale" | "new" | "bot" | "repeat" | "holder";

export interface WalletLabel {
  kind: WalletLabelKind;
  text: string;
  /** Why the wallet has the label, in one sentence. */
  reason: string;
}

/** One stored whale trade of the wallet. */
export interface WalletTradeFact {
  mint: string;
  side: WhaleSide;
  volumeUsd: number;
  at: number;
}

/** The wallet in one followed token's top-trader list. */
export interface WalletTraderFact {
  mint: string;
  /** The token's symbol, for the reason text. */
  symbol: string;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  /** CoinGecko's name and label for the address, when it has one (an exchange, a protocol). */
  name: string | null;
  label: string | null;
}

/** The wallet in one followed token's top-holder list. */
export interface WalletHolderFact {
  mint: string;
  symbol: string;
  /** Share of the token's supply (percent), or null. */
  percentage: number | null;
  label: string | null;
}

export interface WalletFacts {
  trades: readonly WalletTradeFact[];
  traders: readonly WalletTraderFact[];
  holders: readonly WalletHolderFact[];
  /** The wallet's first transaction (epoch ms) when it is known exactly, else null. */
  firstTxAt: number | null;
}

/** Realized profit in one followed token that counts (USD). */
export const PROFIT_USD = 10_000;
/** Realized profit in one token that makes smart money on its own (USD). */
export const SMART_PROFIT_USD = 100_000;
/** Followed tokens with PROFIT_USD realized that make smart money. */
export const SMART_MIN_TOKENS = 2;
/** One trade, or a week's whale trades, that make a whale (USD). */
export const WHALE_TRADE_USD = 100_000;
export const WHALE_WEEK_USD = 250_000;
/** Whale trades in a week that make a repeat trader. */
export const REPEAT_TRADES = 3;
/** Whale trades in a day, or a buy and sell of one token this close together, that look like a bot. */
export const BOT_TRADES_PER_DAY = 25;
export const BOT_ROUND_TRIP_MS = 5 * 60_000;
/** A first transaction this recent makes a new wallet. */
export const NEW_WALLET_MS = 7 * 86_400_000;
/** The trades the labels look at. */
export const LABEL_WINDOW_MS = 7 * 86_400_000;
const DAY_MS = 86_400_000;
const MAX_NAME = 32;

function usd(value: number): string {
  return `$${formatCompact(value, value >= 1_000_000 ? 2 : 0)}`.replace(/\.00(?=[KMBT]$)/, "");
}

function list(symbols: readonly string[]): string {
  const unique = [...new Set(symbols)];
  return unique.length <= 3 ? unique.join(", ") : `${unique.slice(0, 3).join(", ")} and ${unique.length - 3} more`;
}

function cleanName(value: string | null): string | null {
  if (!value) return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text === "" ? null : text.length > MAX_NAME ? `${text.slice(0, MAX_NAME - 1)}…` : text;
}

/** Whether realized profit from the top-trader lists makes the wallet a profitable trader (the "Profitable wallets" filter). */
export function isProfitable(traders: readonly Pick<WalletTraderFact, "realizedPnl">[]): boolean {
  return traders.some((trader) => trader.realizedPnl !== null && trader.realizedPnl >= PROFIT_USD);
}

/** The wallet's labels, most telling first. */
export function walletLabels(facts: WalletFacts, now: number): WalletLabel[] {
  const labels: WalletLabel[] = [];

  const named = [...facts.traders.map((trader) => trader.name ?? trader.label), ...facts.holders.map((holder) => holder.label)]
    .map(cleanName)
    .find((name): name is string => name !== null);
  if (named) labels.push({ kind: "entity", text: named, reason: `The market data names this address "${named}".` });

  const profits = facts.traders
    .filter((trader): trader is WalletTraderFact & { realizedPnl: number } => trader.realizedPnl !== null && trader.realizedPnl >= PROFIT_USD)
    .sort((a, b) => b.realizedPnl - a.realizedPnl);
  if (profits.length >= SMART_MIN_TOKENS) {
    const total = profits.reduce((sum, trader) => sum + trader.realizedPnl, 0);
    labels.push({
      kind: "smart",
      text: "Smart money",
      reason: `Realized profit of at least ${usd(PROFIT_USD)} in ${profits.length} followed tokens (${list(profits.map((trader) => trader.symbol))}), ${usd(total)} in all.`,
    });
  } else if (profits.length === 1 && profits[0].realizedPnl >= SMART_PROFIT_USD) {
    labels.push({ kind: "smart", text: "Smart money", reason: `Realized profit of ${usd(profits[0].realizedPnl)} in ${profits[0].symbol}.` });
  } else if (profits.length === 1) {
    labels.push({ kind: "profitable", text: "Profitable trader", reason: `Realized profit of ${usd(profits[0].realizedPnl)} in ${profits[0].symbol}.` });
  }

  const week = facts.trades.filter((trade) => trade.at >= now - LABEL_WINDOW_MS && trade.at <= now);
  const largest = week.reduce((max, trade) => Math.max(max, trade.volumeUsd), 0);
  const weekTotal = week.reduce((sum, trade) => sum + trade.volumeUsd, 0);
  if (largest >= WHALE_TRADE_USD) {
    labels.push({ kind: "whale", text: "Whale", reason: `Largest single trade in the last 7 days: ${usd(largest)}.` });
  } else if (weekTotal >= WHALE_WEEK_USD) {
    labels.push({ kind: "whale", text: "Whale", reason: `Traded ${usd(weekTotal)} in trades of $10K and more over the last 7 days.` });
  }

  if (facts.firstTxAt !== null && facts.firstTxAt <= now && now - facts.firstTxAt < NEW_WALLET_MS) {
    const days = Math.floor((now - facts.firstTxAt) / DAY_MS);
    labels.push({ kind: "new", text: "New wallet", reason: `First transaction on Solana ${days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`}.` });
  }

  const day = week.filter((trade) => trade.at >= now - DAY_MS);
  const roundTrip = week.some((trade) =>
    week.some((other) => other.mint === trade.mint && other.side !== trade.side && Math.abs(other.at - trade.at) <= BOT_ROUND_TRIP_MS),
  );
  if (day.length >= BOT_TRADES_PER_DAY) {
    labels.push({ kind: "bot", text: "Bot-like", reason: `${day.length} trades of $10K and more in the last 24 hours.` });
  } else if (roundTrip) {
    labels.push({ kind: "bot", text: "Bot-like", reason: "Bought and sold the same token within 5 minutes." });
  } else if (week.length >= REPEAT_TRADES) {
    const tokens = new Set(week.map((trade) => trade.mint)).size;
    labels.push({
      kind: "repeat",
      text: "Repeat trader",
      reason: `${week.length} trades of $10K and more in the last 7 days, in ${tokens === 1 ? "1 token" : `${tokens} tokens`}.`,
    });
  }

  const holdings = facts.holders.filter((holder) => holder.percentage !== null).sort((a, b) => (b.percentage ?? 0) - (a.percentage ?? 0));
  if (holdings.length > 0) {
    const top = holdings[0];
    const more = holdings.length > 1 ? ` (and among the top holders of ${list(holdings.slice(1).map((holder) => holder.symbol))})` : "";
    labels.push({
      kind: "holder",
      text: "Top holder",
      reason: `Holds ${formatCompact(top.percentage ?? 0, 2)}% of ${top.symbol}'s supply, among its 40 largest holders${more}.`,
    });
  }
  return labels;
}

/** What each label means, for the page's explainer. */
export const LABEL_GLOSSARY: ReadonlyArray<{ kind: WalletLabelKind; text: string; rule: string }> = [
  { kind: "entity", text: "Named address", rule: "The market data names who runs the address (an exchange, a protocol, a pool)." },
  {
    kind: "smart",
    text: "Smart money",
    rule: `Realized profit of at least ${usd(PROFIT_USD)} in ${SMART_MIN_TOKENS} or more followed tokens, or ${usd(SMART_PROFIT_USD)} in one, from the followed tokens' top-trader lists.`,
  },
  { kind: "profitable", text: "Profitable trader", rule: `Realized profit of at least ${usd(PROFIT_USD)} in one followed token.` },
  { kind: "whale", text: "Whale", rule: `A single trade of ${usd(WHALE_TRADE_USD)} or more, or ${usd(WHALE_WEEK_USD)} in whale trades, in the last 7 days.` },
  { kind: "new", text: "New wallet", rule: "Its first transaction on Solana was less than 7 days ago." },
  { kind: "bot", text: "Bot-like", rule: `${BOT_TRADES_PER_DAY} or more whale trades in 24 hours, or a buy and sell of one token within 5 minutes.` },
  { kind: "repeat", text: "Repeat trader", rule: `${REPEAT_TRADES} or more whale trades in the last 7 days.` },
  { kind: "holder", text: "Top holder", rule: "Among the 40 largest holders of a followed token." },
];

/** Labels no free source can support, named so their absence is not a surprise. */
export const MISSING_LABELS_NOTE =
  "Sniper, insider and influencer (KOL) labels need data no free source gives reliably, so this site does not guess them.";
