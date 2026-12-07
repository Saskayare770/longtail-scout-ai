import type { Metadata } from "next";
import { WatchlistClient } from "@/app/watchlist/watchlist-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";

export const metadata: Metadata = {
  title: "Watchlist",
};

export default async function WatchlistPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  return <WatchlistClient tokens={forList(tokens)} />;
}
