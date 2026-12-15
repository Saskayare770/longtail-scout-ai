import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Client, InStatement } from "@libsql/client";
import { getAppSecret, putAppSecret, putAppSecretOnce } from "@/lib/alerts/store";
import { createDexScreenerClient, type DexScreenerClient } from "@/lib/data/dexscreener/client";
import { dexPairsByToken, type DexPair } from "@/lib/data/dexscreener/normalize";
import { createHeliusClient, HeliusError, type HeliusClient, type WebhookConfig } from "@/lib/data/helius/client";
import { budgetDay } from "@/lib/data/whales/budget";
import { siteUrl } from "@/lib/site";
import {
  addressKey,
  mintsToPrice,
  REALTIME_EDIT_SPACING_MS,
  REALTIME_EDITS_PER_DAY,
  REALTIME_FALLBACK_TYPES,
  REALTIME_MIN_PRICE_LIQUIDITY_USD,
  REALTIME_MUTE_MS,
  REALTIME_SITE_DAY_EVENTS,
  REALTIME_TYPES,
  REALTIME_WALLET_DAY_EVENTS,
  realtimeTradesFrom,
  realtimeTxsFrom,
  realtimeWallets,
  walletLegs,
  walletsIn,
} from "@/lib/whale-realtime";
import { WHALE_MIN_USD } from "@/lib/whales";

/**
 * Real-time whale trades of followed wallets through a Helius webhook (owner
 * decision 2026-12-16, whale tracker phase 4). Off unless HELIUS_API_KEY is
 * set and the site runs as the production deploy (SITE_URL set, and
 * VERCEL_ENV=production or HELIUS_WEBHOOKS=on): local runs and previews never
 * create a webhook.
 *
 * - runRealtimeSync (beside every alert check, own lease): keeps one Helius
 *   "enhanced" webhook watching the wallets accounts follow for whale alerts
 *   (at most REALTIME_MAX_WALLETS, the most followed first), for swaps only.
 *   It calls Helius only when the list changed, at most
 *   REALTIME_EDITS_PER_DAY times a UTC day and REALTIME_EDIT_SPACING_MS
 *   apart (100 Helius credits each). A wallet with more than
 *   REALTIME_WALLET_DAY_EVENTS deliveries in a day (a bot) is left out for
 *   REALTIME_MUTE_MS; past REALTIME_SITE_DAY_EVENTS deliveries in a day the
 *   webhook is removed until the next day. The regular whale reads still
 *   cover such wallets in the followed tokens.
 * - processRealtimeDelivery (POST /api/webhooks/helius, after the answer):
 *   counts the delivery, reads each followed wallet's trades from its balance
 *   changes (src/lib/whale-realtime.ts), prices them from DexScreener's free
 *   pairs when needed, stores those of $10K or more in whale_trades (id
 *   mint + "rt" + signature; a token the site does not know yet is named from
 *   its pair) and runs the whale alerts for them.
 *
 * Table whale_realtime: the watched wallets, how many accounts follow each
 * (never which), the day's delivery count and a mute time. Helius sees only
 * the wallet addresses.
 */

export const REALTIME_PATH = "/api/webhooks/helius";

type Env = Record<string, string | undefined>;

const KEY_FORMAT = /^[A-Za-z0-9_-]{8,128}$/;
const AUTH_NAME = "helius_webhook_auth";
const STATE_NAME = "helius_webhook";
const LEASE_NAME = "helius_sync_lease";
const LEASE_MS = 60_000;
/** whale_budget kind counting deliveries per UTC day (cleaned up with the credit counts). */
export const EVENTS_KIND = "helius_events";
const MIN_SECRET_LENGTH = 32;
const SECRET_REUSE_MS = 5 * 60_000;
const DEX_BATCH = 30;
const DEX_REVALIDATE_SECONDS = 60;
const TRADE_MATCH_MS = 60 * 60_000;

export interface RealtimeConfig {
  apiKey: string;
  /** Where Helius delivers (the site's own address). */
  url: string;
}

/** The webhook settings, or null when real-time trades are off here. */
export function realtimeConfig(env: Env = process.env): RealtimeConfig | null {
  const apiKey = env.HELIUS_API_KEY?.trim() ?? "";
  if (!KEY_FORMAT.test(apiKey)) return null;
  const site = siteUrl(env);
  if (!site) return null;
  if (env.VERCEL_ENV !== "production" && env.HELIUS_WEBHOOKS?.trim() !== "on") return null;
  return { apiKey, url: `${site.origin}${REALTIME_PATH}` };
}

/** Whether followed wallets are watched in real time here (for the settings text). */
export function realtimeOn(env: Env = process.env): boolean {
  return realtimeConfig(env) !== null;
}

// ---------------------------------------------------------------- delivery secret

export function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The secret Helius sends in the Authorization header (made once, kept in app_secrets). */
async function ensureSecret(client: Client): Promise<string> {
  const existing = await getAppSecret(client, AUTH_NAME);
  if (existing && existing.length >= MIN_SECRET_LENGTH) return existing;
  return putAppSecretOnce(client, AUTH_NAME, randomBytes(32).toString("base64url"));
}

let secretMemo: { value: string; at: number } | null = null;

/** The stored delivery secret (remembered 5 minutes per process), or null before the first sync made one. */
export async function deliverySecret(client: Client, now: number): Promise<string | null> {
  if (secretMemo && now - secretMemo.at < SECRET_REUSE_MS) return secretMemo.value;
  const value = await getAppSecret(client, AUTH_NAME);
  if (!value || value.length < MIN_SECRET_LENGTH) return null;
  secretMemo = { value, at: now };
  return value;
}

/** Tests only: forget the remembered secret. */
export function resetRealtimeMemo(): void {
  secretMemo = null;
}

// ---------------------------------------------------------------- sync

interface WebhookState {
  id: string | null;
  /** addressKey of the list Helius has. */
  key: string;
  count: number;
  types: string[];
  editedAt: number;
  editDay: string;
  edits: number;
}

const NO_STATE: WebhookState = { id: null, key: "", count: 0, types: [...REALTIME_TYPES], editedAt: 0, editDay: "", edits: 0 };

function stateFrom(raw: string | null): WebhookState {
  if (!raw) return { ...NO_STATE, types: [...NO_STATE.types] };
  try {
    const value = JSON.parse(raw) as Partial<WebhookState>;
    const types = Array.isArray(value.types) && value.types.every((type) => typeof type === "string") && value.types.length > 0 ? value.types : [...REALTIME_TYPES];
    return {
      id: typeof value.id === "string" && value.id.length > 0 ? value.id : null,
      key: typeof value.key === "string" ? value.key : "",
      count: Number.isFinite(value.count) ? Number(value.count) : 0,
      types,
      editedAt: Number.isFinite(value.editedAt) ? Number(value.editedAt) : 0,
      editDay: typeof value.editDay === "string" ? value.editDay : "",
      edits: Number.isFinite(value.edits) ? Number(value.edits) : 0,
    };
  } catch {
    return { ...NO_STATE, types: [...NO_STATE.types] };
  }
}

export type RealtimeAction = "none" | "created" | "updated" | "deleted" | "waiting";

export interface RealtimeSyncSummary {
  /** Wallets the webhook should watch now. */
  wallets: number;
  /** Wallets left out for too many deliveries. */
  muted: number;
  /** Deliveries today. */
  events: number;
  /** The site's daily delivery limit was reached: no webhook until tomorrow. */
  paused: boolean;
  action: RealtimeAction;
  /** What Helius answered when a call failed. */
  error: string | null;
  skipped: "off" | "busy" | null;
}

const EMPTY_SYNC: RealtimeSyncSummary = { wallets: 0, muted: 0, events: 0, paused: false, action: "none", error: null, skipped: null };

export interface RealtimeSyncDeps {
  /** Each account's followed wallets (accounts with whale alerts on). */
  follows: (client: Client) => Promise<Array<Iterable<string>>>;
  helius?: HeliusClient;
  env?: Env;
}

async function takeLease(client: Client, now: number): Promise<boolean> {
  const result = await client.execute({
    sql: `INSERT INTO app_secrets (name, value) VALUES (?, ?)
          ON CONFLICT(name) DO UPDATE SET value = excluded.value WHERE CAST(app_secrets.value AS INTEGER) <= ?`,
    args: [LEASE_NAME, String(now + LEASE_MS), now],
  });
  return result.rowsAffected === 1;
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Deliveries counted for the UTC day of `now`. */
export async function realtimeEventsToday(client: Client, now: number): Promise<number> {
  const result = await client.execute({ sql: "SELECT used FROM whale_budget WHERE day = ? AND kind = ?", args: [budgetDay(now), EVENTS_KIND] });
  return num((result.rows[0] as unknown as { used?: unknown } | undefined)?.used);
}

export async function runRealtimeSync(client: Client, now: number, deps: RealtimeSyncDeps): Promise<RealtimeSyncSummary> {
  const config = realtimeConfig(deps.env);
  if (!config) return { ...EMPTY_SYNC, skipped: "off" };
  if (!(await takeLease(client, now))) return { ...EMPTY_SYNC, skipped: "busy" };
  try {
    return await sync(client, now, config, deps);
  } finally {
    await client.execute({ sql: "UPDATE app_secrets SET value = '0' WHERE name = ?", args: [LEASE_NAME] }).catch(() => undefined);
  }
}

async function sync(client: Client, now: number, config: RealtimeConfig, deps: RealtimeSyncDeps): Promise<RealtimeSyncSummary> {
  const today = budgetDay(now);
  const [rowsResult, stateResult, eventsResult] = await client.batch(
    [
      { sql: "SELECT wallet, events_day, events, muted_until FROM whale_realtime", args: [] },
      { sql: "SELECT value FROM app_secrets WHERE name = ?", args: [STATE_NAME] },
      { sql: "SELECT used FROM whale_budget WHERE day = ? AND kind = ?", args: [today, EVENTS_KIND] },
    ],
    "read",
  );
  const rows = rowsResult.rows as unknown as Array<{ wallet: string; events_day: string | null; events: number; muted_until: number }>;
  const state = stateFrom((stateResult.rows[0] as unknown as { value?: string } | undefined)?.value ?? null);
  const events = num((eventsResult.rows[0] as unknown as { used?: unknown } | undefined)?.used);

  const muted = new Set<string>();
  const newlyMuted: string[] = [];
  for (const row of rows) {
    const wallet = String(row.wallet);
    if (num(row.muted_until) > now) muted.add(wallet);
    else if (row.events_day === today && num(row.events) > REALTIME_WALLET_DAY_EVENTS) {
      muted.add(wallet);
      newlyMuted.push(wallet);
    }
  }

  const follows = await deps.follows(client);
  const everyone = new Map(realtimeWallets(follows, new Set(), Number.MAX_SAFE_INTEGER).map((row) => [row.wallet, row.users]));
  const desired = realtimeWallets(follows, muted);
  const paused = events >= REALTIME_SITE_DAY_EVENTS;
  const active = paused ? [] : desired.map((row) => row.wallet);

  // The table: wanted wallets with their follower counts, mutes, and nothing else (a muted wallet stays until its mute ends).
  const statements: InStatement[] = [
    ...desired.map((row) => ({
      sql: `INSERT INTO whale_realtime (wallet, users, events_day, events, muted_until, synced_at) VALUES (?, ?, NULL, 0, 0, ?)
            ON CONFLICT(wallet) DO UPDATE SET users = excluded.users, synced_at = excluded.synced_at`,
      args: [row.wallet, row.users, now],
    })),
    ...newlyMuted.map((wallet) => ({ sql: "UPDATE whale_realtime SET muted_until = ? WHERE wallet = ?", args: [now + REALTIME_MUTE_MS, wallet] })),
    ...[...muted].map((wallet) => ({ sql: "UPDATE whale_realtime SET users = ?, synced_at = ? WHERE wallet = ?", args: [everyone.get(wallet) ?? 0, now, wallet] })),
    { sql: "DELETE FROM whale_realtime WHERE synced_at < ? AND muted_until <= ?", args: [now, now] },
  ];
  await client.batch(statements, "write");

  const summary: RealtimeSyncSummary = { ...EMPTY_SYNC, wallets: active.length, muted: muted.size, events, paused };
  const key = addressKey(active);
  const needed = state.id !== null ? key !== state.key : active.length > 0;
  if (!needed) return summary;

  const edits = state.editDay === today ? state.edits : 0;
  if (edits >= REALTIME_EDITS_PER_DAY || now - state.editedAt < REALTIME_EDIT_SPACING_MS) return { ...summary, action: "waiting" };
  state.editDay = today;
  state.edits = edits + 1;
  state.editedAt = now;

  const helius = deps.helius ?? createHeliusClient({ apiKey: config.apiKey });
  try {
    if (active.length === 0) {
      if (state.id !== null) {
        try {
          await helius.remove(state.id);
        } catch (error) {
          if (!(error instanceof HeliusError && error.kind === "not_found")) throw error;
        }
      }
      state.id = null;
      state.key = "";
      state.count = 0;
      summary.action = "deleted";
    } else {
      const body: WebhookConfig = {
        webhookURL: config.url,
        transactionTypes: [...state.types],
        accountAddresses: [...active].sort(),
        webhookType: "enhanced",
        authHeader: await ensureSecret(client),
      };
      if (state.id === null) {
        // Adopt a webhook this site made before (its state lost) instead of adding a second one.
        const existing = (await helius.list()).find((webhook) => webhook.webhookURL === config.url);
        if (existing) {
          state.id = (await helius.update(existing.webhookID, body)).webhookID;
          summary.action = "updated";
        } else {
          state.id = (await helius.create(body)).webhookID;
          summary.action = "created";
        }
      } else {
        await helius.update(state.id, body);
        summary.action = "updated";
      }
      state.key = key;
      state.count = active.length;
    }
  } catch (error) {
    const kind = error instanceof HeliusError ? error.kind : "network";
    summary.error = kind;
    if (kind === "not_found") {
      // Removed at Helius: the next allowed run makes a new one.
      state.id = null;
      state.key = "";
    } else if (kind === "bad_request" && addressKey(state.types) !== addressKey(REALTIME_FALLBACK_TYPES)) {
      state.types = [...REALTIME_FALLBACK_TYPES];
    }
    console.warn("[whales] realtime webhook call failed:", kind);
  }
  await putAppSecret(client, STATE_NAME, JSON.stringify(state));
  return summary;
}

// ---------------------------------------------------------------- deliveries

export interface RealtimeDeliverySummary {
  /** Usable transactions in the delivery. */
  txs: number;
  /** Followed wallets found in them (per transaction). */
  matched: number;
  /** Whale trades read from them. */
  trades: number;
  /** Trades stored (not known yet). */
  saved: number;
  /** Whale alerts that fired. */
  alerts: number;
}

export interface RealtimeDeliveryDeps {
  dex?: DexScreenerClient;
  /** The whale alert run for newly stored trades; returns how many fired. */
  alerts?: (client: Client, now: number) => Promise<number>;
}

const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g;

function cleanLabel(value: string | null, max: number): string | null {
  if (!value) return null;
  const text = value.replace(CONTROL, "").replace(/\s+/g, " ").trim();
  return text === "" ? null : text.slice(0, max);
}

/** The most liquid DexScreener pair per mint (cached a minute; a failure only costs the prices). */
async function pairsFor(dex: DexScreenerClient, mints: readonly string[]): Promise<Map<string, DexPair>> {
  const out = new Map<string, DexPair>();
  for (let index = 0; index < mints.length; index += DEX_BATCH) {
    const batch = mints.slice(index, index + DEX_BATCH);
    try {
      const result = await dex.get<unknown>(`/tokens/v1/solana/${batch.join(",")}`, { revalidateSeconds: DEX_REVALIDATE_SECONDS });
      for (const [mint, pair] of dexPairsByToken(result.data)) out.set(mint, pair);
    } catch {
      // Without prices only stablecoin-valued trades can be read.
    }
  }
  return out;
}

export async function processRealtimeDelivery(client: Client, body: unknown, now: number, deps: RealtimeDeliveryDeps = {}): Promise<RealtimeDeliverySummary> {
  const summary: RealtimeDeliverySummary = { txs: 0, matched: 0, trades: 0, saved: 0, alerts: 0 };
  const txs = realtimeTxsFrom(body);
  summary.txs = txs.length;
  if (txs.length === 0) return summary;

  const today = budgetDay(now);
  const watchedRows = await client.execute("SELECT wallet FROM whale_realtime WHERE users > 0");
  const watched = new Set((watchedRows.rows as unknown as Array<{ wallet: string }>).map((row) => String(row.wallet)));
  const found = txs.map((tx) => ({ tx, wallets: walletsIn(tx, watched) }));

  // Every delivery counts (Helius charges for each), per wallet and for the whole site.
  const perWallet = new Map<string, number>();
  for (const { wallets } of found) for (const wallet of wallets) perWallet.set(wallet, (perWallet.get(wallet) ?? 0) + 1);
  await client.batch(
    [
      {
        sql: `INSERT INTO whale_budget (day, kind, used, last_grant) VALUES (?, ?, ?, 0)
              ON CONFLICT(day, kind) DO UPDATE SET used = used + excluded.used`,
        args: [today, EVENTS_KIND, txs.length],
      },
      ...[...perWallet].map(([wallet, count]) => ({
        sql: `UPDATE whale_realtime SET events = CASE WHEN events_day = ? THEN events + ? ELSE ? END, events_day = ? WHERE wallet = ?`,
        args: [today, count, count, today, wallet],
      })),
    ],
    "write",
  );

  const legs = found.flatMap(({ tx, wallets }) => wallets.map((wallet) => ({ tx, wallet, legs: walletLegs(tx, wallet) })));
  summary.matched = legs.length;
  if (legs.length === 0) return summary;

  const mints = mintsToPrice(legs.map((entry) => entry.legs)).slice(0, DEX_BATCH * 2);
  const pairs = mints.length > 0 ? await pairsFor(deps.dex ?? createDexScreenerClient({ maxRetries: 0, timeoutMs: 5_000 }), mints) : new Map<string, DexPair>();
  const prices = new Map<string, number>();
  for (const [mint, pair] of pairs) {
    if (pair.priceUsd !== null && (pair.liquidityUsd ?? 0) >= REALTIME_MIN_PRICE_LIQUIDITY_USD) prices.set(mint, pair.priceUsd);
  }

  const trades = legs.flatMap((entry) => realtimeTradesFrom(entry.tx, entry.wallet, prices, WHALE_MIN_USD));
  summary.trades = trades.length;
  if (trades.length === 0) return summary;

  const tokenStatements: InStatement[] = [...new Set(trades.map((trade) => trade.id.split(":")[0]))].map((mint) => {
    const pair = pairs.get(mint);
    return {
      sql: `INSERT INTO whale_tokens (mint, slug, symbol, name, image, volume_24h, picked_at, checked_at)
            VALUES (?, ?, ?, ?, NULL, NULL, 0, NULL) ON CONFLICT(mint) DO NOTHING`,
      args: [mint, mint, cleanLabel(pair?.symbol ?? null, 24) ?? mint.slice(0, 4), cleanLabel(pair?.name ?? null, 80) ?? `${mint.slice(0, 4)}…${mint.slice(-4)}`],
    };
  });
  const tradeStatements: InStatement[] = trades.map((trade) => {
    const mint = trade.id.split(":")[0];
    return {
      // A trade the regular reads stored already (same token and transaction) is not stored twice.
      sql: `INSERT INTO whale_trades (id, mint, tx_hash, wallet, side, volume_usd, token_amount, price_usd, pool_address, dex, at, saved_at)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?
            WHERE NOT EXISTS (SELECT 1 FROM whale_trades WHERE mint = ? AND tx_hash = ? AND at BETWEEN ? AND ?)
            ON CONFLICT(id) DO NOTHING`,
      args: [
        trade.id,
        mint,
        trade.txHash,
        trade.wallet,
        trade.side,
        trade.volumeUsd,
        trade.tokenAmount,
        trade.priceUsd,
        trade.dex,
        trade.at,
        now,
        mint,
        trade.txHash,
        trade.at - TRADE_MATCH_MS,
        trade.at + TRADE_MATCH_MS,
      ],
    };
  });
  const results = await client.batch([...tokenStatements, ...tradeStatements], "write");
  summary.saved = results.slice(tokenStatements.length).reduce((sum, result) => sum + result.rowsAffected, 0);
  if (summary.saved > 0 && deps.alerts) {
    try {
      summary.alerts = await deps.alerts(client, now);
    } catch {
      // The trades are stored; the next alert run picks them up.
    }
  }
  return summary;
}
