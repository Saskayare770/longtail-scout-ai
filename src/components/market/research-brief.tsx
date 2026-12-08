"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatAgo } from "@/lib/format";
import type { ResearchRun } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Overview card for a run of the simulated dataset (live data has no stored
 * runs). It is a templated demo, so it is labelled simulated and never named
 * after a model.
 */
export function ResearchBrief({ run, compact }: { run: ResearchRun; compact?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const thesisId = useId();

  return (
    <Card tone="ai">
      <div className="p-3.5">
        <CardHeader
          title={
            <span className="flex items-center gap-1.5 text-violet">
              <svg viewBox="0 0 16 16" className="size-3" fill="currentColor" aria-hidden>
                <path d="M8 0.8l1.5 4.2 4.2 1.5-4.2 1.5L8 12.2 6.5 8 2.3 6.5 6.5 5z" />
              </svg>
              Research brief
            </span>
          }
          hint={`Simulated demo, no AI model · ${formatAgo(run.agoMinutes)} · simulated confidence ${run.confidence.toFixed(2)}`}
          action={
            <Badge tone="amber" size="xs" mono>
              simulated
            </Badge>
          }
        />

        <p className="mt-2.5 text-[11.5px] leading-relaxed text-ink/85">{run.summary}</p>

        {expanded ? (
          <ul id={thesisId} className="mt-2.5 space-y-1.5">
            {run.thesis.map((line) => (
              <li key={line} className="flex gap-2 text-[10.5px] leading-relaxed text-muted">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-violet/70" />
                {line}
              </li>
            ))}
          </ul>
        ) : null}

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {run.tags.slice(0, compact ? 2 : 4).map((tag) => (
            <span key={tag} className="rounded border border-violet/20 px-1.5 py-0.5 text-[9px] font-mono text-violet/80">
              {tag}
            </span>
          ))}
          <button
            type="button"
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            aria-controls={expanded ? thesisId : undefined}
            className="ml-auto text-[10px] font-medium text-violet/90 hover:text-violet pointer-coarse:inline-flex pointer-coarse:min-h-8 pointer-coarse:items-center"
          >
            {expanded ? "Collapse" : "Read thesis"}
          </button>
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-violet/15 px-3.5 py-2">
        <div className="flex flex-wrap gap-1">
          {run.tokens.slice(0, 4).map((tokenId) => (
            <Link
              key={tokenId}
              href={`/token/${tokenId}`}
              className="rounded bg-glass/[0.05] px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted hover:bg-glass/[0.09] hover:text-ink pointer-coarse:inline-flex pointer-coarse:min-h-8 pointer-coarse:items-center pointer-coarse:px-2"
            >
              {tokenId}
            </Link>
          ))}
        </div>
        <Link
          href="/research"
          className={cn(
            "text-[10px] font-medium text-violet/90 hover:text-violet",
            "pointer-coarse:inline-flex pointer-coarse:min-h-8 pointer-coarse:items-center",
          )}
        >
          Open research →
        </Link>
      </div>
    </Card>
  );
}
