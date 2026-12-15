import type { WalletLabel } from "@/lib/whale-labels";
import type { TopHolder, TopTrader, WalletLookup } from "@/lib/whales";
import type { WalletBoard, WalletProfile } from "@/lib/data/whales/wallets";

/**
 * The shapes the whale wallet routes answer with (client-safe types only; the
 * browser imports them with `import type`). Every answer says `liveOnly` on
 * the simulated dataset, which has no whale data: nothing simulated is shown
 * as a real wallet.
 */

export interface WalletBoardAnswer extends WalletBoard {
  liveOnly: boolean;
}

export interface WalletProfileAnswer {
  liveOnly: boolean;
  profile: WalletProfile | null;
  /** A full lookup made in the last 30 minutes, or null. */
  lookup: WalletLookup | null;
}

/** What a full lookup could not load ("pnl", "balances", "trades"). */
export type WalletLookupPart = "pnl" | "balances" | "trades";

export interface WalletLookupAnswer {
  lookup: WalletLookup;
  missing: WalletLookupPart[];
  /** True when a lookup from the last 30 minutes was reused (no new calls). */
  reused: boolean;
}

export interface TokenWhaleAnswer {
  liveOnly: boolean;
  /** Whether the token is one the whale feed follows (only those have trader and holder lists). */
  followed: boolean;
  traders: Array<TopTrader & { checkedAt: number }>;
  holders: Array<TopHolder & { checkedAt: number }>;
  /** Labels of these wallets and of the token's stored whale trades' wallets. */
  labels: Record<string, WalletLabel[]>;
}
