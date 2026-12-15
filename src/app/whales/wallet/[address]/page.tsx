import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WalletClient } from "@/app/whales/wallet/[address]/wallet-client";
import { isSolanaAddress } from "@/lib/data/coingecko/derive";
import { getDataSource } from "@/lib/data/resolve";
import { shortAddress } from "@/lib/format";

/** Any address is a page: none is indexed (robots.ts also disallows the path). */
export async function generateMetadata({ params }: { params: Promise<{ address: string }> }): Promise<Metadata> {
  const { address } = await params;
  return {
    title: isSolanaAddress(address) ? `Wallet ${shortAddress(address)}` : "Wallet",
    robots: { index: false },
  };
}

export default async function WalletPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  if (!isSolanaAddress(address)) notFound();
  const { info } = await getDataSource();
  // The profile comes from the app database (GET /api/whales/wallet/{address}); a full lookup only runs when
  // the visitor asks for it. The page itself makes no upstream call.
  return <WalletClient address={address} source={info.active} />;
}
