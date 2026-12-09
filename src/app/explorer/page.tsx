import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ExplorerClient } from "@/app/explorer/explorer-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";

export const metadata: Metadata = pageMetadata({
  title: "Token Explorer",
  description:
    "Search and sort 1,500+ Solana tokens by Longtail Score, liquidity, volume and momentum. Missing data is shown as missing, never as zero.",
  path: "/explorer",
});

export default async function ExplorerPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  return <ExplorerClient tokens={forList(tokens)} />;
}
