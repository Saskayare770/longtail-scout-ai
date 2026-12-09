import type { Metadata } from "next";
import { ScannerClient } from "@/app/scanner/scanner-client";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";

export const metadata: Metadata = {
  title: "Longtail Scanner",
  description:
    "Scan Solana's long tail: filter by pool liquidity, holders, pool age, score and risk to find setups with real exit liquidity.",
  alternates: { canonical: "/scanner" },
};

export default async function ScannerPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  return <ScannerClient tokens={forList(tokens)} />;
}
