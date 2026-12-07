"use client";

import { useMemo, useRef, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, Switch } from "@/components/ui/controls";
import { Meter } from "@/components/ui/meter";
import { usePreferences } from "@/components/providers/preferences-provider";
import { useToast } from "@/components/providers/toast-provider";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { formatAgo, orDash, formatCompact } from "@/lib/format";
import { RESEARCH_PROMPT_SUGGESTIONS } from "@/lib/mock/research";
import { averageScore, scoreSortValue } from "@/lib/score";
import type { ResearchRun, Token } from "@/lib/types";
import { compareNullable, hashString, seededRandom } from "@/lib/utils";

/** Builds a plausible structured thesis from the user's prompt + the simulated dataset. */
function synthesizeRun(query: string, tokens: Token[], runId: string, model: string, agoMinutes = 0): ResearchRun {
  const term = query.toLowerCase();
  const matched = tokens.filter(
    (token) =>
      term.includes(token.symbol.toLowerCase()) ||
      term.includes(token.name.toLowerCase()) ||
      (token.tags.some((tag) => term.includes(tag.toLowerCase())) && term.split(" ").length > 1),
  );
  const pool = (matched.length > 0 ? matched : tokens.filter((token) => token.tier === "longtail")).slice(0, 5);
  const top = [...pool].sort((a, b) => scoreSortValue(b.score) - scoreSortValue(a.score))[0] ?? tokens[0];
  const avgScore = averageScore(pool);
  const deepest = [...pool].sort((a, b) => compareNullable(a.metrics.liquidity, b.metrics.liquidity))[0] ?? top;
  const hottest = [...pool].sort((a, b) => compareNullable(a.metrics.change24h, b.metrics.change24h))[0] ?? top;
  const usd = (value: number | null) => orDash(value, (known) => `$${formatCompact(known)}`);
  const holderCounts = pool.map((token) => token.metrics.holders).filter((count): count is number => count !== null);
  // Risk comes from open flags, not from the score.
  const riskiest =
    [...pool].sort(
      (a, b) => b.metrics.safetyFlags - a.metrics.safetyFlags || scoreSortValue(a.score) - scoreSortValue(b.score),
    )[0] ?? top;
  const weights = top.score.weights;

  return {
    id: runId,
    query,
    status: "complete",
    createdAt: new Date().toISOString(),
    agoMinutes,
    // Seeded from the run, like the rest of the simulated data (no Math.random).
    runtimeSeconds: 38 + Math.round(seededRandom(hashString(`${runId}:${query}`))() * 40),
    // No scored tokens means no score support: stay at the base confidence.
    confidence: Math.min(0.95, 0.52 + (avgScore ?? 0) / 260),
    // The model the user picked for this run, not a fixed label.
    model,
    summary: `${pool.length} candidates share this thesis. ${top.symbol} ranks highest on the composite (${top.score.total ?? "not scored"}) and ${deepest.symbol} holds the deepest pool at ${usd(deepest.metrics.liquidity)}, so it is the realistic entry. ${hottest.symbol} carries the momentum but the weakest exit depth relative to volume.`,
    thesis: [
      `${deepest.symbol} has ${usd(deepest.metrics.liquidity)} of pool depth against ${orDash(deepest.metrics.turnover, (turnover) => `${(turnover * 100).toFixed(1)}%`)} turnover — depth is not the constraint.`,
      `${hottest.symbol} is moving ${orDash(hottest.metrics.change24h, (change) => `${change.toFixed(1)}%`)} over 24h with ${hottest.metrics.safetyFlags} contract flag(s); momentum is real but fragile.`,
      holderCounts.length > 1
        ? `Holder spread across the group ranges from ${Math.min(...holderCounts).toLocaleString("en-US")} to ${Math.max(...holderCounts).toLocaleString("en-US")}, so position sizing should differ by an order of magnitude.`
        : "Holder counts are not available for enough of this group to compare.",
      `${pool.filter((token) => token.score.grade === "A" || token.score.grade === "B").length} of ${pool.length} clear a B grade or better on the current score model.`,
    ],
    risks: [
      `${riskiest.symbol} carries ${riskiest.metrics.safetyFlags} open flag(s) (score ${riskiest.score.total ?? "n/a"}) — treat any spike there as distribution.`,
      "Long-tail depth is snapshot-based; market makers can pull quotes inside a single block.",
      "This run used simulated on-chain inputs, so treat outputs as a UI demonstration rather than advice.",
    ],
    tags: Array.from(new Set(pool.flatMap((token) => [token.sector.toLowerCase(), token.tier]))).slice(0, 4),
    sources: [
      { label: "Pool depth", kind: "on-chain", detail: `${pool.length} pools compared within the matched cohort` },
      {
        label: "Score model",
        kind: "model",
        detail: `Weights · volume ${weights.volume}, momentum ${weights.momentum}, liquidity ${weights.liquidity}, data quality ${weights.dataQuality}, market cap ${weights.marketCap}`,
      },
      { label: "Volume profile", kind: "market", detail: "24h turnover vs tracked median" },
      { label: "Social velocity", kind: "social", detail: "Simulated mention growth index" },
    ],
    tokens: pool.map((token) => token.id),
  };
}

function RunCard({
  run,
  tokens,
  expanded,
  onToggle,
}: {
  run: ResearchRun;
  tokens: Token[];
  expanded: boolean;
  onToggle: () => void;
}) {
  const byId = new Map(tokens.map((token) => [token.id, token]));

  return (
    <Card tone={run.status === "running" ? "raised" : "ai"} className="overflow-hidden">
      <div className="flex items-start gap-2.5 p-3.5 pb-2">
        <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md bg-violet/12 text-violet ring-1 ring-inset ring-violet/25">
          {run.status === "running" ? (
            <svg viewBox="0 0 16 16" className="size-3 animate-spin" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
              <circle cx="8" cy="8" r="5.5" strokeOpacity="0.3" />
              <path d="M8 2.5A5.5 5.5 0 0 1 13.5 8" strokeLinecap="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" className="size-3" fill="currentColor" aria-hidden>
              <path d="M8 0.8l1.5 4.2 4.2 1.5-4.2 1.5L8 12.2 6.5 8 2.3 6.5 6.5 5z" />
            </svg>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[12.5px] font-medium text-ink">{run.query}</h3>
            <Badge tone={run.status === "running" ? "amber" : run.status === "queued" ? "neutral" : "violet"} size="xs" mono>
              {run.status}
            </Badge>
          </div>
          <p className="mt-0.5 font-mono text-[9.5px] text-dim">
            {run.status === "running" ? "streaming factors…" : `${formatAgo(run.agoMinutes)} · ${run.runtimeSeconds}s runtime`} ·{" "}
            {run.model}
          </p>
        </div>
        <div className="shrink-0 text-right">
          {run.status === "complete" ? (
            <>
              <p className="num font-mono text-[13px] font-medium text-violet">{run.confidence.toFixed(2)}</p>
              <p className="text-[9.5px] uppercase tracking-[0.1em] text-dim">confidence</p>
            </>
          ) : null}
        </div>
      </div>

      <p className="px-3.5 text-[11.5px] leading-relaxed text-ink/85">{run.summary}</p>

      {run.status === "complete" ? (
        <>
          {expanded ? (
            <div className="mt-2.5 space-y-3 px-3.5">
              <div>
                <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-violet/80">Thesis</p>
                <ul className="space-y-1.5">
                  {run.thesis.map((line) => (
                    <li key={line} className="flex gap-2 text-[10.5px] leading-relaxed text-muted">
                      <span className="mt-[0.42rem] size-1 shrink-0 rounded-full bg-violet/70" />
                      {line}
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-rose">Risks</p>
                <ul className="space-y-1.5">
                  {run.risks.map((line) => (
                    <li key={line} className="flex gap-2 text-[10.5px] leading-relaxed text-muted">
                      <span className="mt-[0.42rem] size-1 shrink-0 rounded-full bg-rose/60" />
                      {line}
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <p className="mb-1.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-dim">Sources</p>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {run.sources.map((source) => (
                    <div
                      key={source.label}
                      className="rounded-md border border-line bg-glass/[0.025] px-2 py-1.5"
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="size-1.5 rounded-full"
                          style={{
                            backgroundColor:
                              source.kind === "on-chain"
                                ? "var(--color-brand)"
                                : source.kind === "market"
                                  ? "var(--color-cyan)"
                                  : source.kind === "social"
                                    ? "var(--color-violet)"
                                    : "var(--color-amber)",
                          }}
                        />
                        <span className="text-[10px] font-medium text-ink">{source.label}</span>
                        <span className="ml-auto font-mono text-[9.5px] uppercase text-dim">{source.kind}</span>
                      </div>
                      <p className="mt-0.5 text-[9.5px] leading-relaxed text-dim">{source.detail}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 px-3.5">
            {run.tokens.slice(0, 5).map((tokenId) => {
              const token = byId.get(tokenId);
              if (!token) return null;
              return (
                <span
                  key={tokenId}
                  className="inline-flex items-center gap-1 rounded-md bg-glass/[0.05] px-1.5 py-0.5 text-[9.5px] text-muted ring-1 ring-inset ring-line"
                >
                  <span className="size-1 rounded-full" style={{ backgroundColor: token.accent }} />
                  {token.symbol}
                </span>
              );
            })}
            <button
              type="button"
              onClick={onToggle}
              className="ml-auto text-[10px] font-medium text-violet/90 hover:text-violet pointer-coarse:inline-flex pointer-coarse:min-h-8 pointer-coarse:items-center pointer-coarse:px-1"
            >
              {expanded ? "Collapse" : "Expand thesis, risks, sources"}
            </button>
          </div>
        </>
      ) : null}

      <div className="mt-2.5 flex items-center justify-between border-t border-violet/15 px-3.5 py-2">
        <div className="flex flex-wrap gap-1">
          {run.tags.slice(0, 4).map((tag) => (
            <span key={tag} className="font-mono text-[9.5px] uppercase tracking-[0.08em] text-dim">
              #{tag}
            </span>
          ))}
        </div>
        <span className="num font-mono text-[9.5px] uppercase tracking-[0.1em] text-dim">
          {run.status === "complete" ? "complete" : "in flight"}
        </span>
      </div>
    </Card>
  );
}

export function ResearchClient({
  runs,
  tokens: baseTokens,
  isLive,
}: {
  runs: ResearchRun[];
  tokens: Token[];
  /** Live data: the simulated composer stays off and no token list is sent. */
  isLive: boolean;
}) {
  const tokens = useScoredTokens(baseTokens);
  const { preferences, updateSection } = usePreferences();
  const { push } = useToast();
  const [history, setHistory] = useState<ResearchRun[]>(runs);
  const [prompt, setPrompt] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(runs[0]?.id ?? null);
  const [running, setRunning] = useState(false);
  const timerRef = useRef<number | null>(null);

  const stats = useMemo(() => {
    const complete = history.filter((run) => run.status === "complete");
    const avgConfidence = complete.reduce((acc, run) => acc + run.confidence, 0) / Math.max(complete.length, 1);
    return { count: history.length, complete: complete.length, avgConfidence };
  }, [history]);

  const submit = (text: string) => {
    const query = text.trim();
    // Never generate simulated "research" about live tokens.
    if (!query || running || isLive) return;

    const placeholderId = `run-local-${Date.now()}`;
    const placeholder: ResearchRun = {
      id: placeholderId,
      query,
      status: "running",
      createdAt: new Date().toISOString(),
      agoMinutes: 0,
      runtimeSeconds: 0,
      confidence: 0,
      model: preferences.ai.model,
      summary: "Pulling pool depth, holder spread and momentum factors for the matched cohort.",
      thesis: [],
      risks: [],
      tags: [],
      sources: [],
      tokens: [],
    };

    setHistory((current) => [placeholder, ...current]);
    setExpandedId(placeholderId);
    setPrompt("");
    setRunning(true);

    timerRef.current = window.setTimeout(() => {
      // Same model as the placeholder, even if the selection changes while the run is in flight.
      const finished = synthesizeRun(query, tokens, placeholderId, placeholder.model);
      setHistory((current) => current.map((run) => (run.id === placeholderId ? finished : run)));
      setRunning(false);
      push({
        title: "Research run complete",
        description: `${finished.tokens.length} tokens analysed · confidence ${finished.confidence.toFixed(2)}`,
        tone: "success",
      });
    }, 1500);
  };

  const onModelChange = (value: string) => {
    updateSection("ai", { model: value as typeof preferences.ai.model });
  };

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="AI research"
        title="Ask a question, get a grounded thesis"
        description={
          isLive
            ? "Every run will be structured as summary, thesis, risks and sources — so you can audit the reasoning. An AI provider is not connected yet, so no runs are generated on live data."
            : "Every run is structured as summary, thesis, risks and sources — so you can audit the reasoning instead of trusting a paragraph. Runs here are simulated locally; no model API is called."
        }
        actions={
          <>
            {/* On live data no model runs, so naming one would imply it does. */}
            {isLive ? null : (
              <Badge tone="violet" size="sm" mono>
                <ToneDot tone="violet" />
                {preferences.ai.model}
              </Badge>
            )}
            <Badge tone="outline" size="sm" mono>
              {stats.complete} complete
            </Badge>
          </>
        }
      />

      <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_290px]">
        <div className="flex min-w-0 flex-col gap-2.5">
          <Card tone="ai">
            <div className="p-3.5">
              <CardHeader
                title="New research run"
                hint="Describe what you want to understand — the composer maps it to tracked tokens."
                action={<Badge tone="violet" size="xs" mono>{isLive ? "not connected" : "simulated"}</Badge>}
              />
              {isLive ? (
                <div className="mt-2.5 rounded-lg border border-violet/20 bg-violet/[0.06] px-3 py-2.5">
                  <p className="text-[11.5px] font-medium text-ink">AI provider not connected</p>
                  <p className="mt-1 text-[10.5px] leading-relaxed text-muted">
                    Research on live data needs a real AI model, configured on the server. Until then no analysis is
                    generated — Longtail Scout will not present templated text as AI research about real tokens. Market
                    data, scores and risk indicators on the other screens are live.
                  </p>
                </div>
              ) : null}
              <form
                hidden={isLive}
                onSubmit={(event) => {
                  event.preventDefault();
                  submit(prompt);
                }}
                className="mt-2.5"
              >
                <div className="relative rounded-lg bg-void/50 ring-1 ring-inset ring-violet/20 focus-within:ring-violet/45">
                  <textarea
                    value={prompt}
                    onChange={(event) => setPrompt(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.shiftKey) {
                        event.preventDefault();
                        submit(prompt);
                      }
                    }}
                    rows={3}
                    placeholder="e.g. Which long-tail tokens have rising pool depth but flat price? Where is my exit liquidity weakest?"
                    aria-label="Research prompt"
                    className="w-full resize-none bg-transparent px-3 py-2.5 text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-dim"
                  />
                  <div className="flex items-center justify-between gap-2 border-t border-violet/15 px-2.5 py-1.5">
                    <div className="flex items-center gap-2 text-[9.5px] text-dim">
                      <kbd className="rounded border border-line px-1 font-mono text-[9.5px]">↵</kbd> run
                      <kbd className="rounded border border-line px-1 font-mono text-[9.5px]">⇧↵</kbd> newline
                    </div>
                    <Button type="submit" variant="ai" size="sm" disabled={!prompt.trim() || running}>
                      {running ? "Running…" : "Run research"}
                    </Button>
                  </div>
                </div>
              </form>

              <div className="mt-2 flex flex-wrap gap-1.5" hidden={isLive}>
                {RESEARCH_PROMPT_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => {
                      setPrompt(suggestion);
                      submit(suggestion);
                    }}
                    disabled={running}
                    className="rounded-md border border-violet/18 bg-violet/[0.06] px-2 py-1 text-left text-[10.5px] text-violet/85 transition-colors hover:bg-violet/[0.12] disabled:opacity-40 pointer-coarse:min-h-9 pointer-coarse:px-3 pointer-coarse:text-[11px]"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          </Card>

          {history.map((run) => (
            <RunCard
              key={run.id}
              run={run}
              tokens={tokens}
              expanded={expandedId === run.id}
              onToggle={() => setExpandedId((current) => (current === run.id ? null : run.id))}
            />
          ))}
        </div>

        <div className="flex flex-col gap-2.5">
          {isLive ? (
            <Card className="h-fit">
              <div className="p-3.5">
                <CardHeader title="AI model" hint="Not connected" />
                <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
                  AI research is not connected yet — no model runs on live data.
                </p>
              </div>
            </Card>
          ) : (
            <Card className="h-fit">
              <div className="p-3.5">
                <CardHeader title="Run settings" hint="Persisted to your AI preferences" />
                <div className="mt-1 space-y-2.5">
                  <div>
                    <p className="mb-1 text-[10px] uppercase tracking-[0.1em] text-dim">Model</p>
                    <Select
                      ariaLabel="Research model"
                      value={preferences.ai.model}
                      onChange={onModelChange}
                      options={[
                        { value: "scout-fast", label: "Scout Fast" },
                        { value: "scout-deep", label: "Scout Deep" },
                        { value: "scout-research", label: "Scout Research" },
                      ]}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase tracking-[0.1em] text-dim">Depth</span>
                    <span className="font-mono text-[10px] capitalize text-muted">{preferences.ai.depth}</span>
                  </div>
                  <Switch
                    checked={preferences.ai.includeRisks}
                    onChange={(value) => updateSection("ai", { includeRisks: value })}
                    label="Include risks"
                    description="Always surface downside before signals."
                  />
                  <Switch
                    checked={preferences.ai.citeSources}
                    onChange={(value) => updateSection("ai", { citeSources: value })}
                    label="Cite sources"
                    description="Attach provenance to each claim."
                  />
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-[0.1em] text-dim">Temperature</span>
                      <span className="num font-mono text-[10px] text-muted">{preferences.ai.temperature.toFixed(1)}</span>
                    </div>
                    <Meter
                      value={preferences.ai.temperature * 100}
                      color="var(--color-violet)"
                      height={4}
                      className="mt-1"
                    />
                    <p className="mt-1 text-[9px] leading-relaxed text-dim">
                      Lower values keep theses tighter to the data; higher values explore more speculative threads.
                    </p>
                  </div>
                </div>
              </div>
            </Card>
          )}

          <Card>
            <div className="p-3.5">
              <CardHeader title="Run summary" hint="This session" />
              <div className="mt-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] text-muted">Runs</span>
                  <span className="num font-mono text-[11px] text-ink">{stats.count}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] text-muted">Completed</span>
                  <span className="num font-mono text-[11px] text-ink">{stats.complete}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] text-muted">Avg confidence</span>
                  <span className="num font-mono text-[11px] text-violet">
                    {stats.avgConfidence ? stats.avgConfidence.toFixed(2) : "—"}
                  </span>
                </div>
              </div>
              <p className="mt-2.5 border-t border-line pt-2 text-[9.5px] leading-relaxed text-dim">
                {isLive
                  ? "Connecting an AI provider is planned for phase 5; the server will send it verified CoinGecko data only."
                  : "Runs are generated locally from the mock dataset. Wiring a real model only requires replacing the composer in the provider layer."}
              </p>
            </div>
          </Card>

          <Card>
            <div className="p-3.5">
              <CardHeader title="Prompt patterns" hint="What works well" />
              <ul className="mt-2 space-y-1.5 text-[10px] leading-relaxed text-muted">
                {[
                  "Name a token, sector or risk question.",
                  "Ask for comparisons, not predictions.",
                  "Request exit-liquidity or holder-spread views.",
                  "Add a time window: this week, 30 days.",
                ].map((line) => (
                  <li key={line} className="flex gap-1.5">
                    <span className="text-violet/70">›</span>
                    {line}
                  </li>
                ))}
              </ul>
            </div>
          </Card>
        </div>
      </div>

      <div className="rounded-lg border border-line bg-surface/50 px-3.5 py-2.5 text-[9.5px] leading-relaxed text-dim">
        <span className="font-semibold uppercase tracking-[0.12em] text-muted">Note · </span>
        {isLive
          ? "No AI provider is configured, so research is off for live data. When one is added, it will run on the server, receive only verified market data, and label its interpretation separately from the data."
          : "Research here is a deterministic simulation over mock data. No prompt leaves the browser and no external API is contacted."}
      </div>
    </div>
  );
}
