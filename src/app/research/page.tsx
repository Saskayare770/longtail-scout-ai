import type { Metadata } from "next";
import { ResearchClient } from "@/app/research/research-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";

export const metadata: Metadata = {
  title: "AI Research",
};

export default async function ResearchPage() {
  const { provider } = await getDataSource();
  if (provider.live) {
    // Research is off on live data, so don't wait for the ~1,500-token universe only to discard it.
    const runs = await provider.getResearchRuns();
    return <ResearchClient runs={runs} tokens={[]} isLive />;
  }
  const [runs, tokens] = await Promise.all([provider.getResearchRuns(), provider.getTokens()]);
  return <ResearchClient runs={runs} tokens={forList(tokens)} isLive={false} />;
}
