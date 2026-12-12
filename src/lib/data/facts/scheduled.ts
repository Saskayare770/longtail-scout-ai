import "server-only";
import { runTokenFactsRefresh, type FactsRunSummary } from "@/lib/data/facts/refresh";
import { liveTrackedCoins } from "@/lib/data/resolve";

/**
 * One token-facts refresh with the live list as the source of tracked coins,
 * for the scheduled run (GET /api/cron/alerts and the in-process timer).
 * Never throws.
 */
export async function runScheduledFactsRefresh(now: number = Date.now()): Promise<FactsRunSummary | null> {
  try {
    const summary = await runTokenFactsRefresh(now, { universe: liveTrackedCoins });
    if (summary.listed + summary.holders + summary.synced > 0) console.info("[facts] token facts refreshed:", JSON.stringify(summary));
    return summary;
  } catch (error) {
    console.warn("[facts] token facts refresh skipped:", error instanceof Error ? error.name : "unknown");
    return null;
  }
}
