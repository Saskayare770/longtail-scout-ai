import type { Metadata } from "next";
import { OverviewClient } from "@/app/overview-client";
import { resolveProvider } from "@/lib/data/mock-provider";

export const metadata: Metadata = {
  title: "Market Overview",
};

export default async function OverviewPage() {
  const provider = resolveProvider();
  const [market, tokens, signals, research] = await Promise.all([
    provider.getMarket(),
    provider.getTokens(),
    provider.getSignals(),
    provider.getResearchRuns(),
  ]);

  return <OverviewClient market={market} tokens={tokens} signals={signals} research={research} />;
}
