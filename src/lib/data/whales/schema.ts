/**
 * Whale trades (src/lib/whales.ts), kept in the app database so every
 * server instance serves the feed without asking upstream. Part of the one
 * migration batch in src/lib/db/schema.ts. Times are epoch milliseconds.
 * Everything here is public on-chain data about trades; nothing is about
 * visitors.
 *
 * - whale_tokens: the tokens the feed follows (picked by 24h volume every
 *   few hours; rows not picked for WHALE_RETENTION_MS are deleted by the
 *   cleanup). picked_at is the pick that last chose the token; the current
 *   picks are those of the newest pick (app_secrets "whale_picked_at").
 *   checked_at: when the refresh last read the token's trades.
 * - whale_trades: one row per token and trade (id = mint + the source's
 *   trade id), deleted after WHALE_RETENTION_MS.
 */
export const WHALE_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS whale_tokens (
    mint TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    symbol TEXT NOT NULL,
    name TEXT NOT NULL,
    image TEXT,
    volume_24h REAL,
    picked_at INTEGER NOT NULL,
    checked_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS whale_tokens_picked ON whale_tokens(picked_at)`,
  `CREATE TABLE IF NOT EXISTS whale_trades (
    id TEXT PRIMARY KEY,
    mint TEXT NOT NULL,
    tx_hash TEXT NOT NULL,
    wallet TEXT,
    side TEXT NOT NULL,
    volume_usd REAL NOT NULL,
    token_amount REAL,
    price_usd REAL,
    pool_address TEXT,
    dex TEXT,
    at INTEGER NOT NULL,
    saved_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS whale_trades_at ON whale_trades(at)`,
  `CREATE INDEX IF NOT EXISTS whale_trades_mint_at ON whale_trades(mint, at)`,
];
