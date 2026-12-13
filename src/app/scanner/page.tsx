import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ScannerClient } from "@/app/scanner/scanner-client";
import { getDataSource } from "@/lib/data/resolve";
import { listSummary } from "@/lib/data/list-seed";

export const metadata: Metadata = pageMetadata({
  title: "Longtail Scanner",
  description:
    "Scan Solana's long tail: filter by pool liquidity, holders, token age, score and risk to find setups with real exit liquidity.",
  path: "/scanner",
});

export default async function ScannerPage() {
  const { provider, info } = await getDataSource();
  // Every result depends on the saved scanner settings and score weights, so no tokens travel with the HTML.
  const tokens = await provider.getTokens();
  return <ScannerClient source={info.active} summary={listSummary(tokens, [])} />;
}
