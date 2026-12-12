import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { TokenDetailClient } from "@/app/token/[slug]/token-detail-client";
import { researchAvailability } from "@/lib/ai/service";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";
import { symbolKey } from "@/lib/identity";
import { solanaChainFromEnv } from "@/lib/data/solana/chain";
import { compareNullable } from "@/lib/utils";
import type { Token } from "@/lib/types";

/**
 * Set explicitly (the host default may be lower). The provider keeps each
 * token page's upstream calls within a 25s budget with at most one retry.
 */
export const maxDuration = 60;

/** Longest the page waits for the shared token list (peers and sector rank only); it keeps loading for later requests. */
const PEERS_WAIT_MS = 20_000;

/**
 * Longest the largest token accounts may take. The page does not wait for them:
 * they stream into the on-chain card (Suspense) after the rest is shown. Just
 * above the RPC's own 10 s timeout; slower work still finishes and is cached.
 */
const HOLDERS_WAIT_MS = 12_000;

interface TokenPageProps {
  params: Promise<{ slug: string }>;
}

/** The value, or null when it fails or takes longer than `ms`; slow work keeps running after the response. */
function optionalWithin<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  const settled = promise.catch(() => null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      after(settled.then(() => undefined));
      resolve(null);
    }, ms);
  });
  return Promise.race([settled.finally(() => clearTimeout(timer)), deadline]);
}

export async function generateMetadata({ params }: TokenPageProps): Promise<Metadata> {
  const { slug } = await params;
  // Same provider and request as the page below, so this load is shared with it (one lookup, one set of calls).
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
    // Peers and rank are extras: without the shared list in time, the page shows the token without them.
    optionalWithin(provider.getTokens(), PEERS_WAIT_MS),
    provider.getResearchRuns(),
    provider.getTrades(slug),
    provider.live ? researchAvailability() : Promise.resolve(null),
  ]);

  if (!token) notFound();

  // Needs the mint account's supply, so it starts once the token is known. Live data only.
  // Not awaited: the 404 is decided above, so streaming this part cannot turn a missing token into a 200.
  const chain = provider.live ? solanaChainFromEnv() : null;
  const holders =
    chain?.largestAccountsEnabled && token.onchain ? optionalWithin(chain.largestAccounts(token.onchain), HOLDERS_WAIT_MS) : null;

  // The same token may be listed under its CoinGecko id while this page was opened by mint (or vice versa).
  const isSelf = (item: Token) =>
    item.id === token.id ||
    (token.mint !== "" && item.mint === token.mint) ||
    (token.coingeckoId !== null && item.coingeckoId === token.coingeckoId);
  const list = tokens ?? [];
  const sector = list.find(isSelf)?.sector ?? token.sector;
  // Rank within the sector by market cap; only a handful of peers go to the browser.
  const sameSector = list
    .filter((item) => item.sector === sector)
    .sort((a, b) => compareNullable(a.metrics.marketCap, b.metrics.marketCap));
  const rank = sameSector.findIndex(isSelf) + 1;
  const peers = sameSector.filter((item) => !isSelf(item)).slice(0, 8);
  // Other listed tokens with this symbol: symbols are not unique, mints are.
  const symbol = symbolKey(token.symbol);
  const sameSymbol = list
    .filter((item) => !isSelf(item) && symbolKey(item.symbol) === symbol)
    .sort((a, b) => compareNullable(a.metrics.marketCap, b.metrics.marketCap))
    .slice(0, 5)
    .map((item) => ({ slug: item.slug, name: item.name, mint: item.mint }));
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
      holders={holders}
      sameSymbol={sameSymbol}
      ai={ai ? { available: ai.available, reason: ai.reason } : null}
    />
  );
}
