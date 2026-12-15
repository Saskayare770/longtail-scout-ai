import type { Client, InStatement } from "@libsql/client";
import { safeImageUrl } from "@/lib/data/coingecko/images";
import { walletLabelsFor } from "@/lib/data/whales/wallets";
import { PROFIT_USD } from "@/lib/whale-labels";
import { REALTIME_ID_PATTERN } from "@/lib/whale-realtime";
import {
  WHALE_TOKEN_COUNT,
  WHALE_WATCH_MAX,
  WHALE_WINDOW_HOURS,
  type WatchedMint,
  type WhaleFeed,
  type WhaleFeedTrade,
  type WhaleFlow,
  type WhalePick,
  type WhaleQuery,
  type WhaleSchedule,
  type WhaleSide,
  type WhaleToken,
  type WhaleTrade,
} from "@/lib/whales";

/**
 * Database access for whale trades (tables whale_tokens and whale_trades,
 * see ./schema.ts). All SQL uses bound parameters.
 */

const HOUR_MS = 3_600_000;

/** Trades, and tokens no longer picked, are deleted after this (src/lib/db/cleanup.ts). */
export const WHALE_RETENTION_MS = 7 * 24 * HOUR_MS;
/**
 * A token stays followed this long after the last pick that chose it, so a coin that drops out of the
 * top pools for a while is not dropped at once (and the followed set fills up to WHALE_TOKEN_COUNT).
 */
export const WHALE_KEEP_MS = 3 * HOUR_MS;
/** The feed's window. */
export const WHALE_WINDOW_MS = WHALE_WINDOW_HOURS * HOUR_MS;

const LEASE_NAME = "whale_lease";
const PICKED_NAME = "whale_picked_at";

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Records a new pick: every picked token gets `picked_at = now` (and its
 * current name, symbol, logo and on-chain volume), and the pick time is stored, so
 * tokens left out stop being refreshed but still name their older trades.
 * One write round trip.
 */
export async function syncWhaleTokens(client: Client, tokens: readonly WhalePick[], now: number): Promise<number> {
  if (tokens.length === 0) return 0;
  const statements: InStatement[] = tokens.map((token) => ({
    sql: `INSERT INTO whale_tokens (mint, slug, symbol, name, image, volume_24h, picked_at) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(mint) DO UPDATE SET
            slug = excluded.slug, symbol = excluded.symbol, name = excluded.name, image = excluded.image,
            volume_24h = excluded.volume_24h, picked_at = excluded.picked_at`,
    args: [token.mint, token.slug, token.symbol, token.name, safeImageUrl(token.image), token.volume24h, now],
  }));
  statements.push({
    sql: "INSERT INTO app_secrets (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
    args: [PICKED_NAME, String(now)],
  });
  await client.batch(statements, "write");
  return tokens.length;
}

/** When the followed tokens were last picked (epoch ms), or null. */
export async function lastPickedAt(client: Client): Promise<number | null> {
  const result = await client.execute({ sql: "SELECT value FROM app_secrets WHERE name = ?", args: [PICKED_NAME] });
  return num((result.rows[0] as unknown as { value?: unknown } | undefined)?.value);
}

interface PickRow {
  mint: string;
  pickedAt: number;
  volume: number | null;
}

/**
 * The followed tokens: those picked within WHALE_KEEP_MS of the newest pick (`latest`), the newest pick's
 * first, then by the volume they were picked with, at most `count`.
 */
export function followedMints(rows: readonly PickRow[], latest: number | null, count: number = WHALE_TOKEN_COUNT): Set<string> {
  if (latest === null) return new Set();
  return new Set(
    rows
      .filter((row) => row.pickedAt >= latest - WHALE_KEEP_MS)
      .sort((a, b) => Number(b.pickedAt === latest) - Number(a.pickedAt === latest) || (b.volume ?? -1) - (a.volume ?? -1) || a.mint.localeCompare(b.mint))
      .slice(0, Math.max(0, count))
      .map((row) => row.mint),
  );
}

/**
 * The followed tokens with the watched ones: tokens accounts get whale alerts for come first (the most
 * watched first, at most WHALE_WATCH_MAX, only those with a stored row), then followedMints fills the
 * remaining places up to `count` from the picks. `watched` is the part that is followed because of alerts.
 */
export function followedTokens(
  rows: readonly PickRow[],
  latest: number | null,
  watch: readonly WatchedMint[],
  count: number = WHALE_TOKEN_COUNT,
): { followed: Set<string>; watched: Set<string> } {
  const stored = new Set(rows.map((row) => row.mint));
  const watched = new Set(
    watch
      .filter((entry) => stored.has(entry.mint))
      .sort((a, b) => b.users - a.users || a.mint.localeCompare(b.mint))
      .slice(0, Math.max(0, Math.min(WHALE_WATCH_MAX, count)))
      .map((entry) => entry.mint),
  );
  const picked = followedMints(
    rows.filter((row) => !watched.has(row.mint)),
    latest,
    count - watched.size,
  );
  return { followed: new Set([...watched, ...picked]), watched };
}

function watchFrom(rows: unknown): WatchedMint[] {
  return (rows as Array<Record<string, unknown>>).flatMap((row) => {
    const users = num(row.users);
    return typeof row.mint === "string" && users !== null && users > 0 ? [{ mint: row.mint, users }] : [];
  });
}

/** Each followed token's reading state: when it was last read and its whale trades of the last 24 hours. One read round trip. */
export async function whaleSchedule(client: Client, now: number): Promise<WhaleSchedule[]> {
  const [picked, rows, watch] = await client.batch(
    [
      { sql: "SELECT value FROM app_secrets WHERE name = ?", args: [PICKED_NAME] },
      {
        sql: `SELECT t.mint, t.picked_at, t.volume_24h, t.checked_at,
                (SELECT COUNT(*) FROM whale_trades w WHERE w.mint = t.mint AND w.at >= ?) AS trades
              FROM whale_tokens t
              WHERE t.picked_at >= (SELECT CAST(value AS INTEGER) FROM app_secrets WHERE name = ?) - ?
                 OR t.mint IN (SELECT mint FROM whale_watch)`,
        args: [now - WHALE_WINDOW_MS, PICKED_NAME, WHALE_KEEP_MS],
      },
      { sql: "SELECT mint, users FROM whale_watch", args: [] },
    ],
    "read",
  );
  const latest = num((picked.rows[0] as unknown as { value?: unknown } | undefined)?.value);
  const records = (rows.rows as unknown as Array<Record<string, unknown>>).map((row) => ({
    mint: String(row.mint),
    pickedAt: num(row.picked_at) ?? 0,
    volume: num(row.volume_24h),
    checkedAt: num(row.checked_at),
    trades: num(row.trades) ?? 0,
  }));
  const { followed, watched } = followedTokens(records, latest, watchFrom(watch.rows));
  return records
    .filter((row) => followed.has(row.mint))
    .map((row) => ({ mint: row.mint, checkedAt: row.checkedAt, trades24h: row.trades, watched: watched.has(row.mint) }));
}

/** What the watch sync starts from: the stored watch set, and every stored token's mint by its slug. One read round trip. */
export async function readWhaleWatch(client: Client): Promise<{ watched: WatchedMint[]; mintBySlug: Map<string, string> }> {
  const [watch, tokens] = await client.batch(
    [
      { sql: "SELECT mint, users FROM whale_watch", args: [] },
      { sql: "SELECT mint, slug FROM whale_tokens", args: [] },
    ],
    "read",
  );
  const mintBySlug = new Map<string, string>();
  for (const row of tokens.rows as unknown as Array<Record<string, unknown>>) mintBySlug.set(String(row.slug), String(row.mint));
  return { watched: watchFrom(watch.rows), mintBySlug };
}

/** Whether two watch sets hold the same tokens with the same counts. */
export function sameWatch(a: readonly WatchedMint[], b: readonly WatchedMint[]): boolean {
  if (a.length !== b.length) return false;
  const counts = new Map(a.map((entry) => [entry.mint, entry.users]));
  return b.every((entry) => counts.get(entry.mint) === entry.users);
}

/**
 * Replaces the watch set, and stores the tokens it adds (named, picked_at 0: followed because of alerts,
 * not picked) unless they are stored already. One write round trip.
 */
export async function syncWhaleWatch(client: Client, watched: readonly WatchedMint[], added: readonly WhaleToken[], now: number): Promise<void> {
  const statements: InStatement[] = added.map((token) => ({
    sql: `INSERT INTO whale_tokens (mint, slug, symbol, name, image, volume_24h, picked_at) VALUES (?, ?, ?, ?, ?, NULL, 0)
          ON CONFLICT(mint) DO NOTHING`,
    args: [token.mint, token.slug, token.symbol, token.name, safeImageUrl(token.image)],
  }));
  statements.push({ sql: "DELETE FROM whale_watch", args: [] });
  for (const entry of watched) {
    statements.push({ sql: "INSERT INTO whale_watch (mint, users, synced_at) VALUES (?, ?, ?)", args: [entry.mint, entry.users, now] });
  }
  await client.batch(statements, "write");
}

/**
 * Stores a token's trades (already-known trades are kept as they are) and
 * marks the token as read. A trade that arrived in real time first is
 * replaced by this row, which keeps that row's saved_at (so it does not
 * alert again). Returns how many rows were written.
 */
export async function saveWhaleTrades(client: Client, mint: string, trades: readonly WhaleTrade[], now: number): Promise<number> {
  const statements: InStatement[] = trades.flatMap((trade) => {
    const realtimeId = `${mint}:rt:${trade.txHash}`;
    return [
      {
        sql: `INSERT INTO whale_trades (id, mint, tx_hash, wallet, side, volume_usd, token_amount, price_usd, pool_address, dex, at, saved_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT saved_at FROM whale_trades WHERE id = ?), ?))
              ON CONFLICT(id) DO NOTHING`,
        args: [trade.id, mint, trade.txHash, trade.wallet, trade.side, trade.volumeUsd, trade.tokenAmount, trade.priceUsd, trade.poolAddress, trade.dex, trade.at, realtimeId, now],
      },
      { sql: "DELETE FROM whale_trades WHERE id = ?", args: [realtimeId] },
    ];
  });
  statements.push({ sql: "UPDATE whale_tokens SET checked_at = ? WHERE mint = ?", args: [now, mint] });
  const results = await client.batch(statements, "write");
  return results.filter((_, index) => index < trades.length * 2 && index % 2 === 0).reduce((sum, result) => sum + result.rowsAffected, 0);
}

/** Marks a token as read without trades (the source answered that it has none here). */
export async function markWhaleChecked(client: Client, mint: string, now: number): Promise<void> {
  await client.execute({ sql: "UPDATE whale_tokens SET checked_at = ? WHERE mint = ?", args: [now, mint] });
}

function side(value: unknown): WhaleSide | null {
  return value === "buy" || value === "sell" ? value : null;
}

/**
 * The feed for a query: the newest trades of the last WHALE_WINDOW_MS at or
 * above the minimum (side and token filters applied), each followed token's
 * buys and sells at that minimum (all tokens, both sides), the tokens they
 * belong to, and when the followed tokens were last read. One read round trip.
 */
export async function readWhaleFeed(client: Client, query: WhaleQuery, now: number): Promise<WhaleFeed> {
  const since = now - WHALE_WINDOW_MS;
  const sideFilter = query.side === "all" ? null : query.side;
  const [picked, tradeRows, flowRows, tokenRows, watchRows] = await client.batch(
    [
      { sql: "SELECT value FROM app_secrets WHERE name = ?", args: [PICKED_NAME] },
      {
        sql: `SELECT id, mint, tx_hash, wallet, side, volume_usd, token_amount, price_usd, pool_address, dex, at FROM whale_trades
              WHERE at >= ? AND volume_usd >= ? AND (? IS NULL OR side = ?) AND (? IS NULL OR mint = ?)
                AND (? = 0 OR wallet IN (SELECT wallet FROM whale_traders WHERE realized_pnl >= ?))
                AND id NOT LIKE ?
              ORDER BY at DESC, id
              LIMIT ?`,
        args: [since, query.min, sideFilter, sideFilter, query.mint, query.mint, query.smart ? 1 : 0, PROFIT_USD, REALTIME_ID_PATTERN, query.limit],
      },
      {
        sql: `SELECT mint, side, SUM(volume_usd) AS usd, COUNT(*) AS n, COUNT(DISTINCT wallet) AS wallets,
                SUM(CASE WHEN wallet IN (SELECT wallet FROM whale_traders WHERE realized_pnl >= ?) THEN volume_usd ELSE 0 END) AS smart_usd
              FROM whale_trades
              WHERE at >= ? AND volume_usd >= ? AND id NOT LIKE ?
              GROUP BY mint, side`,
        args: [PROFIT_USD, since, query.min, REALTIME_ID_PATTERN],
      },
      { sql: "SELECT mint, slug, symbol, name, image, volume_24h, picked_at, checked_at FROM whale_tokens", args: [] },
      { sql: "SELECT mint, users FROM whale_watch", args: [] },
    ],
    "read",
  );

  const trades: WhaleFeedTrade[] = [];
  for (const row of tradeRows.rows as unknown as Array<Record<string, unknown>>) {
    const tradeSide = side(row.side);
    const volumeUsd = num(row.volume_usd);
    const at = num(row.at);
    const txHash = text(row.tx_hash);
    if (!tradeSide || volumeUsd === null || at === null || !txHash) continue;
    trades.push({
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
    });
  }

  const flows = new Map<string, WhaleFlow>();
  for (const row of flowRows.rows as unknown as Array<Record<string, unknown>>) {
    const mint = String(row.mint);
    const flow = flows.get(mint) ?? { mint, buyUsd: 0, sellUsd: 0, buys: 0, sells: 0, buyers: 0, sellers: 0, smartBuyUsd: 0, smartSellUsd: 0 };
    const usd = num(row.usd) ?? 0;
    const count = num(row.n) ?? 0;
    const wallets = num(row.wallets) ?? 0;
    const smartUsd = num(row.smart_usd) ?? 0;
    if (row.side === "buy") {
      flow.buyUsd += usd;
      flow.buys += count;
      flow.buyers += wallets;
      flow.smartBuyUsd += smartUsd;
    } else if (row.side === "sell") {
      flow.sellUsd += usd;
      flow.sells += count;
      flow.sellers += wallets;
      flow.smartSellUsd += smartUsd;
    }
    flows.set(mint, flow);
  }

  const pickedAt = num((picked.rows[0] as unknown as { value?: unknown } | undefined)?.value);
  const used = new Set([...trades.map((trade) => trade.mint), ...flows.keys()]);
  const records = tokenRows.rows as unknown as Array<Record<string, unknown>>;
  const { followed } = followedTokens(
    records.map((row) => ({ mint: String(row.mint), pickedAt: num(row.picked_at) ?? 0, volume: num(row.volume_24h) })),
    pickedAt,
    watchFrom(watchRows.rows),
  );
  const rows = records
    .map((row) => ({
      token: {
        mint: String(row.mint),
        slug: String(row.slug),
        symbol: String(row.symbol),
        name: String(row.name),
        image: text(row.image),
      } satisfies WhaleToken,
      current: followed.has(String(row.mint)),
      volume: num(row.volume_24h) ?? 0,
      checkedAt: num(row.checked_at),
    }))
    .filter((row) => row.current || used.has(row.token.mint))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.volume - a.volume || a.token.mint.localeCompare(b.token.mint));
  const known = new Set(rows.map((row) => row.token.mint));
  const checked = rows.filter((row) => row.current && row.checkedAt !== null).map((row) => row.checkedAt as number);
  // A trade or flow whose token row is gone (cleanup) cannot be named; leave it out.
  const listed = trades.filter((trade) => known.has(trade.mint));
  const wallets = listed.flatMap((trade) => (trade.wallet ? [trade.wallet] : []));

  return {
    liveOnly: false,
    trades: listed,
    tokens: rows.map((row) => row.token),
    flows: [...flows.values()].filter((flow) => known.has(flow.mint)),
    labels: wallets.length > 0 ? await walletLabelsFor(client, wallets, now) : {},
    updatedAt: checked.length > 0 ? Math.max(...checked) : null,
  };
}

/** One refresh at a time across every instance sharing the database; held until `now + holdMs`. */
export async function acquireWhaleLease(client: Client, now: number, holdMs: number): Promise<boolean> {
  const result = await client.execute({
    sql: `INSERT INTO app_secrets (name, value) VALUES (?, ?)
          ON CONFLICT(name) DO UPDATE SET value = excluded.value WHERE CAST(app_secrets.value AS INTEGER) <= ?`,
    args: [LEASE_NAME, String(now + holdMs), now],
  });
  return result.rowsAffected === 1;
}

/** Frees the lease, keeping the next run from starting before `startedAt + spacingMs`. */
export async function releaseWhaleLease(client: Client, startedAt: number, spacingMs: number): Promise<void> {
  await client.execute({ sql: "UPDATE app_secrets SET value = ? WHERE name = ?", args: [String(startedAt + spacingMs), LEASE_NAME] });
}

/** Cleanup statements (bounded): trades older than the retention, then tokens not picked within it (never a watched one). */
export function staleWhaleCleanup(now: number, limit: number): InStatement[] {
  const before = now - WHALE_RETENTION_MS;
  return [
    {
      sql: "DELETE FROM whale_trades WHERE id IN (SELECT id FROM whale_trades WHERE at < ? ORDER BY at LIMIT ?)",
      args: [before, limit],
    },
    {
      sql: `DELETE FROM whale_tokens WHERE mint IN (
              SELECT mint FROM whale_tokens WHERE picked_at < ?
                AND mint NOT IN (SELECT mint FROM whale_trades)
                AND mint NOT IN (SELECT mint FROM whale_watch)
              ORDER BY picked_at LIMIT ?
            )`,
      args: [before, limit],
    },
  ];
}
