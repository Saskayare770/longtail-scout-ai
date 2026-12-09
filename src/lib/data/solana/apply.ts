import type { LiveRiskIndicators, LiveTokenSnapshot } from "@/lib/data/coingecko/normalize";
import type { OnchainMint } from "@/lib/types";

/**
 * Applies what the Solana blockchain says about a mint to the security facts
 * an indexer reported. The chain is the source of truth for the mint and
 * freeze authorities, so its answer replaces the indexer's (including an
 * indexer "unknown"); confirmed Token-2022 risks are added as warnings.
 * Without an on-chain answer the indexer's facts stay as they were.
 */
export function withChainRisk(risk: LiveRiskIndicators, mint: OnchainMint | null): LiveRiskIndicators {
  if (!mint) return risk;
  return {
    ...risk,
    mintAuthority: mint.mintAuthority ? "yes" : "no",
    freezeAuthority: mint.freezeAuthority ? "yes" : "no",
    extensionWarnings: mint.warnings,
  };
}

export function withChainSnapshot(snapshot: LiveTokenSnapshot, mint: OnchainMint | null): LiveTokenSnapshot {
  return mint ? { ...snapshot, risk: withChainRisk(snapshot.risk, mint) } : snapshot;
}
