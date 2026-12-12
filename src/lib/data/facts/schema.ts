/**
 * Slow-changing public facts about tracked coins, kept in the app database
 * so every server instance shows them without paying for them again. Part of
 * the one migration batch in src/lib/db/schema.ts. Times are epoch
 * milliseconds. Nothing here is about visitors.
 *
 * - id: CoinGecko coin id; mint: its Solana mint, when known.
 * - seen_at: last time the coin was in the tracked list (synced by the
 *   scheduled refresh at most twice a day; rows unseen for 30 days are
 *   deleted by the cleanup).
 * - listed_at: first day CoinGecko has a market price for the coin.
 * - holders / holders_at: holder count and when the source last updated it.
 * - *_checked_at: when the refresh last asked, so each fact is asked again
 *   only when due (holders daily, a missing listing date weekly).
 */
export const TOKEN_FACT_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS token_facts (
    id TEXT PRIMARY KEY,
    mint TEXT,
    seen_at INTEGER NOT NULL,
    listed_at INTEGER,
    listed_checked_at INTEGER,
    holders INTEGER,
    holders_at INTEGER,
    holders_checked_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS token_facts_seen ON token_facts(seen_at)`,
];
