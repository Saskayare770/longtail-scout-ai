import type { Metadata } from "next";
import { jsonForScript, pageMetadata, SITE_TITLE, structuredData } from "@/lib/seo";
import { siteUrl } from "@/lib/site";
import { headers } from "next/headers";
import { after } from "next/server";
import { OverviewClient } from "@/app/overview-client";
import { getDataSource } from "@/lib/data/resolve";
import { forListings, forOverview } from "@/lib/data/slim";

export const metadata: Metadata = pageMetadata({
  title: "Market Overview",
  absoluteTitle: SITE_TITLE,
  description:
    "Live Solana market overview: 1,500+ tokens, sector rotation, top movers, scanner signals and the newest launches, with a transparent Longtail Score.",
  path: "/",
});

/** The overview waits at most this long for the optional launch feed (it keeps loading for the next visit). */
const LAUNCH_FEED_WAIT_MS = 2_500;

function optionalWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  const settled = promise.catch(() => null);
  return Promise.race([
    settled,
    new Promise<null>((resolve) =>
      setTimeout(() => {
        // The feed keeps building after the response (so the next visit has it); after() keeps it alive on serverless hosts.
        after(settled.then(() => undefined));
        resolve(null);
      }, ms),
    ),
  ]);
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
  // Cheap (no upstream calls): lets the page say "delayed"/"partial" instead of plain "live". Read after the
  // loads above, so it describes the data this page shows rather than the build before it.
  const status = await provider.getStatus();

  // Tells search engines the site's name, logo and X account (only once the site has a public address).
  const site = siteUrl();
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <>
      {site ? (
        <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: jsonForScript(structuredData(site)) }} />
      ) : null}
      <OverviewClient
        market={market}
        tokens={forOverview(tokens)}
        signals={signals}
        research={research}
        launches={listings ? forListings(listings.slice(0, 4)) : null}
        launchCount={listings ? listings.length : null}
        launchesAsOf={listings?.[0]?.dataAsOf ?? null}
        freshness={{ stale: status.stale, partial: status.partial }}
      />
    </>
  );
}
