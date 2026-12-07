import type { Metadata } from "next";
import { ScannerClient } from "@/app/scanner/scanner-client";
import { resolveProvider } from "@/lib/data/mock-provider";

export const metadata: Metadata = {
  title: "Longtail Scanner",
};

export default async function ScannerPage() {
  const tokens = await resolveProvider().getTokens();
  return <ScannerClient tokens={tokens} />;
}
