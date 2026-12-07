import type { Metadata } from "next";
import { ResearchClient } from "@/app/research/research-client";
import { resolveProvider } from "@/lib/data/mock-provider";

export const metadata: Metadata = {
  title: "AI Research",
};

export default async function ResearchPage() {
  const provider = resolveProvider();
  const [runs, tokens] = await Promise.all([provider.getResearchRuns(), provider.getTokens()]);
  return <ResearchClient runs={runs} tokens={tokens} />;
}
