import type { Client, InStatement } from "@libsql/client";
import {
  isProfitable,
  LABEL_WINDOW_MS,
  PROFIT_USD,
  walletLabels,
  type WalletFacts,
  type WalletLabel,
  type WalletTraderFact,
} from "@/lib/whale-labels";
import { REALTIME_ID_PATTERN } from "@/lib/whale-realtime";
import { WHALE_WINDOW_HOURS, type TopHolder, type TopTrader, type WalletAge, type WalletLookup, type WhaleFeedTrade, type WhaleSide, type WhaleToken } from "@/lib/whales";

/**
 * Database access for whale wallets (tables whale_traders, whale_holders,
 * whale_list_checks, whale_wallets, whale_wallet_lookups; see ./schema.ts):
 * the facts behind wallet labels (src/lib/whale-labels.ts), the wallet
 * leaderboards and a wallet's page. Everything here is public on-chain data
 * about addresses; nothing is about visitors. All SQL uses bound parameters.
 */

const DAY_MS = 86_400_000;
const WHALE_WINDOW_MS = WHALE_WINDOW_HOURS * 3_600_000;
/** Traders and holders lists of tokens no longer read, and their check times, go after this. */
export const LIST_RETENTION_MS = 7 * DAY_MS;
/** Wallet age checks are kept this long (a wallet's first transaction does not change). */
export const WALLET_AGE_RETENTION_MS = 30 * DAY_MS;
/** A visitor's full wallet lookup is reused this long, and deleted after a day. */
export const LOOKUP_REUSE_MS = 30 * 60_000;
const LOOKUP_RETENTION_MS = DAY_MS;
/** At most this many wallets per labels query. */
export const MAX_LABEL_WALLETS = 300;

export type WhaleListKind = "traders" | "holders";

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function rowsOf(result: { rows: unknown[] }): Array<Record<string, unknown>> {
  return result.rows as unknown as Array<Record<string, unknown>>;
}

/** Replaces a followed token's top traders and records the read. One write round trip. */
export async function saveTopTraders(client: Client, mint: string, traders: readonly TopTrader[], now: number): Promise<void> {
  const statements: InStatement[] = [{ sql: "DELETE FROM whale_traders WHERE mint = ?", args: [mint] }];
  for (const trader of traders) {
    statements.push({
      sql: `INSERT INTO whale_traders (mint, wallet, realized_pnl, unrealized_pnl, buy_usd, sell_usd, buys, sells, name, label, type, checked_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [mint, trader.wallet, trader.realizedPnl, trader.unrealizedPnl, trader.buyUsd, trader.sellUsd, trader.buys, trader.sells, trader.name, trader.label, trader.type, now],
    });
  }
  statements.push(checkStatement(mint, "traders", now));
  await client.batch(statements, "write");
}

/** Replaces a followed token's top holders and records the read. One write round trip. */
export async function saveTopHolders(client: Client, mint: string, holders: readonly TopHolder[], now: number): Promise<void> {
  const statements: InStatement[] = [{ sql: "DELETE FROM whale_holders WHERE mint = ?", args: [mint] }];
  for (const holder of holders) {
    statements.push({
      sql: "INSERT INTO whale_holders (mint, wallet, rank, percentage, value_usd, label, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      args: [mint, holder.wallet, holder.rank, holder.percentage, holder.valueUsd, holder.label, now],
    });
  }
  statements.push(checkStatement(mint, "holders", now));
  await client.batch(statements, "write");
}

function checkStatement(mint: string, kind: WhaleListKind, now: number): InStatement {
  return {
    sql: "INSERT INTO whale_list_checks (mint, kind, checked_at) VALUES (?, ?, ?) ON CONFLICT(mint, kind) DO UPDATE SET checked_at = excluded.checked_at",
    args: [mint, kind, now],
  };
}

/** Records a read that gave no list (the source does not cover the token): asked again after the usual wait. */
export async function markListChecked(client: Client, mint: string, kind: WhaleListKind, now: number): Promise<void> {
  await client.execute(checkStatement(mint, kind, now));
}

/** The followed tokens whose `kind` list is due (never read first, then the longest ago), at most `limit`. */
export async function dueListMints(
  client: Client,
  followed: readonly string[],
  kind: WhaleListKind,
  everyMs: number,
  now: number,
  limit: number,
): Promise<string[]> {
  if (followed.length === 0 || limit <= 0) return [];
  const result = await client.execute({
    sql: `SELECT mint, checked_at FROM whale_list_checks WHERE kind = ? AND mint IN (${placeholders(followed.length)})`,
    args: [kind, ...followed],
  });
  const checked = new Map(rowsOf(result).map((row) => [String(row.mint), num(row.checked_at) ?? 0]));
  return followed
    .filter((mint) => !checked.has(mint) || now - (checked.get(mint) ?? 0) >= everyMs)
    .sort((a, b) => (checked.get(a) ?? -1) - (checked.get(b) ?? -1) || a.localeCompare(b))
    .slice(0, limit);
}

/** Wallets behind recent large trades whose age was never read, largest trade first. */
export async function walletsWithoutAge(client: Client, now: number, minUsd: number, limit: number): Promise<string[]> {
  if (limit <= 0) return [];
  const result = await client.execute({
    sql: `SELECT wallet, MAX(volume_usd) AS largest FROM whale_trades
          WHERE at >= ? AND volume_usd >= ? AND wallet IS NOT NULL
            AND wallet NOT IN (SELECT wallet FROM whale_wallets)
          GROUP BY wallet ORDER BY largest DESC, wallet LIMIT ?`,
    args: [now - WHALE_WINDOW_MS, minUsd, limit],
  });
  return rowsOf(result).map((row) => String(row.wallet));
}

/** Stores what the blockchain said about wallets' ages. One write round trip. */
export async function saveWalletAges(client: Client, ages: ReadonlyArray<{ wallet: string } & WalletAge>, now: number): Promise<void> {
  if (ages.length === 0) return;
  await client.batch(
    ages.map((age) => ({
      sql: `INSERT INTO whale_wallets (wallet, first_tx_at, oldest_seen_at, checked_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(wallet) DO UPDATE SET first_tx_at = excluded.first_tx_at, oldest_seen_at = excluded.oldest_seen_at, checked_at = excluded.checked_at`,
      args: [age.wallet, age.firstTxAt, age.oldestSeenAt, now],
    })),
    "write",
  );
}

function side(value: unknown): WhaleSide | null {
  return value === "buy" || value === "sell" ? value : null;
}

function symbolOf(row: Record<string, unknown>): string {
  return text(row.symbol) ?? `${String(row.mint).slice(0, 4)}…`;
}

/** The facts behind each wallet's labels (at most MAX_LABEL_WALLETS wallets). One read round trip. */
export async function walletFacts(client: Client, wallets: readonly string[], now: number): Promise<Map<string, WalletFacts>> {
  const unique = [...new Set(wallets)].slice(0, MAX_LABEL_WALLETS);
  const facts = new Map<string, WalletFacts & { trades: WalletFacts["trades"][number][]; traders: WalletTraderFact[]; holders: WalletFacts["holders"][number][] }>();
  if (unique.length === 0) return facts;
  for (const wallet of unique) facts.set(wallet, { trades: [], traders: [], holders: [], firstTxAt: null });
  const list = placeholders(unique.length);
  const [trades, traders, holders, ages] = await client.batch(
    [
      { sql: `SELECT wallet, mint, side, volume_usd, at FROM whale_trades WHERE wallet IN (${list}) AND at >= ?`, args: [...unique, now - LABEL_WINDOW_MS] },
      {
        sql: `SELECT t.wallet, t.mint, k.symbol, t.realized_pnl, t.unrealized_pnl, t.name, t.label FROM whale_traders t
              LEFT JOIN whale_tokens k ON k.mint = t.mint WHERE t.wallet IN (${list})`,
        args: unique,
      },
      {
        sql: `SELECT h.wallet, h.mint, k.symbol, h.percentage, h.label FROM whale_holders h
              LEFT JOIN whale_tokens k ON k.mint = h.mint WHERE h.wallet IN (${list})`,
        args: unique,
      },
      { sql: `SELECT wallet, first_tx_at FROM whale_wallets WHERE wallet IN (${list})`, args: unique },
    ],
    "read",
  );
  for (const row of rowsOf(trades)) {
    const entry = facts.get(String(row.wallet));
    const tradeSide = side(row.side);
    const volumeUsd = num(row.volume_usd);
    const at = num(row.at);
    if (entry && tradeSide && volumeUsd !== null && at !== null) entry.trades.push({ mint: String(row.mint), side: tradeSide, volumeUsd, at });
  }
  for (const row of rowsOf(traders)) {
    facts.get(String(row.wallet))?.traders.push({
      mint: String(row.mint),
      symbol: symbolOf(row),
      realizedPnl: num(row.realized_pnl),
      unrealizedPnl: num(row.unrealized_pnl),
      name: text(row.name),
      label: text(row.label),
    });
  }
  for (const row of rowsOf(holders)) {
    facts.get(String(row.wallet))?.holders.push({ mint: String(row.mint), symbol: symbolOf(row), percentage: num(row.percentage), label: text(row.label) });
  }
  for (const row of rowsOf(ages)) {
    const entry = facts.get(String(row.wallet));
    if (entry) entry.firstTxAt = num(row.first_tx_at);
  }
  return facts;
}

/** Labels of the wallets that have any (at most MAX_LABEL_WALLETS wallets). */
export async function walletLabelsFor(client: Client, wallets: readonly string[], now: number): Promise<Record<string, WalletLabel[]>> {
  const labels: Record<string, WalletLabel[]> = {};
  for (const [wallet, facts] of await walletFacts(client, wallets, now)) {
    const found = walletLabels(facts, now);
    if (found.length > 0) labels[wallet] = found;
  }
  return labels;
}

/** One wallet on the leaderboards. */
export interface WalletSummary {
  wallet: string;
  /** Whale trades over the last 7 days (USD). */
  volumeUsd: number;
  buyUsd: number;
  sellUsd: number;
  trades: number;
  /** The tokens it traded most (mints), at most 3. */
  topMints: string[];
  lastAt: number | null;
  /** Realized profit summed over the followed tokens' top-trader lists, or null when it is on none. */
  realizedPnl: number | null;
  /** Followed tokens where it realized at least PROFIT_USD. */
  profitableTokens: number;
  /** The tokens it realized the most profit in (mints), at most 3. */
  profitMints: string[];
}

export interface WalletBoard {
  /** The wallets with the most whale trading over 7 days. */
  active: WalletSummary[];
  /** The wallets with the most realized profit across the followed tokens' top-trader lists. */
  smart: WalletSummary[];
  labels: Record<string, WalletLabel[]>;
  tokens: WhaleToken[];
}

function tokenFrom(row: Record<string, unknown>): WhaleToken {
  return { mint: String(row.mint), slug: String(row.slug), symbol: String(row.symbol), name: String(row.name), image: text(row.image) };
}

/** The two wallet leaderboards (`limit` each). Two read round trips. */
export async function readWalletBoard(client: Client, now: number, limit: number): Promise<WalletBoard> {
  const since = now - LABEL_WINDOW_MS;
  const [active, smart] = await client.batch(
    [
      {
        sql: `SELECT wallet, SUM(volume_usd) AS volume, SUM(CASE WHEN side = 'buy' THEN volume_usd ELSE 0 END) AS buy_usd,
                SUM(CASE WHEN side = 'sell' THEN volume_usd ELSE 0 END) AS sell_usd, COUNT(*) AS n, MAX(at) AS last_at
              FROM whale_trades WHERE at >= ? AND wallet IS NOT NULL AND id NOT LIKE ?
              GROUP BY wallet ORDER BY volume DESC, wallet LIMIT ?`,
        args: [since, REALTIME_ID_PATTERN, limit],
      },
      {
        sql: `SELECT wallet, SUM(realized_pnl) AS pnl FROM whale_traders WHERE realized_pnl >= ?
              GROUP BY wallet ORDER BY pnl DESC, wallet LIMIT ?`,
        args: [PROFIT_USD, limit],
      },
    ],
    "read",
  );
  const wallets = [...new Set([...rowsOf(active), ...rowsOf(smart)].map((row) => String(row.wallet)))];
  const summaries = await walletSummaries(client, wallets, since);
  const pick = (rows: Array<Record<string, unknown>>) => rows.flatMap((row) => summaries.get(String(row.wallet)) ?? []);
  const labels = await walletLabelsFor(client, wallets, now);
  const mints = [...new Set([...summaries.values()].flatMap((summary) => [...summary.topMints, ...summary.profitMints]))];
  return { active: pick(rowsOf(active)), smart: pick(rowsOf(smart)), labels, tokens: await tokensFor(client, mints) };
}

async function walletSummaries(client: Client, wallets: readonly string[], since: number): Promise<Map<string, WalletSummary>> {
  const out = new Map<string, WalletSummary>();
  if (wallets.length === 0) return out;
  const list = placeholders(wallets.length);
  const [byToken, pnl] = await client.batch(
    [
      {
        sql: `SELECT wallet, mint, SUM(volume_usd) AS volume, SUM(CASE WHEN side = 'buy' THEN volume_usd ELSE 0 END) AS buy_usd,
                SUM(CASE WHEN side = 'sell' THEN volume_usd ELSE 0 END) AS sell_usd, COUNT(*) AS n, MAX(at) AS last_at
              FROM whale_trades WHERE at >= ? AND wallet IN (${list}) AND id NOT LIKE ? GROUP BY wallet, mint`,
        args: [since, ...wallets, REALTIME_ID_PATTERN],
      },
      { sql: `SELECT wallet, mint, realized_pnl FROM whale_traders WHERE wallet IN (${list}) AND realized_pnl IS NOT NULL`, args: [...wallets] },
    ],
    "read",
  );
  for (const wallet of wallets) {
    out.set(wallet, { wallet, volumeUsd: 0, buyUsd: 0, sellUsd: 0, trades: 0, topMints: [], lastAt: null, realizedPnl: null, profitableTokens: 0, profitMints: [] });
  }
  const volumes = new Map<string, Array<[string, number]>>();
  for (const row of rowsOf(byToken)) {
    const summary = out.get(String(row.wallet));
    if (!summary) continue;
    const volume = num(row.volume) ?? 0;
    summary.volumeUsd += volume;
    summary.buyUsd += num(row.buy_usd) ?? 0;
    summary.sellUsd += num(row.sell_usd) ?? 0;
    summary.trades += num(row.n) ?? 0;
    const last = num(row.last_at);
    if (last !== null) summary.lastAt = Math.max(summary.lastAt ?? 0, last);
    volumes.set(summary.wallet, [...(volumes.get(summary.wallet) ?? []), [String(row.mint), volume]]);
  }
  for (const [wallet, list] of volumes) {
    const summary = out.get(wallet);
    if (summary) summary.topMints = list.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([mint]) => mint);
  }
  const profits = new Map<string, Array<[string, number]>>();
  for (const row of rowsOf(pnl)) {
    const summary = out.get(String(row.wallet));
    const value = num(row.realized_pnl);
    if (!summary || value === null) continue;
    summary.realizedPnl = (summary.realizedPnl ?? 0) + value;
    if (value >= PROFIT_USD) summary.profitableTokens += 1;
    profits.set(summary.wallet, [...(profits.get(summary.wallet) ?? []), [String(row.mint), value]]);
  }
  for (const [wallet, list] of profits) {
    const summary = out.get(wallet);
    if (summary) summary.profitMints = list.filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([mint]) => mint);
  }
  return out;
}

async function tokensFor(client: Client, mints: readonly string[]): Promise<WhaleToken[]> {
  if (mints.length === 0) return [];
  const result = await client.execute({
    sql: `SELECT mint, slug, symbol, name, image FROM whale_tokens WHERE mint IN (${placeholders(mints.length)})`,
    args: [...mints],
  });
  return rowsOf(result).map(tokenFrom);
}

/** A wallet as the app knows it: labels, its whale trades of 7 days, and its place in followed tokens' lists. */
export interface WalletProfile {
  wallet: string;
  labels: WalletLabel[];
  trades: WhaleFeedTrade[];
  tokens: WhaleToken[];
  traders: Array<TopTrader & { mint: string; checkedAt: number }>;
  holders: Array<TopHolder & { mint: string; checkedAt: number }>;
  /** The first transaction when known exactly, else null; `ageCheckedAt` says whether the chain was asked. */
  firstTxAt: number | null;
  oldestSeenAt: number | null;
  ageCheckedAt: number | null;
  profitable: boolean;
}

/** One wallet's profile from the database. Two read round trips. */
export async function readWalletProfile(client: Client, wallet: string, now: number): Promise<WalletProfile> {
  const [trades, traders, holders, age] = await client.batch(
    [
      {
        sql: `SELECT id, mint, tx_hash, wallet, side, volume_usd, token_amount, price_usd, pool_address, dex, at FROM whale_trades
              WHERE wallet = ? AND at >= ? ORDER BY at DESC, id LIMIT 200`,
        args: [wallet, now - LABEL_WINDOW_MS],
      },
      {
        sql: `SELECT mint, wallet, realized_pnl, unrealized_pnl, buy_usd, sell_usd, buys, sells, name, label, type, checked_at
              FROM whale_traders WHERE wallet = ? ORDER BY realized_pnl DESC`,
        args: [wallet],
      },
      { sql: "SELECT mint, wallet, rank, percentage, value_usd, label, checked_at FROM whale_holders WHERE wallet = ? ORDER BY percentage DESC", args: [wallet] },
      { sql: "SELECT first_tx_at, oldest_seen_at, checked_at FROM whale_wallets WHERE wallet = ?", args: [wallet] },
    ],
    "read",
  );
  const tradeList: WhaleFeedTrade[] = rowsOf(trades).flatMap((row) => {
    const tradeSide = side(row.side);
    const volumeUsd = num(row.volume_usd);
    const at = num(row.at);
    const txHash = text(row.tx_hash);
    if (!tradeSide || volumeUsd === null || at === null || !txHash) return [];
    return [
      {
        id: String(row.id),
        mint: String(row.mint),
        txHash,
        wallet: text(row.wallet),
        side: tradeSide,
        volumeUsd,
        tokenAmount: num(row.token_amount),
        priceUsd: num(row.price_usd),
        poolAddress: text(row.pool_address),
        dex: text(row.dex),
        at,
      },
    ];
  });
  const traderList = rowsOf(traders).map((row) => ({
    mint: String(row.mint),
    wallet,
    realizedPnl: num(row.realized_pnl),
    unrealizedPnl: num(row.unrealized_pnl),
    buyUsd: num(row.buy_usd),
    sellUsd: num(row.sell_usd),
    buys: num(row.buys),
    sells: num(row.sells),
    name: text(row.name),
    label: text(row.label),
    type: text(row.type),
    checkedAt: num(row.checked_at) ?? 0,
  }));
  const holderList = rowsOf(holders).map((row) => ({
    mint: String(row.mint),
    wallet,
    rank: num(row.rank),
    percentage: num(row.percentage),
    valueUsd: num(row.value_usd),
    label: text(row.label),
    checkedAt: num(row.checked_at) ?? 0,
  }));
  const ageRow = rowsOf(age)[0];
  const mints = [...new Set([...tradeList.map((trade) => trade.mint), ...traderList.map((row) => row.mint), ...holderList.map((row) => row.mint)])];
  const facts = (await walletFacts(client, [wallet], now)).get(wallet);
  return {
    wallet,
    labels: facts ? walletLabels(facts, now) : [],
    trades: tradeList,
    tokens: await tokensFor(client, mints),
    traders: traderList,
    holders: holderList,
    firstTxAt: num(ageRow?.first_tx_at),
    oldestSeenAt: num(ageRow?.oldest_seen_at),
    ageCheckedAt: num(ageRow?.checked_at),
    profitable: isProfitable(traderList),
  };
}

/** A followed token's top traders and holders with their labels (for its token page). */
export interface TokenWhaleLists {
  followed: boolean;
  traders: Array<TopTrader & { checkedAt: number }>;
  holders: Array<TopHolder & { checkedAt: number }>;
}

/** A token's stored top traders (by realized profit, at most `limit`) and top holders. One read round trip. */
export async function readTokenLists(client: Client, mint: string, limit: number): Promise<TokenWhaleLists> {
  const [followed, traders, holders] = await client.batch(
    [
      { sql: "SELECT 1 FROM whale_tokens WHERE mint = ?", args: [mint] },
      {
        sql: `SELECT wallet, realized_pnl, unrealized_pnl, buy_usd, sell_usd, buys, sells, name, label, type, checked_at
              FROM whale_traders WHERE mint = ? ORDER BY realized_pnl DESC, wallet LIMIT ?`,
        args: [mint, limit],
      },
      { sql: "SELECT wallet, rank, percentage, value_usd, label, checked_at FROM whale_holders WHERE mint = ? ORDER BY percentage DESC, wallet LIMIT ?", args: [mint, limit] },
    ],
    "read",
  );
  return {
    followed: followed.rows.length > 0,
    traders: rowsOf(traders).map((row) => ({
      wallet: String(row.wallet),
      realizedPnl: num(row.realized_pnl),
      unrealizedPnl: num(row.unrealized_pnl),
      buyUsd: num(row.buy_usd),
      sellUsd: num(row.sell_usd),
      buys: num(row.buys),
      sells: num(row.sells),
      name: text(row.name),
      label: text(row.label),
      type: text(row.type),
      checkedAt: num(row.checked_at) ?? 0,
    })),
    holders: rowsOf(holders).map((row) => ({
      wallet: String(row.wallet),
      rank: num(row.rank),
      percentage: num(row.percentage),
      valueUsd: num(row.value_usd),
      label: text(row.label),
      checkedAt: num(row.checked_at) ?? 0,
    })),
  };
}

/** A stored full wallet lookup younger than `maxAgeMs`, or null. */
export async function storedWalletLookup(client: Client, wallet: string, now: number, maxAgeMs: number = LOOKUP_REUSE_MS): Promise<WalletLookup | null> {
  const result = await client.execute({ sql: "SELECT json, fetched_at FROM whale_wallet_lookups WHERE wallet = ?", args: [wallet] });
  const row = rowsOf(result)[0];
  const fetchedAt = num(row?.fetched_at);
  if (!row || fetchedAt === null || now - fetchedAt > maxAgeMs) return null;
  try {
    const lookup = JSON.parse(String(row.json)) as WalletLookup;
    return lookup && typeof lookup === "object" && Array.isArray(lookup.holdings) ? lookup : null;
  } catch {
    return null;
  }
}

export async function saveWalletLookup(client: Client, wallet: string, lookup: WalletLookup): Promise<void> {
  await client.execute({
    sql: "INSERT INTO whale_wallet_lookups (wallet, json, fetched_at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET json = excluded.json, fetched_at = excluded.fetched_at",
    args: [wallet, JSON.stringify(lookup), lookup.fetchedAt],
  });
}

/** Cleanup statements (bounded): old traders and holders lists and their checks, old wallet ages and lookups. */
export function staleWalletCleanup(now: number, limit: number): InStatement[] {
  const lists = now - LIST_RETENTION_MS;
  return [
    { sql: "DELETE FROM whale_traders WHERE rowid IN (SELECT rowid FROM whale_traders WHERE checked_at < ? LIMIT ?)", args: [lists, limit] },
    { sql: "DELETE FROM whale_holders WHERE rowid IN (SELECT rowid FROM whale_holders WHERE checked_at < ? LIMIT ?)", args: [lists, limit] },
    { sql: "DELETE FROM whale_list_checks WHERE rowid IN (SELECT rowid FROM whale_list_checks WHERE checked_at < ? LIMIT ?)", args: [lists, limit] },
    { sql: "DELETE FROM whale_wallets WHERE wallet IN (SELECT wallet FROM whale_wallets WHERE checked_at < ? ORDER BY checked_at LIMIT ?)", args: [now - WALLET_AGE_RETENTION_MS, limit] },
    { sql: "DELETE FROM whale_wallet_lookups WHERE wallet IN (SELECT wallet FROM whale_wallet_lookups WHERE fetched_at < ? LIMIT ?)", args: [now - LOOKUP_RETENTION_MS, limit] },
  ];
}
