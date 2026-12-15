import "server-only";
import type { Client, InStatement } from "@libsql/client";
import { newPushRun, pushManyToUser, type PushPayload, type PushRun, type PushSender } from "@/lib/alerts/push";
import { alertPayloads } from "@/lib/alerts/rules";
import { alertEventStatements, getAppSecret, putAppSecret } from "@/lib/alerts/store";
import {
  ACCUMULATION_EVERY_MS,
  ACCUMULATION_WINDOW_MS,
  matchWhaleAlerts,
  watchIdsFrom,
  whaleAlertEvent,
  whaleAlertSettingsFrom,
  WHALE_ALERT_MAX_AGE_MS,
  type AlertTokenInfo,
  type AlertTrade,
  type WhaleAlertSettings,
  type WhaleEvent,
  type WhaleMatch,
} from "@/lib/alerts/whale-rules";
import { walletLabelsFor } from "@/lib/data/whales/wallets";

/**
 * The whale alert run: called by the whale refresh right after it saved new
 * trades (inside its lease, so two runs never read the same window). It
 * claims the window since the last run first (the cursor in app_secrets),
 * so a trade alerts at most once even if a later step fails; then it
 * matches every account with whale alerts on (pure rules in whale-rules.ts),
 * stores the events in each account's alert list (with the accumulation
 * state, one batch per account) and pushes at most MAX_PUSHES_PER_USER
 * notifications per account, or one summary. The real-time deliveries of
 * followed wallets (src/lib/data/whales/realtime.ts) call it too; a lease
 * keeps two runs from reading the same window at once (a run that finds it
 * taken leaves the trades to the next one).
 */

const CURSOR = "whale_alert_cursor";
const MAX_FRESH_TRADES = 2_000;
const MAX_RECENT_TRADES = 5_000;
const PUSH_CONCURRENCY = 4;
const PUSH_BUDGET_MS = 20_000;
const LEASE_NAME = "whale_alert_lease";
/** Longer than a run can take (the push budget plus a few database round trips). */
const LEASE_MS = 60_000;

export interface WhaleAlertSummary {
  /** Accounts with whale alerts on. */
  users: number;
  /** Trades in this run's window. */
  trades: number;
  fired: number;
  pushed: number;
  /** Another run held the lease: nothing was read. */
  busy?: boolean;
}

export interface WhaleAlertDeps {
  send?: PushSender;
  env?: Record<string, string | undefined>;
  run?: PushRun;
  clock?: () => number;
}

interface WhaleAlertUser {
  userId: string;
  settings: WhaleAlertSettings;
  watchIds: ReadonlySet<string>;
}

function parse(value: unknown): unknown {
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Existing accounts whose synced preferences turn whale alerts on (the
 * filter runs in the database; CASE keeps json_extract away from corrupt
 * JSON), with their watchlists. Settings are validated again here.
 */
export async function loadWhaleAlertUsers(client: Client): Promise<WhaleAlertUser[]> {
  const result = await client.execute(
    `SELECT p.user_id AS user_id, p.json AS preferences, w.json AS watchlist
     FROM user_data p
     JOIN users u ON u.id = p.user_id
     LEFT JOIN user_data w ON w.user_id = p.user_id AND w.kind = 'watchlist'
     WHERE p.kind = 'preferences'
       AND (CASE WHEN json_valid(p.json) THEN json_extract(p.json, '$.alerts.whales.enabled') END) = 1
     ORDER BY p.user_id`,
  );
  const out: WhaleAlertUser[] = [];
  for (const row of result.rows as unknown as Array<{ user_id: string; preferences: string; watchlist: string | null }>) {
    const settings = whaleAlertSettingsFrom(parse(row.preferences));
    if (settings) out.push({ userId: String(row.user_id), settings, watchIds: watchIdsFrom(parse(row.watchlist)) });
  }
  return out;
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

function tradeFrom(row: Record<string, unknown>): AlertTrade | null {
  const side = row.side === "buy" || row.side === "sell" ? row.side : null;
  const volumeUsd = Number(row.volume_usd);
  const at = Number(row.at);
  if (!side || !Number.isFinite(volumeUsd) || !Number.isFinite(at)) return null;
  const price = row.price_usd === null ? null : Number(row.price_usd);
  return {
    id: String(row.id),
    mint: String(row.mint),
    wallet: typeof row.wallet === "string" && row.wallet.length > 0 ? row.wallet : null,
    side,
    volumeUsd,
    priceUsd: price !== null && Number.isFinite(price) ? price : null,
    at,
  };
}

const TRADE_COLUMNS = "id, mint, wallet, side, volume_usd, price_usd, at";

function tradesOf(rows: unknown[]): AlertTrade[] {
  return (rows as Array<Record<string, unknown>>).flatMap((row) => tradeFrom(row) ?? []);
}

/** The label a notification names for a wallet: its first (most telling) one. */
function labelText(labels: Record<string, Array<{ text: string }>>, wallet: string | null): string | null {
  return wallet === null ? null : (labels[wallet]?.[0]?.text ?? null);
}

export async function runWhaleAlerts(client: Client, now: number, deps: WhaleAlertDeps = {}): Promise<WhaleAlertSummary> {
  const taken = await client.execute({
    sql: `INSERT INTO app_secrets (name, value) VALUES (?, ?)
          ON CONFLICT(name) DO UPDATE SET value = excluded.value WHERE CAST(app_secrets.value AS INTEGER) <= ?`,
    args: [LEASE_NAME, String(now + LEASE_MS), now],
  });
  if (taken.rowsAffected !== 1) return { users: 0, trades: 0, fired: 0, pushed: 0, busy: true };
  try {
    return await runLocked(client, now, deps);
  } finally {
    await client.execute({ sql: "UPDATE app_secrets SET value = '0' WHERE name = ?", args: [LEASE_NAME] }).catch(() => undefined);
  }
}

async function runLocked(client: Client, now: number, deps: WhaleAlertDeps): Promise<WhaleAlertSummary> {
  const summary: WhaleAlertSummary = { users: 0, trades: 0, fired: 0, pushed: 0 };
  // Claim the window first: whatever happens next, these trades are never looked at again.
  const stored = Number(await getAppSecret(client, CURSOR));
  const from = Number.isFinite(stored) && stored > 0 ? Math.max(stored, now - WHALE_ALERT_MAX_AGE_MS) : now - 1;
  if (from >= now) return summary;
  await putAppSecret(client, CURSOR, String(now));

  const users = await loadWhaleAlertUsers(client);
  summary.users = users.length;
  if (users.length === 0) return summary;

  const fresh = tradesOf(
    (
      await client.execute({
        sql: `SELECT ${TRADE_COLUMNS} FROM whale_trades WHERE saved_at > ? AND saved_at <= ? AND at >= ? ORDER BY at DESC, id LIMIT ?`,
        args: [from, now, now - WHALE_ALERT_MAX_AGE_MS, MAX_FRESH_TRADES],
      })
    ).rows,
  );
  summary.trades = fresh.length;
  if (fresh.length === 0) return summary;

  const mints = [...new Set(fresh.map((trade) => trade.mint))];
  const tokenRows = await client.execute({ sql: `SELECT mint, slug, symbol FROM whale_tokens WHERE mint IN (${placeholders(mints.length)})`, args: mints });
  const tokens = new Map<string, AlertTokenInfo>(
    (tokenRows.rows as unknown as Array<{ mint: string; slug: string; symbol: string }>).map((row) => [String(row.mint), { slug: String(row.slug), symbol: String(row.symbol) }]),
  );

  // Accumulation needs the whole hour before each fresh buy, and when it last fired for each account.
  let recent: AlertTrade[] = [];
  const lastAccumulation = new Map<string, Map<string, number>>();
  if (users.some((user) => user.settings.accumulation)) {
    const buys = fresh.filter((trade) => trade.side === "buy");
    const buyMints = [...new Set(buys.map((trade) => trade.mint))];
    if (buyMints.length > 0) {
      const since = Math.min(...buys.map((trade) => trade.at)) - ACCUMULATION_WINDOW_MS;
      recent = tradesOf(
        (
          await client.execute({
            sql: `SELECT ${TRADE_COLUMNS} FROM whale_trades WHERE mint IN (${placeholders(buyMints.length)}) AND at > ? ORDER BY at DESC LIMIT ?`,
            args: [...buyMints, since, MAX_RECENT_TRADES],
          })
        ).rows,
      );
      const state = await client.execute({
        sql: "SELECT user_id, mint, last_fired_at FROM whale_alert_state WHERE kind = 'whale_accumulation' AND last_fired_at > ?",
        args: [now - ACCUMULATION_EVERY_MS],
      });
      for (const row of state.rows as unknown as Array<{ user_id: string; mint: string; last_fired_at: number }>) {
        const userId = String(row.user_id);
        const map = lastAccumulation.get(userId) ?? new Map<string, number>();
        map.set(String(row.mint), Number(row.last_fired_at));
        lastAccumulation.set(userId, map);
      }
    }
  }

  const matches = new Map<string, WhaleMatch[]>();
  for (const user of users) {
    const found = matchWhaleAlerts({
      fresh,
      recent,
      settings: user.settings,
      watchIds: user.watchIds,
      tokens,
      lastAccumulation: lastAccumulation.get(user.userId) ?? new Map(),
      now,
    });
    if (found.length > 0) matches.set(user.userId, found);
  }
  if (matches.size === 0) return summary;

  const wallets = new Set<string>();
  for (const found of matches.values()) for (const match of found) if (match.kind !== "whale_accumulation" && match.trade.wallet) wallets.add(match.trade.wallet);
  let labels: Record<string, Array<{ text: string }>> = {};
  try {
    labels = await walletLabelsFor(client, [...wallets], now);
  } catch {
    // Labels only add a word to the text; alerts go out without them.
  }

  const deliveries: Array<{ userId: string; payloads: PushPayload[] }> = [];
  for (const [userId, found] of matches) {
    const events: WhaleEvent[] = found.map((match) =>
      whaleAlertEvent(match, tokens.get(match.mint), match.kind === "whale_accumulation" ? null : labelText(labels, match.trade.wallet)),
    );
    const statements: InStatement[] = [
      ...alertEventStatements(userId, events, now),
      ...found
        .filter((match) => match.kind === "whale_accumulation")
        .map((match) => ({
          sql: `INSERT INTO whale_alert_state (user_id, mint, kind, last_fired_at) VALUES (?, ?, 'whale_accumulation', ?)
                ON CONFLICT(user_id, mint, kind) DO UPDATE SET last_fired_at = excluded.last_fired_at`,
          args: [userId, match.mint, now],
        })),
    ];
    try {
      await client.batch(statements, "write");
    } catch {
      // A deleted account (its rows refused) or a failed write: nothing stored, nothing sent.
      continue;
    }
    summary.fired += events.length;
    deliveries.push({ userId, payloads: alertPayloads(events, "whale alerts", "whale:summary") });
  }

  // Notifications: a few accounts at a time, and none started after the budget.
  const clock = deps.clock ?? Date.now;
  const pushDeadline = clock() + PUSH_BUDGET_MS;
  const pushRun = deps.run ?? newPushRun();
  for (let index = 0; index < deliveries.length && clock() < pushDeadline; index += PUSH_CONCURRENCY) {
    const results = await Promise.all(
      deliveries.slice(index, index + PUSH_CONCURRENCY).map(async ({ userId, payloads }) => {
        try {
          return (await pushManyToUser(client, userId, payloads, { now, send: deps.send, env: deps.env, run: pushRun })).sent;
        } catch {
          return 0;
        }
      }),
    );
    summary.pushed += results.reduce((sum, sent) => sum + sent, 0);
  }
  if (summary.fired > 0) console.info(`[alerts] whale alerts: ${summary.fired} for ${deliveries.length} account(s), ${summary.pushed} notification(s) sent`);
  return summary;
}
