import type { Metadata } from "next";
import { WhalesClient } from "@/app/whales/whales-client";
import { WhaleRealtimeProvider } from "@/components/alerts/whale-follow";
import { getDataSource } from "@/lib/data/resolve";
import { realtimeOn } from "@/lib/data/whales/realtime";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Whale trades",
  description:
    "Large trades in Solana's most traded tokens: buys and sells of $10K and more from the last 24 hours, with the wallet, size, price and transaction.",
  path: "/whales",
});

export default async function WhalesPage() {
  const { info } = await getDataSource();
  // The feed comes from the app database (GET /api/whales), which the scheduled refresh fills: the page
  // itself makes no upstream call and builds no list.
  return (
    <WhaleRealtimeProvider value={realtimeOn()}>
      <WhalesClient source={info.active} />
    </WhaleRealtimeProvider>
  );
}
