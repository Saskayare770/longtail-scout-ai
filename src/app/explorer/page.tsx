import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ExplorerClient } from "@/app/explorer/explorer-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";
import { packList } from "@/lib/data/wire";
import { explorerSeed, listSummary } from "@/lib/data/list-seed";

export const metadata: Metadata = pageMetadata({
  title: "Token Explorer",
  description:
    "Search and sort 3,000+ Solana tokens by Longtail Score, liquidity, volume and momentum. Missing data is shown as missing, never as zero.",
  path: "/explorer",
});

export default async function ExplorerPage() {
  const { provider, info } = await getDataSource();
  const tokens = await provider.getTokens();
  // Only the first page of the table travels with the HTML; the rest comes from the shared list.
  const seed = explorerSeed(tokens);
  return <ExplorerClient source={info.active} seed={packList(forList(seed))} summary={listSummary(tokens, seed)} />;
}
