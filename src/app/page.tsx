import type { Metadata } from "next";
import { OverviewClient } from "@/app/overview-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList, forListings } from "@/lib/data/slim";

export const metadata: Metadata = {
  title: "Market Overview",
};

/** The overview waits at most this long for the optional launch feed (it keeps loading for the next visit). */
const LAUNCH_FEED_WAIT_MS = 2_500;

function optionalWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

export default async function OverviewPage() {
  const { provider } = await getDataSource();
  const [market, tokens, signals, research, listings] = await Promise.all([
    provider.getMarket(),
    provider.getTokens(),
    provider.getSignals(),
    provider.getResearchRuns(),
    // Optional here: if it fails or is slow, the card says so instead of holding up the page.
    optionalWithin(provider.getNewListings(), LAUNCH_FEED_WAIT_MS),
  ]);

  return (
    <OverviewClient
      market={market}
      tokens={forList(tokens)}
      signals={signals}
      research={research}
      launches={listings ? forListings(listings.slice(0, 4)) : null}
      launchCount={listings ? listings.length : null}
      launchesAsOf={listings?.[0]?.dataAsOf ?? null}
    />
  );
}
