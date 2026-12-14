import { formatPct } from "@/lib/format";

/**
 * Small helpers shared by the bubbles drawn as HTML (Overview preview), on the field's canvas and in the
 * Share picture.
 */

/** "up", "down" or "flat" — the tint and the words a bubble uses. */
export function moveTone(change: number): "up" | "down" | "flat" {
  return change > 0 ? "up" : change < 0 ? "down" : "flat";
}

export const TONE_VAR = { up: "var(--color-mint)", down: "var(--color-rose)", flat: "var(--color-muted)" } as const;

/** Percent text for a bubble: one decimal, none from 100% up. */
export function bubblePct(change: number): string {
  return formatPct(change, { decimals: Math.abs(change) >= 100 ? 0 : 1 });
}

/** "#34d399" → "rgba(52, 211, 153, 0.4)"; anything that is not a 6-digit hex falls back to `fallback`. */
export function hexToRgba(hex: string, alpha: number, fallback = "rgba(160, 160, 200, 1)"): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return fallback;
  const value = Number.parseInt(match[1], 16);
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 1000;
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${a})`;
}

/** A theme colour (`--color-<name>`) as hex, for canvas drawing; `fallback` when it is not a 6-digit hex. Browser only. */
export function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
