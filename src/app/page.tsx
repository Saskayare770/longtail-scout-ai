import type { Metadata } from "next";
import { OverviewClient } from "@/app/overview-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";

export const metadata: Metadata = {
  title: "Market Overview",
};

export default async function OverviewPage() {
  const { provider } = await getDataSource();
  const [market, tokens, signals, research] = await Promise.all([
    provider.getMarket(),
    provider.getTokens(),
    provider.getSignals(),
    provider.getResearchRuns(),
  ]);

  return <OverviewClient market={market} tokens={forList(tokens)} signals={signals} research={research} />;
}
