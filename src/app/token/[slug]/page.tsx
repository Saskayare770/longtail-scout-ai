import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TokenDetailClient } from "@/app/token/[slug]/token-detail-client";
import { researchAvailability } from "@/lib/ai/service";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";
import { compareNullable } from "@/lib/utils";
import type { Token } from "@/lib/types";

interface TokenPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: TokenPageProps): Promise<Metadata> {
  const { slug } = await params;
  const token = await (await getDataSource()).provider.getToken(slug);
  if (!token) return { title: "Token not found" };
  return {
    title: `${token.symbol} · ${token.name}`,
    description: `${token.symbol} ${token.score.total === null ? "not yet scored" : `longtail score ${token.score.total}/100`}. Price, pool depth, holder spread and risk indicators for ${token.name} on Solana.`,
  };
}

export default async function TokenPage({ params }: TokenPageProps) {
  const { slug } = await params;
  const { provider } = await getDataSource();
  const [token, tokens, runs, trades, ai] = await Promise.all([
    provider.getToken(slug),
    provider.getTokens(),
    provider.getResearchRuns(),
    provider.getTrades(slug),
    provider.live ? researchAvailability() : Promise.resolve(null),
  ]);

  if (!token) notFound();

  // The same token may be listed under its CoinGecko id while this page was opened by mint (or vice versa).
  const isSelf = (item: Token) =>
    item.id === token.id ||
    (token.mint !== "" && item.mint === token.mint) ||
    (token.coingeckoId !== null && item.coingeckoId === token.coingeckoId);
  const sector = tokens.find(isSelf)?.sector ?? token.sector;
  // Rank within the sector by market cap; only a handful of peers go to the browser.
  const sameSector = tokens
    .filter((item) => item.sector === sector)
    .sort((a, b) => compareNullable(a.metrics.marketCap, b.metrics.marketCap));
  const rank = sameSector.findIndex(isSelf) + 1;
  const peers = sameSector.filter((item) => !isSelf(item)).slice(0, 8);
  const research = runs.find((run) => run.status === "complete" && run.tokens.includes(token.id)) ?? null;

  return (
    <TokenDetailClient
      token={token}
      peers={forList(peers)}
      rank={rank}
      sectorSize={sameSector.length}
      rankSector={sector}
      research={research}
      trades={trades}
      ai={ai ? { available: ai.available, reason: ai.reason } : null}
    />
  );
}
