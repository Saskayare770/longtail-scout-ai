import "server-only";
import { loadWhaleAlertUsers, runWhaleAlerts } from "@/lib/alerts/whale-alerts";
import { liveMintsFor, liveWhaleCandidates } from "@/lib/data/resolve";
import { realtimeOn, runRealtimeSync, type RealtimeSyncSummary } from "@/lib/data/whales/realtime";
import { runWhaleRefresh, type WhaleRunSummary } from "@/lib/data/whales/refresh";
import { db } from "@/lib/db/client";

/**
 * One whale-trade refresh with the live list as the source of tokens, for
 * the scheduled run (GET /api/cron/alerts and the in-process timer), following
 * the tokens accounts get whale alerts for first (their token page switches,
 * and their watchlists when they asked for those), then (when it saved new
 * trades) the whale alerts for them. Never throws.
 */
export async function runScheduledWhaleRefresh(now: number = Date.now()): Promise<WhaleRunSummary | null> {
  try {
    const summary = await runWhaleRefresh(now, {
      candidates: liveWhaleCandidates,
      watchers: async (client) =>
        (await loadWhaleAlertUsers(client)).map((user) => ({
          tokens: user.settings.tokens,
          watchIds: user.settings.watchlist ? user.watchIds : [],
        })),
      mintsFor: liveMintsFor,
      afterSave: async (client, runNow) => (await runWhaleAlerts(client, runNow)).fired,
    });
    if (summary.picked + summary.checked > 0) console.info("[whales] whale trades refreshed:", JSON.stringify(summary));
    return summary;
  } catch (error) {
    console.warn("[whales] whale refresh skipped:", error instanceof Error ? error.name : "unknown");
    return null;
  }
}

/**
 * Keeps the Helius webhook's wallet list in step with the wallets accounts
 * follow for whale alerts (src/lib/data/whales/realtime.ts), beside every
 * alert check. Null when real-time trades are off here (no database read).
 * Never throws.
 */
export async function runScheduledRealtimeSync(now: number = Date.now()): Promise<RealtimeSyncSummary | null> {
  if (!realtimeOn()) return null;
  try {
    const summary = await runRealtimeSync(await db(), now, {
      follows: async (client) => (await loadWhaleAlertUsers(client)).map((user) => user.settings.wallets),
    });
    if (summary.action !== "none" || summary.error !== null) console.info("[whales] real-time wallets:", JSON.stringify(summary));
    return summary;
  } catch (error) {
    console.warn("[whales] real-time sync skipped:", error instanceof Error ? error.name : "unknown");
    return null;
  }
}
