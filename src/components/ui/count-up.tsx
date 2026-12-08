"use client";

import { useEffect, useRef } from "react";
import { usePreferences } from "@/components/providers/preferences-provider";

/** Splits "$1.15B" / "1,512" / "46.3" into prefix, number and suffix; null when there is no number. */
export function parseDisplayNumber(text: string): { prefix: string; value: number; decimals: number; grouped: boolean; suffix: string } | null {
  const match = /^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/.exec(text);
  if (!match) return null;
  const [, prefix, digits, suffix] = match;
  const value = Number(digits.replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  const decimals = digits.includes(".") ? digits.split(".")[1].length : 0;
  return { prefix, value, decimals, grouped: digits.includes(","), suffix };
}

function formatLike(value: number, decimals: number, grouped: boolean): string {
  return grouped
    ? value.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : value.toFixed(decimals);
}

/**
 * Shows `text` and, once after mount, counts its number up from zero (like the
 * reference video's "in numbers" section). Server and first client render show
 * the real value, so hydration matches and no-JS readers see the real number.
 * Skipped for reduced motion and for text without a number ("—").
 *
 * The animation writes to the existing text node only, so React's later
 * updates still land on the same node.
 */
export function CountUp({ text, durationMs = 900, className }: { text: string; durationMs?: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const played = useRef(false);
  const { preferences } = usePreferences();
  const reduced = preferences.reducedMotion;

  useEffect(() => {
    const node = ref.current?.firstChild;
    if (played.current || !node || node.nodeType !== Node.TEXT_NODE) return;
    played.current = true;
    const parsed = parseDisplayNumber(text);
    const systemReduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!parsed || parsed.value === 0 || reduced || systemReduced) return;

    const start = performance.now();
    let frame = 0;
    let written: string | null = null;
    const tick = (now: number) => {
      // rAF passes the frame's start time, which can be slightly earlier than `start`: clamp at 0,
      // or the first frame shows a negative number (and stays there in a background tab).
      const progress = Math.max(0, Math.min(1, (now - start) / durationMs));
      const eased = 1 - Math.pow(1 - progress, 3);
      written =
        progress >= 1
          ? text
          : `${parsed.prefix}${formatLike(parsed.value * eased, parsed.decimals, parsed.grouped)}${parsed.suffix}`;
      node.nodeValue = written;
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      // Cancelled before the end (e.g. StrictMode's test unmount): let the next run play it.
      if (written !== text) played.current = false;
      // Never leave a partial number behind. If React already wrote a newer value, leave it.
      if (written !== null && node.nodeValue === written) node.nodeValue = text;
    };
  }, [text, durationMs, reduced]);

  return (
    <span ref={ref} className={className}>
      {text}
    </span>
  );
}
