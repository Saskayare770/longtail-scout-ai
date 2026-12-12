import type { Metadata } from "next";
import { WatchlistClient } from "@/app/watchlist/watchlist-client";
import { getDataSource } from "@/lib/data/resolve";

export const metadata: Metadata = {
  title: "Watchlist",
  // Personal and empty for a crawler.
  robots: { index: false },
};

export default async function WatchlistPage() {
  // The saved ids live in the browser, which asks for just those tokens (POST /api/watchlist/tokens).
  const { info } = await getDataSource();
  return <WatchlistClient source={info.active} />;
}
