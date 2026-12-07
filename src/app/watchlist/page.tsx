import type { Metadata } from "next";
import { WatchlistClient } from "@/app/watchlist/watchlist-client";
import { getDataSource } from "@/lib/data/resolve";

export const metadata: Metadata = {
  title: "Watchlist",
};

export default async function WatchlistPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  return <WatchlistClient tokens={tokens} />;
}
