import type { Metadata } from "next";
import { ExplorerClient } from "@/app/explorer/explorer-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";

export const metadata: Metadata = {
  title: "Token Explorer",
};

export default async function ExplorerPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  return <ExplorerClient tokens={forList(tokens)} />;
}
