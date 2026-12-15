import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { TokenDetailClient } from "@/app/token/[slug]/token-detail-client";
import { researchAvailability } from "@/lib/ai/service";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";
import { listContext } from "@/lib/selectors";
import { solanaChainFromEnv } from "@/lib/data/solana/chain";

/**
 * Set explicitly (the host default may be lower). The provider keeps each
 * token page's upstream calls within a 25s budget with at most one retry.
 */
export const maxDuration = 60;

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
  const { provider, info } = await getDataSource();
  const [token, runs, trades, whaleTrades, ai] = await Promise.all([
    provider.getToken(slug),
    provider.getResearchRuns(),
    provider.getTrades(slug),
    provider.getWhaleTrades(slug),
    provider.live ? researchAvailability() : Promise.resolve(null),
  ]);

  if (!token) notFound();

  // Rank, peers and the shared-symbol warning come from the list this server already built. A token page
  // never builds the ~3,000-token list itself (about a second of CPU; crawlers open many token pages):
  // without one, the browser works them out from the shared list (GET /api/tokens) after render.
  const tokens = provider.peekTokens();
  const context = tokens ? listContext(tokens, token) : null;

  // Needs the mint account's supply, so it starts once the token is known. Live data only.
  // Not awaited: the 404 is decided above, so streaming this part cannot turn a missing token into a 200.
  const chain = provider.live ? solanaChainFromEnv() : null;
  const holders =
    chain?.largestAccountsEnabled && token.onchain ? optionalWithin(chain.largestAccounts(token.onchain), HOLDERS_WAIT_MS) : null;

  const research = runs.find((run) => run.status === "complete" && run.tokens.includes(token.id)) ?? null;

  return (
    <TokenDetailClient
      token={token}
      // Only a handful of peers go to the browser, as list tokens.
      context={context ? { ...context, peers: forList(context.peers) } : null}
      listSource={info.active}
      research={research}
      trades={trades}
      whaleTrades={whaleTrades}
      holders={holders}
      ai={ai ? { available: ai.available, reason: ai.reason } : null}
    />
  );
}
