import type { Metadata } from "next";
import { jsonForScript, pageMetadata, SITE_TITLE, structuredData } from "@/lib/seo";
import { siteUrl } from "@/lib/site";
import { headers } from "next/headers";
import { after } from "next/server";
import { OverviewClient } from "@/app/overview-client";
import { getDataSource } from "@/lib/data/resolve";
import { forListings, forOverview } from "@/lib/data/slim";
import { packOverview } from "@/lib/data/wire";
import { listSummary, OVERVIEW_SIGNALS, overviewSeed } from "@/lib/data/list-seed";
import { solanaChainFromEnv } from "@/lib/data/solana/chain";

export const metadata: Metadata = pageMetadata({
  title: "Market Overview",
  absoluteTitle: SITE_TITLE,
  description:
    "Live Solana market overview: 3,000+ tokens, sector rotation, top movers, scanner signals and the newest launches, with a transparent Longtail Score.",
  path: "/",
});

/** The overview waits at most this long for the optional launch feed (it keeps loading for the next visit). */
const LAUNCH_FEED_WAIT_MS = 2_500;

/** …and this long for the Solana network status (cached 30 s per server, so usually instant). */
const NETWORK_WAIT_MS = 1_500;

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
  // Read before the slow loads: if the visitor leaves while they run (an aborted prefetch), request APIs called
  // afterwards would throw because the request has already finished.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const { provider, info } = await getDataSource();
  // Live data only: the simulated dataset never sits next to real chain figures.
  const chain = provider.live ? solanaChainFromEnv() : null;
  const [market, tokens, signals, research, listings, network] = await Promise.all([
    provider.getMarket(),
    provider.getTokens(),
    provider.getSignals(),
    provider.getResearchRuns(),
    // Optional here: if it fails or is slow, the card says so instead of holding up the page.
    optionalWithin(provider.getNewListings(), LAUNCH_FEED_WAIT_MS),
    chain ? optionalWithin(chain.network(), NETWORK_WAIT_MS) : Promise.resolve(undefined),
  ]);
  // Cheap (no upstream calls): lets the page say "delayed"/"partial" instead of plain "live". Read after the
  // loads above, so it describes the data this page shows rather than the build before it.
  const status = await provider.getStatus();

  // Only the tokens of the cards that do not depend on the visitor's settings travel with the HTML.
  const seed = overviewSeed(
    tokens,
    signals.slice(0, OVERVIEW_SIGNALS).map((signal) => signal.tokenId),
  );

  // Tells search engines the site's name, logo and X account (only once the site has a public address).
  const site = siteUrl();

  return (
    <>
      {site ? (
        <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: jsonForScript(structuredData(site)) }} />
      ) : null}
      <OverviewClient
        market={market}
        source={info.active}
        seed={packOverview(forOverview(seed))}
        summary={listSummary(tokens, seed)}
        signals={signals}
        research={research}
        launches={listings ? forListings(listings.slice(0, 4)) : null}
        launchCount={listings ? listings.length : null}
        launchesAsOf={listings?.[0]?.dataAsOf ?? null}
        freshness={{ stale: status.stale, partial: status.partial, staleReason: status.staleReason, staleAsOf: status.staleAsOf }}
        network={network}
      />
    </>
  );
}
