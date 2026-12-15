import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { WRAPPED_SOL_MINT } from "@/lib/identity";
import { WHALE_SKIPPED_MINTS, type WhaleTrade } from "@/lib/whales";

/**
 * Real-time whale trades of followed wallets (pure, tested). When the site
 * has a Helius API key, a Helius webhook tells it about every swap of the
 * wallets accounts follow for whale alerts (src/lib/data/whales/realtime.ts),
 * so a followed wallet's trade alerts within seconds, in any token, instead
 * of only when the regular reads of the ~40 followed tokens find it.
 *
 * A delivery is Helius's "enhanced" transaction list. A trade is read from
 * the wallet's own balance changes (accountData), never from Helius's
 * labels: what the wallet received is bought, what it sent is sold. SOL and
 * wrapped SOL count as one asset (the fee is not part of the trade); SOL,
 * USDC, USDT, PYUSD and USDS are the quote side. A trade's USD value is what
 * the wallet paid or got in quote assets when one token moved against them,
 * otherwise the token amount at its current price (a liquid pair only).
 * Only trades of at least the whale minimum are kept; a token that moved
 * without anything moving the other way (an airdrop, a transfer) is no trade.
 */

/** How many followed wallets the webhook watches at most (the most followed first). */
export const REALTIME_MAX_WALLETS = 200;
/** A wallet with more deliveries than this in one UTC day is left out of the webhook for REALTIME_MUTE_MS. */
export const REALTIME_WALLET_DAY_EVENTS = 100;
export const REALTIME_MUTE_MS = 7 * 24 * 60 * 60_000;
/** Deliveries a UTC day for the whole site; past it the webhook is removed until the next day. */
export const REALTIME_SITE_DAY_EVENTS = 2_000;
/** Calls to Helius's webhook API a UTC day (100 Helius credits each), and the least time between two. */
export const REALTIME_EDITS_PER_DAY = 24;
export const REALTIME_EDIT_SPACING_MS = 10 * 60_000;
/** The transaction types the webhook asks for, and the smaller list used if Helius refuses those. */
export const REALTIME_TYPES: readonly string[] = ["SWAP", "BUY", "SELL"];
export const REALTIME_FALLBACK_TYPES: readonly string[] = ["SWAP"];
/** Transactions read from one delivery at most. */
export const REALTIME_MAX_TXS = 100;
/** LIKE pattern of the ids real-time trades are stored under (mint + ":rt:" + signature). */
export const REALTIME_ID_PATTERN = "%:rt:%";
/** A token's price is used only from a pair with at least this much liquidity. */
export const REALTIME_MIN_PRICE_LIQUIDITY_USD = 50_000;

const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const PYUSD = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";
const USDS = "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA";
/** Dollar stablecoins, valued at $1. */
export const REALTIME_STABLES: ReadonlySet<string> = new Set([USDC, USDT, PYUSD, USDS]);
/** The quote side of a trade: SOL and the dollar stablecoins. */
export const REALTIME_QUOTES: ReadonlySet<string> = new Set([WRAPPED_SOL_MINT, ...REALTIME_STABLES]);

const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const RAW_AMOUNT = /^-?\d{1,40}$/;
const SOURCE_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const LAMPORTS_PER_SOL = 1e9;
/** A leg smaller than this (in token units) is rounding, not a trade. */
const DUST = 1e-12;
/** Quote movements worth less than this (rent for a token account, a tip) do not make a trade on their own. */
const MIN_COUNTER_USD = 1;

export interface RealtimeTokenChange {
  /** The wallet that owns the token account. */
  owner: string;
  mint: string;
  /** Signed change in whole tokens. */
  amount: number;
}

/** One transaction of a delivery, checked and reduced to what a trade needs. */
export interface RealtimeTx {
  signature: string;
  /** Block time, epoch milliseconds. */
  at: number;
  feePayer: string | null;
  /** Network fee in lamports (paid by feePayer). */
  fee: number;
  /** The program Helius names (e.g. "jupiter"), lower case, or null. */
  source: string | null;
  /** SOL balance change per account, lamports. */
  native: ReadonlyMap<string, number>;
  tokens: readonly RealtimeTokenChange[];
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function tokenChange(value: unknown): RealtimeTokenChange | null {
  const change = record(value);
  const raw = record(change?.rawTokenAmount);
  const owner = change?.userAccount;
  const mint = change?.mint;
  const decimals = finite(raw?.decimals);
  const amount = raw?.tokenAmount;
  if (typeof owner !== "string" || !isSolanaAddress(owner) || typeof mint !== "string" || !isSolanaAddress(mint)) return null;
  if (decimals === null || !Number.isInteger(decimals) || decimals < 0 || decimals > 18) return null;
  if (typeof amount !== "string" || !RAW_AMOUNT.test(amount)) return null;
  const whole = Number(amount) / 10 ** decimals;
  return Number.isFinite(whole) ? { owner, mint, amount: whole } : null;
}

/** One enhanced transaction → RealtimeTx, or null when it failed or is malformed. */
export function realtimeTxFrom(value: unknown): RealtimeTx | null {
  const tx = record(value);
  if (!tx) return null;
  const signature = tx.signature;
  const timestamp = finite(tx.timestamp);
  if (typeof signature !== "string" || !SIGNATURE.test(signature) || timestamp === null || timestamp <= 0) return null;
  if (tx.transactionError !== undefined && tx.transactionError !== null) return null;
  const native = new Map<string, number>();
  const tokens: RealtimeTokenChange[] = [];
  for (const item of Array.isArray(tx.accountData) ? tx.accountData : []) {
    const account = record(item);
    if (!account) continue;
    const address = account.account;
    const lamports = finite(account.nativeBalanceChange);
    if (typeof address === "string" && isSolanaAddress(address) && lamports !== null && lamports !== 0) {
      native.set(address, (native.get(address) ?? 0) + lamports);
    }
    for (const change of Array.isArray(account.tokenBalanceChanges) ? account.tokenBalanceChanges : []) {
      const parsed = tokenChange(change);
      if (parsed) tokens.push(parsed);
    }
  }
  const feePayer = typeof tx.feePayer === "string" && isSolanaAddress(tx.feePayer) ? tx.feePayer : null;
  const source = typeof tx.source === "string" && SOURCE_NAME.test(tx.source) ? tx.source.toLowerCase() : null;
  return { signature, at: Math.round(timestamp * 1_000), feePayer, fee: Math.max(0, finite(tx.fee) ?? 0), source, native, tokens };
}

/** A delivery body (a list of enhanced transactions, or one) → its usable transactions, at most REALTIME_MAX_TXS. */
export function realtimeTxsFrom(body: unknown): RealtimeTx[] {
  const items = Array.isArray(body) ? body : body === null || body === undefined ? [] : [body];
  const out: RealtimeTx[] = [];
  const seen = new Set<string>();
  for (const item of items.slice(0, REALTIME_MAX_TXS)) {
    const tx = realtimeTxFrom(item);
    if (tx && !seen.has(tx.signature)) {
      seen.add(tx.signature);
      out.push(tx);
    }
  }
  return out;
}

/** The followed wallets a transaction touches (as fee payer, a SOL balance change or a token account owner). */
export function walletsIn(tx: RealtimeTx, watched: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  if (tx.feePayer && watched.has(tx.feePayer)) found.add(tx.feePayer);
  for (const account of tx.native.keys()) if (watched.has(account)) found.add(account);
  for (const change of tx.tokens) if (watched.has(change.owner)) found.add(change.owner);
  return [...found].sort();
}

/**
 * The wallet's balance changes in a transaction, per mint (whole tokens).
 * SOL and wrapped SOL are one leg under the wrapped SOL mint; the network fee
 * the wallet paid is added back (it is not part of the trade).
 */
export function walletLegs(tx: RealtimeTx, wallet: string): Map<string, number> {
  const legs = new Map<string, number>();
  for (const change of tx.tokens) {
    if (change.owner === wallet) legs.set(change.mint, (legs.get(change.mint) ?? 0) + change.amount);
  }
  let lamports = tx.native.get(wallet) ?? 0;
  if (tx.feePayer === wallet) lamports += tx.fee;
  if (lamports !== 0) legs.set(WRAPPED_SOL_MINT, (legs.get(WRAPPED_SOL_MINT) ?? 0) + lamports / LAMPORTS_PER_SOL);
  for (const [mint, amount] of legs) if (Math.abs(amount) < DUST) legs.delete(mint);
  return legs;
}

/** Mints whose price a delivery needs (everything but the dollar stablecoins). */
export function mintsToPrice(legs: Iterable<ReadonlyMap<string, number>>): string[] {
  const mints = new Set<string>();
  for (const map of legs) for (const mint of map.keys()) if (!REALTIME_STABLES.has(mint)) mints.add(mint);
  return [...mints].sort();
}

/**
 * The whale trades one wallet made in a transaction. `prices` holds USD
 * prices from liquid pairs (wrapped SOL for SOL); stablecoins are $1.
 * Ids are the mint, "rt" and the signature: the regular reads of a followed
 * token replace such a row with their own (store.ts) without alerting twice.
 */
export function realtimeTradesFrom(tx: RealtimeTx, wallet: string, prices: ReadonlyMap<string, number>, minUsd: number): WhaleTrade[] {
  const legs = walletLegs(tx, wallet);
  const priceOf = (mint: string): number | null => (REALTIME_STABLES.has(mint) ? 1 : (prices.get(mint) ?? null));
  const usdOf = (mint: string, amount: number): number | null => {
    const price = priceOf(mint);
    return price === null ? null : Math.abs(amount) * price;
  };
  const entries = [...legs];
  const quotes = entries.filter(([mint]) => REALTIME_QUOTES.has(mint));
  const others = entries.filter(([mint]) => !REALTIME_QUOTES.has(mint));
  const trades: WhaleTrade[] = [];
  for (const [mint, amount] of others) {
    if (WHALE_SKIPPED_MINTS.has(mint)) continue;
    const opposite = (value: number) => Math.sign(value) === -Math.sign(amount);
    const quoteUsd = quotes.filter(([, value]) => opposite(value)).reduce((sum, [quote, value]) => sum + (usdOf(quote, value) ?? 0), 0);
    const otherCounter = others.some(([other, value]) => other !== mint && opposite(value));
    if (quoteUsd < MIN_COUNTER_USD && !otherCounter) continue;
    const usd = others.length === 1 && quoteUsd >= MIN_COUNTER_USD ? quoteUsd : usdOf(mint, amount);
    if (usd === null || !Number.isFinite(usd) || usd < minUsd) continue;
    const tokenAmount = Math.abs(amount);
    trades.push({
      id: `${mint}:rt:${tx.signature}`,
      txHash: tx.signature,
      wallet,
      side: amount > 0 ? "buy" : "sell",
      volumeUsd: usd,
      tokenAmount,
      priceUsd: usd / tokenAmount,
      poolAddress: null,
      dex: tx.source,
      at: tx.at,
    });
  }
  return trades;
}

export interface RealtimeWallet {
  wallet: string;
  /** Accounts following it. */
  users: number;
}

/**
 * The wallets the webhook should watch: every valid followed address
 * counted once per account, muted ones left out, the most followed first
 * (then by address), at most `max`.
 */
export function realtimeWallets(follows: Iterable<Iterable<string>>, muted: ReadonlySet<string>, max: number = REALTIME_MAX_WALLETS): RealtimeWallet[] {
  const counts = new Map<string, number>();
  for (const list of follows) {
    for (const wallet of new Set(list)) {
      if (!isSolanaAddress(wallet) || muted.has(wallet)) continue;
      counts.set(wallet, (counts.get(wallet) ?? 0) + 1);
    }
  }
  return [...counts]
    .map(([wallet, users]) => ({ wallet, users }))
    .sort((a, b) => b.users - a.users || (a.wallet < b.wallet ? -1 : a.wallet > b.wallet ? 1 : 0))
    .slice(0, Math.max(0, max));
}

/** A stable key for an address list (order does not matter). */
export function addressKey(addresses: Iterable<string>): string {
  return [...new Set(addresses)].sort().join(",");
}
