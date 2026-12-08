"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Meter } from "@/components/ui/meter";
import { LANGUAGE_LABEL } from "@/components/research/composer-logic";
import { factChipText, formatAsOf, formatFactValue, sourceLabel } from "@/components/research/fact-format";
import { AI_TEMPLATES, type AiClaim, type AiFact, type AiLanguage, type AiResearchRun } from "@/lib/ai/types";
import { formatScanTime } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Fixed wording under every AI answer (no provider or model name). */
export const DISCLAIMER_TEXT = "AI interpretation of the data above — not financial advice. Check the facts before acting.";

function coverageColor(coverage: number): string {
  if (coverage >= 80) return "var(--color-mint)";
  if (coverage >= 50) return "var(--color-amber)";
  return "var(--color-rose)";
}

function FactChip({ fact }: { fact: AiFact }) {
  return (
    <span
      title={`${sourceLabel(fact.source)} · as of ${formatAsOf(fact.asOf)}`}
      className={cn(
        "num inline-flex items-center rounded bg-glass/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] leading-tight ring-1 ring-inset ring-line",
        fact.value === null ? "text-amber" : "text-muted",
      )}
    >
      {factChipText(fact)}
    </span>
  );
}

function ClaimList({
  title,
  claims,
  facts,
  tone,
  language,
}: {
  title: string;
  claims: AiClaim[];
  facts: ReadonlyMap<string, AiFact>;
  tone: "thesis" | "risk";
  language: AiLanguage;
}) {
  return (
    <div>
      <h4
        className={cn(
          "mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em]",
          tone === "risk" ? "text-rose" : "text-accent",
        )}
      >
        {title}
      </h4>
      {claims.length === 0 ? (
        <p className="text-[10.5px] text-dim">No statement in this section passed validation.</p>
      ) : (
        <ul className="space-y-2">
          {claims.map((claim, index) => {
            const cited = claim.facts
              .map((id) => facts.get(id))
              .filter((fact): fact is AiFact => fact !== undefined);
            return (
              <li key={`${index}:${claim.text}`} className="flex gap-2">
                <span
                  aria-hidden
                  className={cn("mt-[0.45rem] size-1 shrink-0 rounded-full", tone === "risk" ? "bg-rose/70" : "bg-accent/70")}
                />
                <div className="min-w-0">
                  <p lang={language} className="text-[11px] leading-relaxed text-ink/85">
                    {claim.text}
                  </p>
                  {cited.length > 0 ? (
                    <ul className="mt-1 flex flex-wrap gap-1" aria-label="Cited facts">
                      {cited.map((fact) => (
                        <li key={fact.id}>
                          <FactChip fact={fact} />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * One AI research run: what was asked, the model's sourced statements with the
 * facts each one cites, what was unknown, and everything that was sent.
 */
/** Data older than this when the run started gets a visible warning. */
export const STALE_DATA_MINUTES = 60;

/** Minutes between the oldest input observation and the run, or null when unknown. */
export function dataAgeMinutes(run: Pick<AiResearchRun, "createdAt" | "dataAsOf">): number | null {
  if (!run.dataAsOf) return null;
  const minutes = (Date.parse(run.createdAt) - Date.parse(run.dataAsOf)) / 60_000;
  return Number.isFinite(minutes) ? Math.max(0, Math.round(minutes)) : null;
}

export function formatDataAge(minutes: number): string {
  if (minutes < 120) return `${minutes} minutes`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} hours`;
  return `${Math.round(minutes / 1_440)} days`;
}

export function AiRunCard({ run, defaultOpen = false }: { run: AiResearchRun; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const detailsId = useId();
  const facts = useMemo(() => new Map(run.facts.map((fact) => [fact.id, fact])), [run.facts]);
  const template = AI_TEMPLATES[run.template];
  const symbols = run.tokens.map((token) => token.symbol || token.id);

  return (
    <Card tone="ai" className="overflow-hidden">
      <article aria-label={`${template.label}: ${symbols.join(", ")}`}>
        <div className="flex items-start gap-2.5 p-3.5 pb-2">
          <span
            aria-hidden
            className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-md bg-violet/12 text-violet ring-1 ring-inset ring-violet/25"
          >
            <svg viewBox="0 0 16 16" className="size-3" fill="currentColor">
              <path d="M8 0.8l1.5 4.2 4.2 1.5-4.2 1.5L8 12.2 6.5 8 2.3 6.5 6.5 5z" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-[12.5px] font-semibold text-ink">
                {template.label} <span className="font-mono font-medium text-muted">· {symbols.join(" · ")}</span>
              </h3>
              <Badge tone="outline" size="xs">
                {LANGUAGE_LABEL[run.language]}
              </Badge>
              {run.cached ? (
                <Badge tone="cyan" size="xs" mono title="Answered from the server's 15-minute cache; it did not use one of your runs.">
                  cached
                </Badge>
              ) : null}
            </div>
            <p className="mt-0.5 font-mono text-[9.5px] text-dim">
              <time dateTime={run.createdAt}>{formatScanTime(run.createdAt)}</time>
              {run.dataAsOf ? ` · data as of ${formatScanTime(run.dataAsOf)}` : ""}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="num font-mono text-[13px] font-medium text-ink">{run.coverage}%</p>
            <p className="text-[9px] uppercase tracking-[0.1em] text-dim">data coverage</p>
          </div>
        </div>

        {dataAgeMinutes(run) !== null && (dataAgeMinutes(run) as number) >= STALE_DATA_MINUTES ? (
          <p className="mx-3.5 mb-2 rounded-md border border-amber/25 bg-amber/[0.06] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber">
            The market data behind this answer was about {formatDataAge(dataAgeMinutes(run) as number)} old when it ran (it came
            from the server&apos;s cache). Prices may have moved since — run it again later for fresher data.
          </p>
        ) : null}

        {run.question ? (
          <p className="mx-3.5 mb-2 rounded-md border border-line bg-glass/[0.03] px-2.5 py-1.5 text-[11px] leading-relaxed text-muted">
            <span className="text-dim">Question: </span>
            {run.question}
          </p>
        ) : null}

        <p lang={run.language} className="px-3.5 text-[12px] leading-relaxed text-ink/90">
          {run.summary}
        </p>

        <div id={detailsId} hidden={!open} className="mt-3 space-y-3.5 px-3.5">
          <div className="grid gap-3.5 md:grid-cols-2">
            <ClaimList title="What the data shows" claims={run.thesis} facts={facts} tone="thesis" language={run.language} />
            <ClaimList title="Risks & gaps" claims={run.risks} facts={facts} tone="risk" language={run.language} />
          </div>

          {run.unknowns.length > 0 ? (
            <div>
              <h4 className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-amber">Unknown inputs</h4>
              <ul className="flex flex-wrap gap-1">
                {run.unknowns.map((label, index) => (
                  <li
                    key={`${index}:${label}`}
                    className="rounded bg-amber/[0.08] px-1.5 py-0.5 text-[10px] text-amber ring-1 ring-inset ring-amber/25"
                  >
                    {label}
                  </li>
                ))}
              </ul>
              <p className="mt-1 text-[10px] leading-relaxed text-dim">
                The sources did not report these values, so the AI was told they are unknown.
              </p>
            </div>
          ) : null}

          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">Data coverage {run.coverage}%</h4>
            </div>
            <Meter value={run.coverage} color={coverageColor(run.coverage)} height={4} className="mt-1" />
            <p className="mt-1 text-[10px] leading-relaxed text-dim">
              Computed by the app from how many key inputs (price, 24h change, market cap, volume, liquidity, holders,
              score) were known for these tokens. It is not a confidence score from the model.
            </p>
          </div>

          <div>
            <h4 className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-dim">Sources</h4>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {run.sources.map((source, index) => (
                <li
                  key={`${index}:${source.label}`}
                  className="rounded-md border border-line bg-glass/[0.025] px-2 py-1.5"
                >
                  <p className="text-[10.5px] text-ink">{sourceLabel(source.label)}</p>
                  <p className="num mt-0.5 font-mono text-[9.5px] text-dim">as of {formatAsOf(source.asOf)}</p>
                </li>
              ))}
            </ul>
          </div>

          <details className="group rounded-lg border border-line">
            <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2.5 py-1.5 text-[10.5px] font-medium text-muted hover:text-ink pointer-coarse:min-h-9 [&::-webkit-details-marker]:hidden">
              <svg
                viewBox="0 0 12 12"
                className="size-2.5 transition-transform group-open:rotate-90"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden
              >
                <path d="M4.5 2.5 8 6l-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Data sent to the AI ({run.facts.length} facts)
            </summary>
            <div className="overflow-x-auto border-t border-line scroll-thin">
              <table className="w-full min-w-[520px] text-left">
                <caption className="sr-only">Every fact sent to the AI for this run</caption>
                <thead>
                  <tr className="text-[9px] uppercase tracking-[0.1em] text-dim">
                    <th scope="col" className="px-2.5 py-1.5 font-semibold">
                      Fact
                    </th>
                    <th scope="col" className="px-2.5 py-1.5 text-right font-semibold">
                      Value
                    </th>
                    <th scope="col" className="px-2.5 py-1.5 font-semibold">
                      Source
                    </th>
                    <th scope="col" className="px-2.5 py-1.5 font-semibold">
                      As of
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {run.facts.map((fact) => (
                    <tr key={fact.id} className="border-t border-line/60 text-[10.5px]">
                      <td className="px-2.5 py-1 text-muted">{fact.label}</td>
                      <td
                        className={cn(
                          "num px-2.5 py-1 text-right font-mono",
                          fact.value === null ? "text-amber" : "text-ink",
                        )}
                      >
                        {formatFactValue(fact)}
                      </td>
                      <td className="px-2.5 py-1 text-dim">{sourceLabel(fact.source)}</td>
                      <td className="num whitespace-nowrap px-2.5 py-1 font-mono text-dim">{formatAsOf(fact.asOf)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          {run.droppedClaims > 0 ? (
            <p className="rounded-md border border-amber/20 bg-amber/[0.06] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-amber">
              {run.droppedClaims} {run.droppedClaims === 1 ? "statement was" : "statements were"} removed because{" "}
              {run.droppedClaims === 1 ? "it" : "they"} had no valid source, were too long, or read as advice or a prediction.
            </p>
          ) : null}
        </div>

        <p className="mx-3.5 mt-3 rounded-md bg-glass/[0.035] px-2.5 py-1.5 text-[10px] leading-relaxed text-dim">
          {DISCLAIMER_TEXT}
        </p>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-violet/15 px-3.5 py-2">
          {run.tokens.map((token) => (
            <Link
              key={token.id}
              href={`/token/${encodeURIComponent(token.id)}`}
              title={token.name}
              className="rounded bg-glass/[0.05] px-1.5 py-0.5 font-mono text-[9.5px] text-muted ring-1 ring-inset ring-line hover:bg-glass/[0.09] hover:text-ink pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center pointer-coarse:px-2"
            >
              {token.symbol || token.id}
            </Link>
          ))}
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls={detailsId}
            className="ml-auto text-[10.5px] font-medium text-accent hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-9 pointer-coarse:items-center pointer-coarse:px-1"
          >
            {open ? "Hide details" : "Show statements, sources and data"}
          </button>
        </div>
      </article>
    </Card>
  );
}
