import "server-only";
import { runWhaleAlerts } from "@/lib/alerts/whale-alerts";
import { liveWhaleCandidates } from "@/lib/data/resolve";
import { runWhaleRefresh, type WhaleRunSummary } from "@/lib/data/whales/refresh";

/**
 * One whale-trade refresh with the live list as the source of tokens, for
 * the scheduled run (GET /api/cron/alerts and the in-process timer), followed
 * (when it saved new trades) by the whale alerts for them. Never throws.
 */
export async function runScheduledWhaleRefresh(now: number = Date.now()): Promise<WhaleRunSummary | null> {
  try {
    const summary = await runWhaleRefresh(now, {
      candidates: liveWhaleCandidates,
      afterSave: async (client, runNow) => (await runWhaleAlerts(client, runNow)).fired,
    });
    if (summary.picked + summary.checked > 0) console.info("[whales] whale trades refreshed:", JSON.stringify(summary));
    return summary;
  } catch (error) {
    console.warn("[whales] whale refresh skipped:", error instanceof Error ? error.name : "unknown");
    return null;
  }
}
