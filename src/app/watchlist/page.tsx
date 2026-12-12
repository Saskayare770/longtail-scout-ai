import type { Metadata } from "next";
import { WatchlistClient } from "@/app/watchlist/watchlist-client";
import { getDataSource } from "@/lib/data/resolve";
import { forOverview } from "@/lib/data/slim";
import { packOverview } from "@/lib/data/wire";

export const metadata: Metadata = {
  title: "Watchlist",
  // Personal and empty for a crawler.
  robots: { index: false },
};

export default async function WatchlistPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  // The watched ids live in the browser, so every token is sent, but only the summary fields the list shows.
  return <WatchlistClient packed={packOverview(forOverview(tokens))} />;
}
