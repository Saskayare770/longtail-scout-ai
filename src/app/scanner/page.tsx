import type { Metadata } from "next";
import { ScannerClient } from "@/app/scanner/scanner-client";
import { getDataSource } from "@/lib/data/resolve";

export const metadata: Metadata = {
  title: "Longtail Scanner",
};

export default async function ScannerPage() {
  const tokens = await (await getDataSource()).provider.getTokens();
  return <ScannerClient tokens={tokens} />;
}
