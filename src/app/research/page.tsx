import type { Metadata } from "next";
import { ResearchClient } from "@/app/research/research-client";
import { getDataSource } from "@/lib/data/resolve";

export const metadata: Metadata = {
  title: "AI Research",
};

export default async function ResearchPage() {
  const { provider } = await getDataSource();
  const [runs, tokens] = await Promise.all([provider.getResearchRuns(), provider.getTokens()]);
  return <ResearchClient runs={runs} tokens={tokens} />;
}
