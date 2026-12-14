"use client";

import Link from "next/link";
import { useMemo, useRef, useSyncExternalStore } from "react";
import { BubbleFace } from "@/components/bubbles/bubble-field";
import { useBoxWidth, useBubbleMotion } from "@/components/bubbles/use-bubble-motion";
import { usePreferences } from "@/components/providers/preferences-provider";
import { BUBBLE_PREVIEW_OPTIONS, layoutBubbles, pickBubbleTokens } from "@/lib/bubbles";
import { formatInt } from "@/lib/format";
import type { Token } from "@/lib/types";

type PreviewToken = Pick<Token, "id" | "symbol" | "name" | "accent" | "image" | "metrics" | "sector">;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/**
 * The Overview's way into the Bubbles screen: a large card with the 24h moves of the most traded tokens as
 * drifting bubbles. The whole card is one link; the bubbles are a picture (hidden from screen readers,
 * which get the link's name instead). The picks need only the Overview's seed (it holds them), and they do
 * not depend on the visitor's settings.
 */
export function BubblePreview({ tokens }: { tokens: readonly PreviewToken[] }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const width = useBoxWidth(boxRef, 200);
  const { preferences } = usePreferences();
  const systemReduced = useSyncExternalStore(subscribeReducedMotion, () => window.matchMedia(REDUCED_MOTION_QUERY).matches, () => false);
  const reduced = preferences.reducedMotion || systemReduced;

  const picks = useMemo(() => pickBubbleTokens(tokens, BUBBLE_PREVIEW_OPTIONS).tokens, [tokens]);
  const height = width !== null && width < 640 ? 280 : 320;
  const bubbles = useMemo(
    () => (width === null ? [] : layoutBubbles(picks, BUBBLE_PREVIEW_OPTIONS, width, height)),
    [picks, width, height],
  );
  const items = useMemo(() => bubbles.map((bubble) => ({ id: bubble.token.id, x: bubble.x, y: bubble.y, r: bubble.r })), [bubbles]);
  const { register } = useBubbleMotion({ boxRef, items, width, height, drift: !reduced, reduced });
  const rising = bubbles.filter((bubble) => bubble.change > 0).length;

  return (
    <Link
      href="/bubbles"
      aria-label={`Open Token bubbles: the 24h moves of the ${formatInt(picks.length)} most traded Solana tokens, ${formatInt(rising)} up`}
      className="card reveal group relative block overflow-hidden p-3.5 transition-colors hover:border-line-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-accent">Token bubbles</p>
          <h2 className="mt-0.5 text-[15px] font-semibold tracking-tight text-ink sm:text-[16px]">What moved in the last 24h</h2>
          <p className="mt-0.5 text-[11px] text-dim">
            {picks.length > 0
              ? `${formatInt(picks.length)} most traded tokens · ${formatInt(rising)} up, ${formatInt(picks.length - rising)} down · green up, red down`
              : "Loading the most traded tokens…"}
          </p>
        </div>
        <span className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg btn-brand px-3 text-[12px] font-semibold transition group-hover:brightness-105 pointer-coarse:h-9">
          Open bubbles <span aria-hidden>→</span>
        </span>
      </div>
      <div ref={boxRef} className="relative mt-3 w-full overflow-hidden rounded-xl bg-glass/[0.03]" style={{ height }} aria-hidden>
        {bubbles.length === 0 ? <div className="shimmer absolute inset-0" /> : null}
        {bubbles.map(({ token, change, r }) => (
          <div
            key={token.id}
            ref={register(token.id)}
            className="pointer-events-none absolute left-0 top-0 will-change-transform"
            style={{ width: r * 2, height: r * 2 }}
          >
            <BubbleFace token={token} change={change} r={r} period={BUBBLE_PREVIEW_OPTIONS.period} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[10.5px] text-dim">
        Tap to open all bubbles: up to 1,000 tokens plus the top coins, 1h / 24h / 7d, drag them anywhere.
      </p>
    </Link>
  );
}
