"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { TokenMark } from "@/components/market/token-mark";
import { bubbleLabel, layoutBubbles, moveStrength, type BubbleOptions } from "@/lib/bubbles";
import { formatPct } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ListToken } from "@/lib/types";

/** Box height for a width: wide on desktop, taller than wide on phones so bubbles stay big enough to tap. */
export function fieldHeight(width: number): number {
  if (width < 640) return Math.round(Math.min(660, Math.max(440, width * 1.45)));
  return Math.round(Math.min(680, Math.max(420, width * 0.58)));
}

/** "up", "down" or "flat" — the tint and the words a bubble uses. */
export function moveTone(change: number): "up" | "down" | "flat" {
  return change > 0 ? "up" : change < 0 ? "down" : "flat";
}

export const TONE_VAR = { up: "var(--color-mint)", down: "var(--color-rose)", flat: "var(--color-muted)" } as const;

/** Percent text for a bubble: one decimal, none from 100% up. */
export function bubblePct(change: number): string {
  return formatPct(change, { decimals: Math.abs(change) >= 100 ? 0 : 1 });
}

/**
 * The bubbles: one button per token, placed by the pure layout in
 * src/lib/bubbles.ts for the box's measured size. Positions glide when the
 * options change and each bubble floats a little; both are transform-only and
 * stop with reduced motion (globals.css).
 */
export function BubbleField({
  tokens,
  options,
  selectedId,
  onSelect,
  describe,
}: {
  tokens: readonly ListToken[];
  options: Pick<BubbleOptions, "period" | "sizeBy">;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Accessible name and hover text for a bubble. */
  describe: (token: ListToken, change: number) => string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    // Rounded to 8 px so a scrollbar appearing or a sub-pixel change does not lay everything out again.
    const measure = () => setWidth(Math.max(240, Math.round(box.clientWidth / 8) * 8));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const height = width === null ? 520 : fieldHeight(width);
  const bubbles = useMemo(
    () => (width === null ? [] : layoutBubbles(tokens, options, width, height)),
    [tokens, options, width, height],
  );

  return (
    <div ref={boxRef} className="relative w-full overflow-hidden" style={{ height }}>
      {bubbles.map((bubble, index) => {
        const { token, change, x, y, r } = bubble;
        const tone = moveTone(change);
        const strength = moveStrength(change, options.period);
        const color = TONE_VAR[tone];
        const label = bubbleLabel(token.symbol);
        const symbolSize = Math.max(7, Math.min(20, r * 0.42, (1.95 * r) / Math.max(3, label.length)));
        const showSymbol = r >= 9;
        const showChange = r >= 17;
        const logoSize = r >= 34 ? Math.round(Math.min(40, r * 0.5)) : 0;
        const selected = token.id === selectedId;
        return (
          <button
            key={token.id}
            type="button"
            onClick={() => onSelect(selected ? null : token.id)}
            aria-pressed={selected}
            aria-label={describe(token, change)}
            title={describe(token, change)}
            className={cn(
              "group absolute left-0 top-0 rounded-full outline-none transition-transform duration-700 ease-[cubic-bezier(0.2,0.7,0.3,1)]",
              "focus-visible:ring-2 focus-visible:ring-accent",
              selected && "z-10",
            )}
            style={{ width: r * 2, height: r * 2, transform: `translate(${x - r}px, ${y - r}px)` }}
          >
            <span
              className="bubble-float block size-full"
              style={{ animationDuration: `${7 + (index % 5) * 1.3}s`, animationDelay: `-${(index * 0.61) % 9}s` }}
            >
              <span
                className={cn(
                  "flex size-full flex-col items-center justify-center gap-[2px] overflow-hidden rounded-full transition-transform duration-200 group-hover:scale-[1.06]",
                  selected && "scale-[1.08]",
                )}
                style={{
                  background: `radial-gradient(circle at 50% 42%, color-mix(in srgb, ${color} ${Math.round(4 + strength * 10)}%, transparent) 38%, color-mix(in srgb, ${color} ${Math.round(18 + strength * 40)}%, transparent) 100%)`,
                  boxShadow: selected
                    ? `inset 0 0 0 2px var(--color-accent), 0 0 0 2px color-mix(in srgb, var(--color-accent) 35%, transparent)`
                    : `inset 0 0 0 1.5px color-mix(in srgb, ${color} ${Math.round(40 + strength * 45)}%, transparent)`,
                }}
              >
                {logoSize ? <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={logoSize} /> : null}
                {showSymbol ? (
                  <span className="max-w-[88%] truncate font-semibold leading-none text-ink" style={{ fontSize: symbolSize }}>
                    {label}
                  </span>
                ) : null}
                {showChange ? (
                  <span
                    className={cn(
                      "num font-mono font-medium leading-none",
                      tone === "up" ? "text-mint" : tone === "down" ? "text-rose" : "text-muted",
                    )}
                    style={{ fontSize: Math.max(8, Math.min(14, r * 0.27)) }}
                  >
                    {bubblePct(change)}
                  </span>
                ) : null}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
