import { formatScanTime } from "@/lib/format";
import type { StaleReason } from "@/lib/data/source";

/** What the status labels say about delayed live data: a hint for the top bar's label, a line for the sidebar. */
export interface DelayedText {
  title: string;
  detail: string;
}

/**
 * The real reason the live data is shown as delayed, with the time of the data concerned when it is known.
 * Nothing here claims a failure that did not happen: old data that nothing failed to refresh is called old.
 * Times are UTC (formatScanTime), so the server and the browser write the same text.
 */
export function delayedText(reason: StaleReason | null | undefined, asOf: string | null | undefined): DelayedText {
  const at = asOf ? formatScanTime(asOf) : null;
  switch (reason) {
    case "refresh_failed":
      return at
        ? {
            title: `Live data is delayed: the last refresh failed, so the last good data is shown (from ${at})`,
            detail: `Last refresh failed · showing data from ${at}`,
          }
        : {
            title: "Live data is delayed: the last refresh failed, so some figures may be older than usual",
            detail: "Last refresh failed · some figures may be older than usual",
          };
    case "old_data":
      return at
        ? {
            title: `Live data is delayed: the market data shown is from ${at}, older than usual (not refreshed yet)`,
            detail: `Market data from ${at} · not refreshed yet`,
          }
        : {
            title: "Live data is delayed: the market data shown is older than usual (not refreshed yet)",
            detail: "Market data older than usual · not refreshed yet",
          };
    case "old_sol_price":
      return at
        ? {
            title: `Live data is delayed: the SOL price shown is from ${at}, older than usual (not refreshed yet)`,
            detail: `SOL price from ${at} · not refreshed yet`,
          }
        : {
            title: "Live data is delayed: the SOL price shown is older than usual (not refreshed yet)",
            detail: "SOL price older than usual · not refreshed yet",
          };
    default:
      return { title: "Live data is delayed: some figures are older than usual", detail: "Some figures are older than usual" };
  }
}
