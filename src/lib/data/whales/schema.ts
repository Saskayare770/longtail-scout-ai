/**
 * Whale trades (src/lib/whales.ts), kept in the app database so every
 * server instance serves the feed without asking upstream. Part of the one
 * migration batch in src/lib/db/schema.ts. Times are epoch milliseconds.
 * Everything here is public on-chain data about trades; nothing is about
 * visitors.
 *
 * - whale_tokens: the tokens the feed follows (picked from the Solana pools
 *   with the most 24h volume every 15 minutes; rows not picked for
 *   WHALE_RETENTION_MS and without trades are deleted by the cleanup).
 *   picked_at is the pick that last chose the token; the followed tokens are
 *   those picked within WHALE_KEEP_MS of the newest pick (app_secrets
 *   "whale_picked_at"), newest pick first, at most WHALE_TOKEN_COUNT.
 *   checked_at: when the refresh last read the token's trades.
 *   A token followed only because accounts get whale alerts for it has
 *   picked_at 0 until a pick chooses it.
 * - whale_watch: the tokens accounts get whale alerts for (a token page
 *   switch or their watchlist) and how many accounts, at most
 *   WHALE_WATCH_MAX, replaced whenever the set changes. Followed before the
 *   pick (they take places among WHALE_TOKEN_COUNT); a token in it is never
 *   deleted by the cleanup. Holds token mints and counts, nothing about who.
 * - whale_trades: one row per token and trade (id = mint + the source's
 *   trade id), deleted after WHALE_RETENTION_MS. A trade a followed wallet
 *   made that arrived in real time (./realtime.ts) has id mint + ":rt:" +
 *   signature until the regular reads of a followed token store their own
 *   row for it (which keeps its saved_at, so it never alerts twice); such
 *   rows stay out of the public feed and the leaderboards (they exist only
 *   for followed wallets) but show on the wallet's page and alert.
 * - whale_realtime: the wallets the Helius webhook watches (accounts follow
 *   them for whale alerts), how many accounts follow each (never which),
 *   the day's delivery count and when a too-active wallet may come back.
 * - whale_budget: credits spent per UTC day and kind (./budget.ts), deleted
 *   after BUDGET_KEEP_DAYS.
 * - whale_traders / whale_holders: each followed token's top traders
 *   (realized profit per wallet) and top holders as CoinGecko lists them,
 *   replaced on every read; whale_list_checks: when each list was last read.
 *   Deleted 7 days after their last read.
 * - whale_wallets: what the Solana blockchain says about a trading wallet's
 *   age (first transaction when known); deleted 30 days after the check.
 * - whale_wallet_lookups: a visitor's full wallet lookup (CoinGecko wallet
 *   PnL, balances, trades) kept 30 minutes for reuse (deleted after a day).
 *   It holds public data about the looked-up address, never who asked.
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
  `CREATE TABLE IF NOT EXISTS whale_budget (
    day TEXT NOT NULL,
    kind TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    last_grant INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind)
  )`,
  `CREATE INDEX IF NOT EXISTS whale_trades_wallet ON whale_trades(wallet, at)`,
  `CREATE TABLE IF NOT EXISTS whale_traders (
    mint TEXT NOT NULL,
    wallet TEXT NOT NULL,
    realized_pnl REAL,
    unrealized_pnl REAL,
    buy_usd REAL,
    sell_usd REAL,
    buys INTEGER,
    sells INTEGER,
    name TEXT,
    label TEXT,
    type TEXT,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (mint, wallet)
  )`,
  `CREATE INDEX IF NOT EXISTS whale_traders_wallet ON whale_traders(wallet)`,
  `CREATE INDEX IF NOT EXISTS whale_traders_pnl ON whale_traders(realized_pnl)`,
  `CREATE TABLE IF NOT EXISTS whale_holders (
    mint TEXT NOT NULL,
    wallet TEXT NOT NULL,
    rank INTEGER,
    percentage REAL,
    value_usd REAL,
    label TEXT,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (mint, wallet)
  )`,
  `CREATE INDEX IF NOT EXISTS whale_holders_wallet ON whale_holders(wallet)`,
  `CREATE TABLE IF NOT EXISTS whale_list_checks (
    mint TEXT NOT NULL,
    kind TEXT NOT NULL,
    checked_at INTEGER NOT NULL,
    PRIMARY KEY (mint, kind)
  )`,
  `CREATE TABLE IF NOT EXISTS whale_wallets (
    wallet TEXT PRIMARY KEY,
    first_tx_at INTEGER,
    oldest_seen_at INTEGER,
    checked_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS whale_wallets_checked ON whale_wallets(checked_at)`,
  `CREATE TABLE IF NOT EXISTS whale_watch (
    mint TEXT PRIMARY KEY,
    users INTEGER NOT NULL,
    synced_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS whale_realtime (
    wallet TEXT PRIMARY KEY,
    users INTEGER NOT NULL,
    events_day TEXT,
    events INTEGER NOT NULL DEFAULT 0,
    muted_until INTEGER NOT NULL DEFAULT 0,
    synced_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS whale_wallet_lookups (
    wallet TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  )`,
];
