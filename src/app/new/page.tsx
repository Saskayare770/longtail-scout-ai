import type { Metadata } from "next";
import { NewListingsClient } from "@/app/new/new-client";
import { getDataSource } from "@/lib/data/resolve";
import { forListings } from "@/lib/data/slim";

export const metadata: Metadata = {
  title: "New on Solana",
};

export default async function NewOnSolanaPage() {
  const { provider, info } = await getDataSource();
  const listings = await provider.getNewListings();
  return <NewListingsClient listings={forListings(listings)} live={info.active === "coingecko"} liveAvailable={info.liveAvailable} />;
}
