import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ResearchClient } from "@/app/research/research-client";
import {
  EMPTY_PREFILL,
  findPickerToken,
  pickerList,
  requestedTokenIds,
  resolvePrefill,
  toPickerToken,
  type ResearchPickerToken,
  type UnmatchedReason,
} from "@/components/research/composer-logic";
import { researchAvailability } from "@/lib/ai/service";
import { getDataSource } from "@/lib/data/resolve";
import { forList } from "@/lib/data/slim";

export const metadata: Metadata = pageMetadata({
  title: "AI Research",
  description:
    "AI research on Solana tokens from live market data only: every claim cites the figure it comes from, in English or Somali. Not financial advice.",
  path: "/research",
});

type SearchParams = Record<string, string | string[] | undefined>;

export default async function ResearchPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { provider } = await getDataSource();
  if (!provider.live) {
    // Simulated dataset: the local demo, clearly labelled. Nothing is sent to a model.
    const [runs, tokens] = await Promise.all([provider.getResearchRuns(), provider.getTokens()]);
    return <ResearchClient mode="simulated" runs={runs} tokens={forList(tokens)} />;
  }

  const availability = await researchAvailability();
  if (!availability.available) {
    // No composer, so don't wait for the ~3,000-token universe only to discard it.
    return <ResearchClient mode="live" availability={availability} tokens={[]} prefill={EMPTY_PREFILL} />;
  }

  const params = await searchParams;
  const requested = requestedTokenIds(params.tokens);
  if (requested.length === 0) {
    // Nothing to preselect, so the page needs no token list: the picker loads its own after render.
    return <ResearchClient mode="live" availability={availability} tokens={[]} prefill={resolvePrefill(params.template, [], [])} />;
  }

  let tokens: ResearchPickerToken[] = pickerList(await provider.getTokens());

  // A token page outside the tracked list (e.g. a fresh mint) can still link here: look up the
  // requested ids the list does not have. getToken validates ids before any upstream call.
  // At most one lookup per page view (each can cost API calls; /research?tokens= is also rate limited in src/proxy.ts).
  const missing = requested.filter((id) => findPickerToken(id, tokens) === null).slice(0, 1);
  // Requested id → the id the token is listed under (a mint may resolve to a CoinGecko coin id).
  const aliases = new Map<string, string>();
  // How a lookup ended when it found nothing, so the page can say why the token was not selected.
  const lookups = new Map<string, Exclude<UnmatchedReason, "not_looked_up">>();
  if (missing.length > 0) {
    const found = await Promise.all(
      missing.map((id) =>
        provider.getToken(id).then(
          (token) => token ?? ("not_found" as const),
          () => "unavailable" as const,
        ),
      ),
    );
    const extra: ResearchPickerToken[] = [];
    found.forEach((token, index) => {
      if (typeof token === "string") {
        lookups.set(missing[index], token);
        return;
      }
      aliases.set(missing[index], token.id);
      extra.push(toPickerToken(token));
    });
    if (extra.length > 0) tokens = pickerList([...extra, ...tokens]);
  }

  const prefill = resolvePrefill(
    params.template,
    requested.map((id) => aliases.get(id) ?? id),
    tokens,
    lookups,
  );
  // Only the tokens the form starts with travel with the HTML (about 100 KB less); the picker loads the
  // whole list after render (GET /api/research/tokens).
  const start = tokens.filter((token) => prefill.tokenIds.includes(token.id));
  return <ResearchClient mode="live" availability={availability} tokens={start} prefill={prefill} />;
}
