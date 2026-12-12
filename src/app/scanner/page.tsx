import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ScannerClient } from "@/app/scanner/scanner-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";
import { packList } from "@/lib/data/wire";

export const metadata: Metadata = pageMetadata({
  title: "Longtail Scanner",
  description:
    "Scan Solana's long tail: filter by pool liquidity, holders, token age, score and risk to find setups with real exit liquidity.",
  path: "/scanner",
});

export default async function ScannerPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  return <ScannerClient packed={packList(forList(tokens))} />;
}
