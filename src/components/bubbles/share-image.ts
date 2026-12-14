"use client";

import { bubbleLabel, layoutBubbles, moveStrength, type BubbleOptions } from "@/lib/bubbles";
import { bubblePct, moveTone } from "@/components/bubbles/bubble-field";
import type { ListToken } from "@/lib/types";

/**
 * The Share picture of the Bubbles screen, drawn on a canvas in the browser
 * (nothing is uploaded). Logos are left out: images from another host would
 * make the canvas unreadable ("tainted"), so bubbles carry symbol and move.
 */

export const SHARE_WIDTH = 1200;
export const SHARE_HEIGHT = 675;

export interface ShareMeta {
  title: string;
  subtitle: string;
  /** Host shown in the corner (the page's own host). */
  host: string;
  /** Simulated dataset: the picture says so, so it is never mistaken for live data. */
  simulated: boolean;
}

/** A post on X with the text and link filled in; the visitor edits and sends it themselves. */
export function xPostUrl(text: string, url: string): string {
  return `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`;
}

/** "#34d399" → "rgba(52, 211, 153, 0.4)"; anything that is not a 6-digit hex falls back to `fallback`. */
export function hexToRgba(hex: string, alpha: number, fallback = "rgba(160, 160, 200, 1)"): string {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!match) return fallback;
  const value = Number.parseInt(match[1], 16);
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 1000) / 1000;
  return `rgba(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255}, ${a})`;
}

function themeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(`--color-${name}`).trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}

/** Draws the picture and returns it as a PNG. */
export async function renderShareImage(
  tokens: readonly ListToken[],
  options: Pick<BubbleOptions, "period" | "sizeBy">,
  meta: ShareMeta,
): Promise<Blob> {
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = SHARE_WIDTH * scale;
  canvas.height = SHARE_HEIGHT * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available");
  ctx.scale(scale, scale);

  const colors = {
    ground: themeColor("void", "#121430"),
    panel: themeColor("panel", "#1d2044"),
    ink: themeColor("ink", "#eef0ff"),
    muted: themeColor("muted", "#a3a8cf"),
    dim: themeColor("dim", "#9095c2"),
    accent: themeColor("accent", "#b4a0ff"),
    brand: themeColor("brand", "#7c3aed"),
    amber: themeColor("amber", "#ffb545"),
    up: themeColor("mint", "#34d399"),
    down: themeColor("rose", "#ff5c7a"),
  };
  const font = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";

  ctx.fillStyle = colors.ground;
  ctx.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT);
  const glow = ctx.createRadialGradient(SHARE_WIDTH / 2, -120, 40, SHARE_WIDTH / 2, -120, 700);
  glow.addColorStop(0, hexToRgba(colors.brand, 0.35));
  glow.addColorStop(1, hexToRgba(colors.brand, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SHARE_WIDTH, SHARE_HEIGHT);

  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = colors.ink;
  ctx.font = `600 30px ${font}`;
  ctx.fillText(meta.title, 40, 58);
  ctx.fillStyle = colors.muted;
  ctx.font = `400 16px ${font}`;
  ctx.fillText(meta.subtitle, 40, 86);
  if (meta.simulated) {
    ctx.fillStyle = colors.amber;
    ctx.font = `600 16px ${font}`;
    ctx.textAlign = "right";
    ctx.fillText("Simulated data, not live", SHARE_WIDTH - 40, 58);
    ctx.textAlign = "left";
  }

  const area = { x: 40, y: 104, width: SHARE_WIDTH - 80, height: SHARE_HEIGHT - 104 - 56 };
  const bubbles = layoutBubbles(tokens, options, area.width, area.height);
  ctx.textAlign = "center";
  for (const bubble of bubbles) {
    const x = area.x + bubble.x;
    const y = area.y + bubble.y;
    const tone = moveTone(bubble.change);
    const base = tone === "up" ? colors.up : tone === "down" ? colors.down : colors.muted;
    const strength = moveStrength(bubble.change, options.period);
    const fill = ctx.createRadialGradient(x, y - bubble.r * 0.08, bubble.r * 0.38, x, y, bubble.r);
    fill.addColorStop(0, hexToRgba(base, 0.04 + strength * 0.1));
    fill.addColorStop(1, hexToRgba(base, 0.18 + strength * 0.4));
    ctx.beginPath();
    ctx.arc(x, y, bubble.r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = hexToRgba(base, 0.4 + strength * 0.45);
    ctx.stroke();

    const label = bubbleLabel(bubble.token.symbol);
    const symbolSize = Math.max(7, Math.min(22, bubble.r * 0.42, (1.95 * bubble.r) / Math.max(3, label.length)));
    const showChange = bubble.r >= 17;
    if (bubble.r >= 9) {
      ctx.fillStyle = colors.ink;
      ctx.font = `600 ${symbolSize}px ${font}`;
      ctx.fillText(label, x, showChange ? y - 1 : y + symbolSize * 0.35);
    }
    if (showChange) {
      const size = Math.max(8, Math.min(15, bubble.r * 0.27));
      ctx.fillStyle = base;
      ctx.font = `500 ${size}px ui-monospace, monospace`;
      ctx.fillText(bubblePct(bubble.change), x, y + size + 2);
    }
  }

  ctx.textAlign = "left";
  ctx.fillStyle = colors.accent;
  ctx.font = `600 17px ${font}`;
  ctx.fillText(meta.host, 40, SHARE_HEIGHT - 22);
  ctx.textAlign = "right";
  ctx.fillStyle = colors.dim;
  ctx.font = `400 13px ${font}`;
  ctx.fillText("Data: CoinGecko · DexScreener · Not financial advice", SHARE_WIDTH - 40, SHARE_HEIGHT - 22);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture could not be made"))), "image/png");
  });
}

/** Saves the picture through the browser's download. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Phones and tablets open their share sheet with the picture attached; other
 * devices (or a refused share sheet) download it.
 */
export async function shareOrDownload(blob: Blob, filename: string, text: string, url: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const file = new File([blob], filename, { type: "image/png" });
  const touch = window.matchMedia("(pointer: coarse)").matches;
  if (touch && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text, url });
      return "shared";
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    }
  }
  downloadBlob(blob, filename);
  return "downloaded";
}
