import type { Metadata } from "next";
import { ExplorerClient } from "@/app/explorer/explorer-client";
import { resolveProvider } from "@/lib/data/mock-provider";

export const metadata: Metadata = {
  title: "Token Explorer",
};

export default async function ExplorerPage() {
  const tokens = await resolveProvider().getTokens();
  return <ExplorerClient tokens={tokens} />;
}
