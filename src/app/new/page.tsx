import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { NewListingsClient } from "@/app/new/new-client";
import { ToneDot } from "@/components/ui/badge";
import { getDataSource } from "@/lib/data/resolve";
import type { DataStatus } from "@/lib/data/provider";
import { forListings } from "@/lib/data/slim";
import { formatScanTime } from "@/lib/format";

export const metadata: Metadata = pageMetadata({
  title: "New Solana tokens",
  description:
    "Brand-new Solana tokens and pools as they launch: price, liquidity, buys and sells, with paid boosts always labelled as paid.",
  path: "/new",
});

/**
 * What to say when the feed is not fully live: delayed (a refresh failed, or the feed is only old while a
 * refresh runs) or partial (a source did not answer). Never a failure that did not happen.
 */
function freshnessNote(status: DataStatus): string | null {
  if (status.stale) {
    const at = status.staleAsOf ?? status.asOf;
    if (status.staleReason === "refresh_failed") {
      return `Live · delayed — the launch feed could not be refreshed.${at ? ` Showing data from ${formatScanTime(at)}.` : ""}`;
    }
    return at
      ? `Live · delayed — the launch feed shown is from ${formatScanTime(at)}, older than usual (not refreshed yet).`
      : "Live · delayed — the launch feed shown is older than usual (not refreshed yet).";
  }
  if (status.partial) return "Live · partial — some launch sources did not respond, so the list may be incomplete.";
  return null;
}

export default async function NewOnSolanaPage() {
  const { provider, info } = await getDataSource();
  const listings = await provider.getNewListings();
  const live = info.active === "coingecko";
  // Read after the load, so it describes the feed shown below; never show old or partial data as plain "live".
  const note = live ? freshnessNote(await provider.getNewListingsStatus()) : null;
  return (
    <>
      {note ? (
        <p role="status" className="mb-3 flex items-center gap-2 rounded-lg border border-line bg-glass/[0.05] px-3 py-2 text-[11.5px] text-muted">
          <ToneDot tone="amber" />
          {note}
        </p>
      ) : null}
      <NewListingsClient listings={forListings(listings)} live={live} liveAvailable={info.liveAvailable} />
    </>
  );
}
