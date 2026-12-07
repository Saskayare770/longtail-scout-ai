import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TokenDetailClient } from "@/app/token/[slug]/token-detail-client";
import { getDataSource } from "@/lib/data/resolve";

interface TokenPageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: TokenPageProps): Promise<Metadata> {
  const { slug } = await params;
  const token = await (await getDataSource()).provider.getToken(slug);
  if (!token) return { title: "Token not found" };
  return {
    title: `${token.symbol} · ${token.name}`,
    description: `${token.symbol} ${token.score.total === null ? "not yet scored" : `longtail score ${token.score.total}/100`}. Pool depth, holder spread and AI thesis for ${token.name} on Solana.`,
  };
}

export default async function TokenPage({ params }: TokenPageProps) {
  const { slug } = await params;
  const { provider } = await getDataSource();
  const [token, tokens, runs, trades] = await Promise.all([
    provider.getToken(slug),
    provider.getTokens(),
    provider.getResearchRuns(),
    provider.getTrades(slug),
  ]);

  if (!token) notFound();

  const peers = tokens.filter((item) => item.sector === token.sector);
  const research = runs.find((run) => run.status === "complete" && run.tokens.includes(token.id)) ?? null;

  return <TokenDetailClient token={token} peers={peers} research={research} trades={trades} />;
}
