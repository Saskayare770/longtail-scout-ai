import type { Client, InStatement } from "@libsql/client";

/**
 * Database access for token facts (table token_facts, see ./schema.ts). All
 * SQL uses bound parameters.
 */

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A coin still counts as tracked this long after the last sync saw it. */
export const ACTIVE_MS = 2 * DAY_MS;
/** Holder counts are asked again after this (a little under a day, so a daily slot never slips). */
export const HOLDERS_REFRESH_MS = 23 * HOUR_MS;
/** Holder counts older than this are not shown. */
export const HOLDERS_MAX_AGE_MS = 3 * DAY_MS;
/** A coin whose listing date could not be found is asked again after a week. */
export const LISTING_RETRY_MS = 7 * DAY_MS;
/** Rows for coins that left the tracked list are deleted after this (src/lib/db/cleanup.ts). */
export const FACTS_RETENTION_MS = 30 * DAY_MS;

const SYNC_BATCH = 200;
const LEASE_NAME = "token_facts_lease";
const SYNCED_NAME = "token_facts_synced_at";

export interface StoredTokenFacts {
  /** First day with a market price (epoch ms), or null. */
  listedAt: number | null;
  /** Holder count, or null when unknown or older than HOLDERS_MAX_AGE_MS. */
  holders: number | null;
}

export interface TrackedCoin {
  id: string;
  mint: string | null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Every coin with a known fact, by coin id. Holder counts past HOLDERS_MAX_AGE_MS are dropped. */
export async function readTokenFacts(client: Client, now: number): Promise<Map<string, StoredTokenFacts>> {
  const result = await client.execute("SELECT id, listed_at, holders, holders_at FROM token_facts WHERE listed_at IS NOT NULL OR holders IS NOT NULL");
  const facts = new Map<string, StoredTokenFacts>();
  for (const row of result.rows as unknown as Array<Record<string, unknown>>) {
    const holdersAt = num(row.holders_at);
    const fresh = holdersAt !== null && now - holdersAt <= HOLDERS_MAX_AGE_MS;
    const entry = { listedAt: num(row.listed_at), holders: fresh ? num(row.holders) : null };
    if (entry.listedAt !== null || entry.holders !== null) facts.set(String(row.id), entry);
  }
  return facts;
}

/**
 * Records the tracked coins: new ones are added, known ones get `seen_at`
 * (and their mint, if it changed — which also forgets the old mint's holder
 * count). In batches, one write round trip each.
 */
export async function syncTokenFacts(client: Client, coins: readonly TrackedCoin[], now: number): Promise<number> {
  for (let start = 0; start < coins.length; start += SYNC_BATCH) {
    const statements: InStatement[] = coins.slice(start, start + SYNC_BATCH).map((coin) => ({
      sql: `INSERT INTO token_facts (id, mint, seen_at) VALUES (?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              seen_at = excluded.seen_at,
              holders = CASE WHEN token_facts.mint IS excluded.mint THEN token_facts.holders ELSE NULL END,
              holders_at = CASE WHEN token_facts.mint IS excluded.mint THEN token_facts.holders_at ELSE NULL END,
              holders_checked_at = CASE WHEN token_facts.mint IS excluded.mint THEN token_facts.holders_checked_at ELSE NULL END,
              mint = excluded.mint`,
      args: [coin.id, coin.mint, now],
    }));
    await client.batch(statements, "write");
  }
  return coins.length;
}

/** Tracked coins never asked for their listing date (or asked over a week ago without an answer), newest first. */
export async function dueListings(client: Client, now: number, limit: number): Promise<string[]> {
  const result = await client.execute({
    sql: `SELECT id FROM token_facts
          WHERE seen_at >= ? AND (listed_checked_at IS NULL OR (listed_at IS NULL AND listed_checked_at < ?))
          ORDER BY listed_checked_at IS NOT NULL, listed_checked_at, id
          LIMIT ?`,
    args: [now - ACTIVE_MS, now - LISTING_RETRY_MS, limit],
  });
  return (result.rows as unknown as Array<{ id: unknown }>).map((row) => String(row.id));
}

/** Tracked coins with a mint whose holder count is due: never asked first, then the oldest. */
export async function dueHolders(client: Client, now: number, limit: number): Promise<TrackedCoin[]> {
  const result = await client.execute({
    sql: `SELECT id, mint FROM token_facts
          WHERE seen_at >= ? AND mint IS NOT NULL AND (holders_checked_at IS NULL OR holders_checked_at < ?)
          ORDER BY holders_checked_at IS NOT NULL, holders_checked_at, id
          LIMIT ?`,
    args: [now - ACTIVE_MS, now - HOLDERS_REFRESH_MS, limit],
  });
  return (result.rows as unknown as Array<{ id: unknown; mint: unknown }>).map((row) => ({ id: String(row.id), mint: String(row.mint) }));
}

/** Stores a listing date (null: the source answered without one). */
export async function saveListing(client: Client, id: string, listedAt: number | null, now: number): Promise<void> {
  await client.execute({
    sql: "UPDATE token_facts SET listed_at = COALESCE(?, listed_at), listed_checked_at = ? WHERE id = ?",
    args: [listedAt, now, id],
  });
}

/**
 * Stores a holder count for the coin's current mint. Without a count (the
 * source answered without one) only the check time moves, so the old count
 * fades out after HOLDERS_MAX_AGE_MS instead of being replaced by nothing.
 */
export async function saveHolders(client: Client, coin: TrackedCoin, count: number | null, updatedAt: number | null, now: number): Promise<void> {
  if (count === null) {
    await client.execute({ sql: "UPDATE token_facts SET holders_checked_at = ? WHERE id = ? AND mint IS ?", args: [now, coin.id, coin.mint] });
    return;
  }
  await client.execute({
    sql: "UPDATE token_facts SET holders = ?, holders_at = ?, holders_checked_at = ? WHERE id = ? AND mint IS ?",
    args: [count, Math.min(updatedAt ?? now, now), now, coin.id, coin.mint],
  });
}

/** When the tracked list was last synced (epoch ms), or null. */
export async function lastSyncedAt(client: Client): Promise<number | null> {
  const result = await client.execute({ sql: "SELECT value FROM app_secrets WHERE name = ?", args: [SYNCED_NAME] });
  return num((result.rows[0] as unknown as { value?: unknown } | undefined)?.value);
}

export async function markSynced(client: Client, now: number): Promise<void> {
  await client.execute({
    sql: "INSERT INTO app_secrets (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
    args: [SYNCED_NAME, String(now)],
  });
}

/** One refresh at a time across every instance sharing the database; held until `now + holdMs`. */
export async function acquireFactsLease(client: Client, now: number, holdMs: number): Promise<boolean> {
  const result = await client.execute({
    sql: `INSERT INTO app_secrets (name, value) VALUES (?, ?)
          ON CONFLICT(name) DO UPDATE SET value = excluded.value WHERE CAST(app_secrets.value AS INTEGER) <= ?`,
    args: [LEASE_NAME, String(now + holdMs), now],
  });
  return result.rowsAffected === 1;
}

/** Frees the lease, keeping the next run from starting before `startedAt + spacingMs` (extra callers of the same schedule skip). */
export async function releaseFactsLease(client: Client, startedAt: number, spacingMs: number): Promise<void> {
  await client.execute({ sql: "UPDATE app_secrets SET value = ? WHERE name = ?", args: [String(startedAt + spacingMs), LEASE_NAME] });
}

/** The cleanup statement for rows of coins that left the tracked list (bounded). */
export function staleFactsCleanup(now: number, limit: number): InStatement {
  return {
    sql: "DELETE FROM token_facts WHERE id IN (SELECT id FROM token_facts WHERE seen_at < ? ORDER BY seen_at LIMIT ?)",
    args: [now - FACTS_RETENTION_MS, limit],
  };
}
