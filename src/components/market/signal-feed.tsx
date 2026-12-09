"use client";

import Link from "next/link";
import { Badge, ToneDot } from "@/components/ui/badge";
import { formatAgo, formatScanTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Signal, SignalKind, TokenSummary } from "@/lib/types";

const KIND_META: Record<SignalKind, { label: string; tone: "mint" | "amber" | "cyan" | "rose" | "violet" }> = {
  breakout: { label: "Breakout", tone: "violet" },
  accumulation: { label: "Accumulation", tone: "cyan" },
  liquidity: { label: "Liquidity", tone: "mint" },
  warning: { label: "Warning", tone: "rose" },
  young_pool: { label: "Young pool", tone: "amber" },
};

export function SignalFeed({
  signals,
  tokens,
  limit,
  compact,
}: {
  signals: Signal[];
  tokens: TokenSummary[];
  limit?: number;
  compact?: boolean;
}) {
  const byId = new Map(tokens.map((token) => [token.id, token]));
  const visible = limit ? signals.slice(0, limit) : signals;

  return (
    <ul className="divide-y divide-line/70">
      {visible.map((signal) => {
        const token = byId.get(signal.tokenId);
        const meta = KIND_META[signal.kind];
        return (
          <li key={signal.id}>
            <Link
              href={token ? `/token/${token.slug}` : "/scanner"}
              className="group flex items-start gap-3 px-3.5 py-2.5 transition-colors hover:bg-glass/[0.026]"
            >
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-glass/[0.04] ring-1 ring-inset ring-line">
                <ToneDot tone={meta.tone} pulse={signal.strength >= 85} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="truncate text-[12px] font-medium text-ink group-hover:text-accent">
                    {signal.title}
                  </p>
                  <span className="num ml-auto shrink-0 font-mono text-[10px] text-dim">
                    {signal.asOf ? `data ${formatScanTime(signal.asOf).slice(11)}` : formatAgo(signal.agoMinutes)}
                  </span>
                </div>
                {!compact ? (
                  <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-relaxed text-muted">{signal.detail}</p>
                ) : null}
                <div className="mt-1 flex items-center gap-2">
                  <Badge tone={meta.tone} size="xs" mono>
                    {meta.label}
                  </Badge>
                  <span className="num font-mono text-[9.5px] text-dim">strength {signal.strength}</span>
                  {token ? (
                    <span className="ml-auto text-[9.5px] text-dim">
                      {token.sector} · {token.score.grade ?? "n/a"}
                    </span>
                  ) : null}
                </div>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function SignalFeedSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <ul className="divide-y divide-line/70">
      {Array.from({ length: rows }).map((_, index) => (
        <li key={index} className="flex items-center gap-3 px-3.5 py-3">
          <span className="size-7 animate-pulse rounded-md bg-glass/[0.04]" />
          <span className="flex-1 space-y-1.5">
            <span className="block h-2 w-1/2 animate-pulse rounded bg-glass/[0.05]" />
            <span className="block h-2 w-3/4 animate-pulse rounded bg-glass/[0.03]" />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function severityClass(kind: SignalKind): string {
  return cn(
    kind === "warning" && "text-rose",
    kind === "breakout" && "text-violet",
    kind === "accumulation" && "text-cyan",
    kind === "liquidity" && "text-mint",
  );
}
