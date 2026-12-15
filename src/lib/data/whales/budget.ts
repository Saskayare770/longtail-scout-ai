import type { Client, InStatement } from "@libsql/client";

/**
 * A hard daily cap on the CoinGecko credits the whale feed may spend (table
 * whale_budget, one row per UTC day and kind), shared by every server
 * instance and caller. Owner decision 2026-12-15: about 110k credits a month
 * for whales, and no paid plan upgrade, so the caps hold whatever the
 * schedule asks for: once a kind's cap is reached its calls wait for the next
 * UTC day. Calls a page makes for one coin (cached 5 minutes) are not counted
 * here.
 *
 * - trades: one followed token's trades (at most 8 a run, every 5 minutes: about 2,300 a day), and naming
 *   tokens followed for whale alerts (one /tokens/multi call, only when one is new);
 * - pick: the pool list the followed tokens are picked from (3 pages every 15 minutes);
 * - traders: top traders and top holders of followed tokens;
 * - wallet: a visitor's full wallet lookup (3 calls each).
 *
 * 2,500 + 300 + 300 + 450 = 3,550 a day, at most about 110k a month.
 */
export const WHALE_DAILY_CAPS = { trades: 2_500, pick: 300, traders: 300, wallet: 450 } as const;
export type WhaleCreditKind = keyof typeof WHALE_DAILY_CAPS;

/** Rows are deleted by the cleanup after this many days. */
export const BUDGET_KEEP_DAYS = 7;
const DAY_MS = 86_400_000;

/** The UTC day a time belongs to ("2026-12-15"). */
export function budgetDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

export interface CreditGrant {
  /** The day the credits were taken from (to give unused ones back to the same day). */
  day: string;
  granted: number;
}

/**
 * Takes up to `wanted` credits of `kind` for today and returns how many were
 * granted (fewer, or none, near the cap). One atomic statement: SQLite
 * evaluates both assignments with the row's old `used`, so concurrent callers
 * never overspend.
 */
export async function takeWhaleCredits(
  client: Client,
  kind: WhaleCreditKind,
  wanted: number,
  now: number,
  cap: number = WHALE_DAILY_CAPS[kind],
): Promise<CreditGrant> {
  const day = budgetDay(now);
  const want = Math.max(0, Math.floor(wanted));
  if (want === 0) return { day, granted: 0 };
  const [, update] = await client.batch(
    [
      { sql: "INSERT INTO whale_budget (day, kind, used, last_grant) VALUES (?, ?, 0, 0) ON CONFLICT(day, kind) DO NOTHING", args: [day, kind] },
      {
        sql: `UPDATE whale_budget
              SET last_grant = MAX(0, MIN(?, ? - used)), used = used + MAX(0, MIN(?, ? - used))
              WHERE day = ? AND kind = ?
              RETURNING last_grant`,
        args: [want, cap, want, cap, day, kind],
      },
    ],
    "write",
  );
  const granted = Number((update.rows[0] as unknown as { last_grant?: unknown } | undefined)?.last_grant ?? 0);
  return { day, granted: Number.isFinite(granted) ? Math.max(0, Math.min(want, granted)) : 0 };
}

/** Gives back credits that were granted but not spent (a run that ended early). */
export async function returnWhaleCredits(client: Client, kind: WhaleCreditKind, count: number, day: string): Promise<void> {
  const unused = Math.max(0, Math.floor(count));
  if (unused === 0) return;
  await client.execute({ sql: "UPDATE whale_budget SET used = MAX(0, used - ?) WHERE day = ? AND kind = ?", args: [unused, day, kind] });
}

/** Credits used today, per kind. */
export async function whaleCreditsUsed(client: Client, now: number): Promise<Record<WhaleCreditKind, number>> {
  const result = await client.execute({ sql: "SELECT kind, used FROM whale_budget WHERE day = ?", args: [budgetDay(now)] });
  const used: Record<WhaleCreditKind, number> = { trades: 0, pick: 0, traders: 0, wallet: 0 };
  for (const row of result.rows as unknown as Array<{ kind: unknown; used: unknown }>) {
    if (typeof row.kind === "string" && row.kind in used) used[row.kind as WhaleCreditKind] = Number(row.used) || 0;
  }
  return used;
}

/** Cleanup statement (bounded): days older than BUDGET_KEEP_DAYS. */
export function staleBudgetCleanup(now: number, limit: number): InStatement {
  return {
    sql: "DELETE FROM whale_budget WHERE rowid IN (SELECT rowid FROM whale_budget WHERE day < ? ORDER BY day LIMIT ?)",
    args: [budgetDay(now - BUDGET_KEEP_DAYS * DAY_MS), limit],
  };
}
