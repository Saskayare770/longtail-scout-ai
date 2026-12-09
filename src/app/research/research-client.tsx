"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PageIntro } from "@/components/ui/page-intro";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, ToneDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/providers/toast-provider";
import { useScoredTokens } from "@/components/providers/use-scored-tokens";
import { LiveResearch, type ResearchAvailability } from "@/components/research/live-research";
import type { ResearchPickerToken, ResearchPrefill } from "@/components/research/composer-logic";
import { formatAgo, orDash, formatCompact } from "@/lib/format";
import { RESEARCH_PROMPT_SUGGESTIONS } from "@/lib/mock/research";
import { averageScore, scoreSortValue } from "@/lib/score";
import type { ListToken, ResearchRun, Scored } from "@/lib/types";
import { compareNullable, hashString, seededRandom } from "@/lib/utils";

/** Label used instead of a model name: no model produces the simulated runs. */
const SIMULATED_MODEL = "simulated";

/** Builds a plausible structured thesis from the user's prompt + the simulated dataset. */
function synthesizeRun(query: string, tokens: Scored<ListToken>[], runId: string, agoMinutes = 0): ResearchRun {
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
    model: SIMULATED_MODEL,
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
  tokens: Scored<ListToken>[];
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
            <Badge tone="amber" size="xs" mono>
              simulated
            </Badge>
          </div>
          <p className="mt-0.5 font-mono text-[9.5px] text-dim">
            {run.status === "running" ? "streaming factors…" : `${formatAgo(run.agoMinutes)} · ${run.runtimeSeconds}s runtime`} ·
            simulated demo, no AI model
          </p>
        </div>
        <div className="shrink-0 text-right">
          {run.status === "complete" ? (
            <>
              <p className="num font-mono text-[13px] font-medium text-violet">{run.confidence.toFixed(2)}</p>
              <p className="text-[9.5px] uppercase tracking-[0.1em] text-dim">sim. confidence</p>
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
              aria-expanded={expanded}
              className="ml-auto text-[10px] font-medium text-violet/90 hover:text-violet pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center pointer-coarse:px-1"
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

/** The simulated dataset's research demo: runs are templated locally and never sent to a model. */
function SimulatedResearch({ runs, tokens: baseTokens }: { runs: ResearchRun[]; tokens: ListToken[] }) {
  const tokens = useScoredTokens(baseTokens);
  const { push } = useToast();
  const [history, setHistory] = useState<ResearchRun[]>(runs);
  const [prompt, setPrompt] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(runs[0]?.id ?? null);
  const [running, setRunning] = useState(false);
  const timerRef = useRef<number | null>(null);

  // Leaving the page mid-run cancels the simulated run, so no "run complete" toast fires afterwards.
  useEffect(() => {
    const timer = timerRef;
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  const stats = useMemo(() => {
    const complete = history.filter((run) => run.status === "complete");
    const avgConfidence = complete.reduce((acc, run) => acc + run.confidence, 0) / Math.max(complete.length, 1);
    return { count: history.length, complete: complete.length, avgConfidence };
  }, [history]);

  const submit = (text: string) => {
    const query = text.trim();
    if (!query || running) return;

    const placeholderId = `run-local-${Date.now()}`;
    const placeholder: ResearchRun = {
      id: placeholderId,
      query,
      status: "running",
      createdAt: new Date().toISOString(),
      agoMinutes: 0,
      runtimeSeconds: 0,
      confidence: 0,
      model: SIMULATED_MODEL,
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
      timerRef.current = null;
      const finished = synthesizeRun(query, tokens, placeholderId);
      setHistory((current) => current.map((run) => (run.id === placeholderId ? finished : run)));
      setRunning(false);
      push({
        title: "Simulated run complete",
        description: `${finished.tokens.length} tokens · simulated confidence ${finished.confidence.toFixed(2)}`,
        tone: "success",
      });
    }, 1500);
  };

  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        eyebrow="AI research · simulated"
        title="Ask a question, get a grounded thesis"
        description="Every run is structured as summary, thesis, risks and sources — so you can audit the reasoning instead of trusting a paragraph. Runs here are simulated locally from the simulated dataset; no AI model is called. Real AI research runs on live data."
        actions={
          <>
            <Badge tone="amber" size="sm" mono>
              <ToneDot tone="amber" />
              simulated
            </Badge>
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
                action={<Badge tone="amber" size="xs" mono>simulated</Badge>}
              />
              <form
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
                    aria-label="Research prompt (simulated)"
                    className="w-full resize-none bg-transparent px-3 py-2.5 text-[12.5px] leading-relaxed text-ink outline-none placeholder:text-dim"
                  />
                  <div className="flex items-center justify-between gap-2 border-t border-violet/15 px-2.5 py-1.5">
                    <div className="flex items-center gap-2 text-[9.5px] text-dim">
                      <kbd className="rounded border border-line px-1 font-mono text-[9.5px]">↵</kbd> run
                      <kbd className="rounded border border-line px-1 font-mono text-[9.5px]">⇧↵</kbd> newline
                    </div>
                    <Button type="submit" variant="ai" size="sm" disabled={!prompt.trim() || running}>
                      {running ? "Running…" : "Run simulated research"}
                    </Button>
                  </div>
                </div>
              </form>

              <div className="mt-2 flex flex-wrap gap-1.5">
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
          <Card className="h-fit">
            <div className="p-3.5">
              <CardHeader title="Simulated mode" hint="No AI model is called" />
              <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
                These runs are built from a fixed template over the simulated dataset, in your browser. They show the
                structure of a research run, not real analysis.
              </p>
              <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">
                With live data on, AI research sends verified market data to an AI service and every statement cites
                its facts. Use “Switch to live data” at the top of the page when it is available.
              </p>
            </div>
          </Card>

          <Card>
            <div className="p-3.5">
              <CardHeader title="Run summary" hint="This session · simulated" />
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
                  <span className="text-[10.5px] text-muted">Avg simulated confidence</span>
                  <span className="num font-mono text-[11px] text-violet">
                    {stats.complete > 0 ? stats.avgConfidence.toFixed(2) : "—"}
                  </span>
                </div>
              </div>
              <p className="mt-2.5 border-t border-line pt-2 text-[9.5px] leading-relaxed text-dim">
                Runs are generated locally from the simulated dataset and are not saved.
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
        Research here is a deterministic simulation over the simulated dataset. No prompt leaves the browser and no
        external API is contacted.
      </div>
    </div>
  );
}

export type ResearchClientProps =
  | { mode: "simulated"; runs: ResearchRun[]; tokens: ListToken[] }
  | { mode: "live"; availability: ResearchAvailability; tokens: ResearchPickerToken[]; prefill: ResearchPrefill };

export function ResearchClient(props: ResearchClientProps) {
  if (props.mode === "live") {
    return <LiveResearch availability={props.availability} tokens={props.tokens} prefill={props.prefill} />;
  }
  return <SimulatedResearch runs={props.runs} tokens={props.tokens} />;
}
