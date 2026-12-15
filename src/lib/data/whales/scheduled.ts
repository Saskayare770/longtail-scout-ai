import "server-only";
import { liveWhaleCandidates } from "@/lib/data/resolve";
import { runWhaleRefresh, type WhaleRunSummary } from "@/lib/data/whales/refresh";

/**
 * One whale-trade refresh with the live list as the source of tokens, for
 * the scheduled run (GET /api/cron/alerts and the in-process timer). Never
 * throws.
 */
export async function runScheduledWhaleRefresh(now: number = Date.now()): Promise<WhaleRunSummary | null> {
  try {
    const summary = await runWhaleRefresh(now, { candidates: liveWhaleCandidates });
    if (summary.picked + summary.checked > 0) console.info("[whales] whale trades refreshed:", JSON.stringify(summary));
    return summary;
  } catch (error) {
    console.warn("[whales] whale refresh skipped:", error instanceof Error ? error.name : "unknown");
    return null;
  }
}
