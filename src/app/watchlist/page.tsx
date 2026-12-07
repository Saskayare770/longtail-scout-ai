import type { Metadata } from "next";
import { WatchlistClient } from "@/app/watchlist/watchlist-client";
import { resolveProvider } from "@/lib/data/mock-provider";

export const metadata: Metadata = {
  title: "Watchlist",
};

export default async function WatchlistPage() {
  const tokens = await resolveProvider().getTokens();
  return <WatchlistClient tokens={tokens} />;
}
