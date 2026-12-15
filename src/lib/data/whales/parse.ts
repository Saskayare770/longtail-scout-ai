import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import type { PoolToken, TopPool, WhaleSide, WhaleTrade } from "@/lib/whales";

/**
 * Pure parsers for CoinGecko's on-chain answers used by the whale feed: the
 * pool list it picks tokens from and the trades of one token
 * (/onchain/networks/solana/tokens/{mint}/trades). Invented fixtures only in
 * their tests.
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

const MAX_SYMBOL = 24;
/** CoinGecko coin ids: lowercase letters, digits and dashes. */
const COIN_ID = /^[a-z0-9][a-z0-9-]{0,99}$/;
const MAX_NAME = 80;

function label(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/\s+/g, " ").trim();
  return trimmed === "" ? null : trimmed.slice(0, max);
}

/** The mint behind a relationship id ("solana_<mint>"), or null. */
function mintFromId(id: unknown): string | null {
  if (typeof id !== "string") return null;
  return address(id.startsWith("solana_") ? id.slice("solana_".length) : id);
}

function relationship(pool: Record<string, unknown>, name: string): unknown {
  const relationships = pool.relationships as Record<string, { data?: { id?: unknown } | null } | undefined> | undefined;
  return relationships?.[name]?.data?.id;
}

/**
 * Solana pools from CoinGecko's on-chain pool lists (/onchain/pools/megafilter or
 * /onchain/networks/solana/pools, with include=base_token,quote_token): each pool's 24h volume, liquidity
 * and its two tokens (mint, symbol, name, logo, USD price). Pools whose tokens cannot be told apart
 * are left out; a missing or malformed volume or price stays null, never 0.
 */
export function topPoolsFrom(body: unknown): TopPool[] {
  const root = body as { data?: unknown; included?: unknown } | null;
  if (!Array.isArray(root?.data)) return [];
  const tokens = new Map<string, Record<string, unknown>>();
  for (const item of Array.isArray(root.included) ? root.included : []) {
    const resource = item as { id?: unknown; type?: unknown; attributes?: Record<string, unknown> } | null;
    if (resource?.type === "token" && typeof resource.id === "string" && resource.attributes) tokens.set(resource.id, resource.attributes);
  }
  const side = (id: unknown, price: unknown): PoolToken | null => {
    const attributes = typeof id === "string" ? tokens.get(id) : undefined;
    const mint = address(attributes?.address) ?? mintFromId(id);
    if (!mint) return null;
    const symbol = label(attributes?.symbol, MAX_SYMBOL) ?? mint.slice(0, 4);
    return {
      mint,
      symbol,
      name: label(attributes?.name, MAX_NAME) ?? symbol,
      image: typeof attributes?.image_url === "string" && attributes.image_url.startsWith("https://") ? attributes.image_url : null,
      priceUsd: positive(price),
      coinId: typeof attributes?.coingecko_coin_id === "string" && COIN_ID.test(attributes.coingecko_coin_id) ? attributes.coingecko_coin_id : null,
    };
  };
  const pools: TopPool[] = [];
  for (const item of root.data) {
    const pool = item as Record<string, unknown> | null;
    const attributes = pool?.attributes as Record<string, unknown> | undefined;
    if (!pool || !attributes) continue;
    const base = side(relationship(pool, "base_token"), attributes.base_token_price_usd);
    const quote = side(relationship(pool, "quote_token"), attributes.quote_token_price_usd);
    if (!base || !quote) continue;
    const volume = toNumber((attributes.volume_usd as { h24?: unknown } | null | undefined)?.h24);
    const liquidity = toNumber(attributes.reserve_in_usd);
    pools.push({ volume24h: volume !== null && volume >= 0 ? volume : null, liquidityUsd: liquidity !== null && liquidity >= 0 ? liquidity : null, base, quote });
  }
  return pools;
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
