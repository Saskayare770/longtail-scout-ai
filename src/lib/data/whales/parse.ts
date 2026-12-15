import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import type { WhaleSide, WhaleTrade } from "@/lib/whales";

/**
 * Pure parser for CoinGecko's on-chain trades of one token
 * (/onchain/networks/solana/tokens/{mint}/trades). Invented fixtures only in
 * its tests.
 */

/** A Solana transaction signature: 64 bytes in base58. Only these become Solscan links. */
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
/** Exchange names as the source spells them ("raydium", "orca", "meteora-dlmm", …). */
const DEX_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const MAX_ID_LENGTH = 200;

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value.trim() === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value: unknown): number | null {
  const parsed = toNumber(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function address(value: unknown): string | null {
  return typeof value === "string" && isSolanaAddress(value) ? value : null;
}

/**
 * 24h trading volume on Solana DEXes by mint, from CoinGecko's on-chain
 * multi-token answer (/onchain/networks/solana/tokens/multi/{mints}:
 * `attributes.address`, `attributes.volume_usd.h24`). Missing or malformed
 * volumes are left out, never read as 0.
 */
export function onchainVolumes(body: unknown): Map<string, number> {
  const data = (body as { data?: unknown } | null)?.data;
  const volumes = new Map<string, number>();
  if (!Array.isArray(data)) return volumes;
  for (const item of data) {
    const attributes = (item as { attributes?: Record<string, unknown> } | null)?.attributes;
    const mint = address(attributes?.address);
    const volume = toNumber((attributes?.volume_usd as { h24?: unknown } | null | undefined)?.h24);
    if (mint && volume !== null && volume >= 0) volumes.set(mint, volume);
  }
  return volumes;
}

/**
 * The trades of `mint` worth at least `minUsd`, newest first. The side comes
 * from which way the token moved (received: buy, sent: sell), so a trade
 * that does not move this token is left out, whatever its `kind` says.
 * Anomalous trades and trades without a valid signature, time or USD value
 * are left out too. Ids are prefixed with the mint: one swap between two
 * followed tokens is a sell of one and a buy of the other.
 */
export function whaleTradesFrom(body: unknown, mint: string, minUsd: number): WhaleTrade[] {
  const data = (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || !isSolanaAddress(mint)) return [];
  const trades = new Map<string, WhaleTrade>();
  for (const item of data) {
    const record = item as { id?: unknown; attributes?: Record<string, unknown> } | null;
    const attributes = record?.attributes;
    if (!attributes || attributes.is_anomalous === true) continue;

    const received = attributes.to_token_address === mint;
    const sent = attributes.from_token_address === mint;
    if (received === sent) continue;
    const side: WhaleSide = received ? "buy" : "sell";

    const volumeUsd = positive(attributes.volume_in_usd);
    const txHash = typeof attributes.tx_hash === "string" && SIGNATURE.test(attributes.tx_hash) ? attributes.tx_hash : null;
    const at = typeof attributes.block_timestamp === "string" ? Date.parse(attributes.block_timestamp) : Number.NaN;
    if (volumeUsd === null || volumeUsd < minUsd || !txHash || !Number.isFinite(at)) continue;

    const sourceId = typeof record?.id === "string" && record.id.length > 0 && record.id.length <= MAX_ID_LENGTH ? record.id : null;
    const id = `${mint}:${sourceId ?? `${txHash}:${side}:${volumeUsd}`}`;
    const dex = typeof attributes.pool_dex === "string" && DEX_NAME.test(attributes.pool_dex) ? attributes.pool_dex.toLowerCase() : null;
    trades.set(id, {
      id,
      txHash,
      wallet: address(attributes.tx_from_address),
      side,
      volumeUsd,
      tokenAmount: positive(received ? attributes.to_token_amount : attributes.from_token_amount),
      priceUsd: positive(received ? attributes.price_to_in_usd : attributes.price_from_in_usd),
      poolAddress: address(attributes.pool_address),
      dex,
      at,
    });
  }
  return [...trades.values()].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}
