import { bubblePct, hexToRgba, themeColor } from "@/components/bubbles/bubble-look";
import { bubbleLabel, moveStrength, type BubblePeriod } from "@/lib/bubbles";
import type { Body } from "@/lib/bubble-physics";
import type { ListToken } from "@/lib/types";

/**
 * Draws the Bubbles screen's field on one canvas. Moving a thousand HTML elements costs the browser ~40 ms
 * a frame (each is its own layer); a canvas costs one draw per bubble. Every bubble's face (tinted fill,
 * edge, logo, symbol, move) is drawn once into a picture (a sprite) and then only copied to where the bubble
 * is, each frame. The sprites share a few large canvases (an atlas): copying from one source is about five
 * times faster for the graphics card than from a thousand small ones. Browser-only (canvas, computed styles).
 */

/** What a bubble shows; built from the layout and the top-coin marks. */
export interface BubbleLook {
  token: Pick<ListToken, "id" | "symbol" | "image">;
  change: number;
  /** A top coin from another chain: a dashed ring. */
  marked: boolean;
}

export interface FieldState {
  looks: Map<string, BubbleLook>;
  period: BubblePeriod;
  selectedId: string | null;
  hoveredId: string | null;
  draggingId: string | null;
  /** The bubble whose (hidden) button has keyboard focus: it gets a focus ring. */
  focusId: string | null;
}

interface Colors {
  up: string;
  down: string;
  flat: string;
  ink: string;
  accent: string;
}

/** Logos at or above this radius (CSS px), as on the HTML bubbles. */
const LOGO_MIN_RADIUS = 34;
/** Room around a sprite's circle for the hover and selection growth (up to 10%) and the edge stroke. */
const SPRITE_PAD = 1.12;
/** Atlas page size (px): within every browser's canvas and texture limits. */
const PAGE = 2048;
/** Blank pixels between sprites, so a scaled copy never picks up a neighbour's edge. */
const GUTTER = 2;
/** Past this many pages (old sizes pile up as layouts change) the atlas starts again. */
const MAX_PAGES = 3;

/** Where a sprite sits: its atlas page and square. */
export interface Sprite {
  source: HTMLCanvasElement;
  sx: number;
  sy: number;
  side: number;
}

interface Page {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  /** Tallest sprite on the current shelf. */
  shelf: number;
}

function readColors(): Colors {
  return {
    up: themeColor("mint", "#34d399"),
    down: themeColor("rose", "#ff5c7a"),
    flat: themeColor("muted", "#a3a8cf"),
    ink: themeColor("ink", "#eef0ff"),
    accent: themeColor("accent", "#b4a0ff"),
  };
}

function readFonts(): { sans: string; mono: string } {
  const sans = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
  const jetbrains = getComputedStyle(document.documentElement).getPropertyValue("--font-jetbrains").trim();
  return { sans, mono: `${jetbrains ? `${jetbrains}, ` : ""}ui-monospace, SFMono-Regular, Menlo, monospace` };
}

/**
 * Pictures of the bubbles' faces, made on first use and kept while the radius, the screen's pixel density
 * and the theme stay the same. Logos load in the background; `onChange` asks for a redraw when one arrives.
 */
export class BubbleSprites {
  private sprites = new Map<string, Sprite>();
  private pages: Page[] = [];
  private images = new Map<string, HTMLImageElement | "failed">();
  /** Pictures drawn without their logo, by logo URL: made again once it arrives. */
  private waiting = new Map<string, Set<string>>();
  private colors: Colors | null = null;
  private fonts: { sans: string; mono: string } | null = null;

  constructor(private onChange: () => void) {}

  /** Forget every picture (the theme changed). */
  clear(): void {
    this.sprites.clear();
    this.waiting.clear();
    this.pages = [];
    this.colors = null;
    this.fonts = null;
  }

  get(look: BubbleLook, period: BubblePeriod, radius: number, dpr: number): Sprite | null {
    const r = Math.max(1, Math.round(radius * 2) / 2);
    const key = `${look.token.id}|${r}|${dpr}|${look.change}|${period}|${look.marked ? 1 : 0}`;
    const kept = this.sprites.get(key);
    if (kept) return kept;
    const side = Math.ceil(r * SPRITE_PAD * 2 * dpr);
    const place = this.allocate(side);
    if (!place) return null;
    const missingLogo = this.draw(place.page.ctx, place.sx, place.sy, side, look, period, r);
    const sprite: Sprite = { source: place.page.canvas, sx: place.sx, sy: place.sy, side };
    this.sprites.set(key, sprite);
    if (missingLogo) {
      const keys = this.waiting.get(missingLogo) ?? new Set<string>();
      keys.add(key);
      this.waiting.set(missingLogo, keys);
    }
    return sprite;
  }

  /** A free square on an atlas page (rows of sprites, "shelves"); a new page when the last one is full. */
  private allocate(side: number): { page: Page; sx: number; sy: number } | null {
    if (side + GUTTER > PAGE) return null;
    let page = this.pages.at(-1);
    if (page && page.x + side + GUTTER > PAGE) {
      page.y += page.shelf + GUTTER;
      page.x = 0;
      page.shelf = 0;
    }
    if (!page || page.y + side + GUTTER > PAGE) {
      if (this.pages.length >= MAX_PAGES) {
        // Old sizes fill the atlas: start again (the next frames draw what they need).
        this.sprites.clear();
        this.waiting.clear();
        this.pages = [];
      }
      const canvas = document.createElement("canvas");
      canvas.width = PAGE;
      canvas.height = PAGE;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      page = { canvas, ctx, x: 0, y: 0, shelf: 0 };
      this.pages.push(page);
    }
    const sx = page.x + GUTTER;
    const sy = page.y + GUTTER;
    page.x += side + GUTTER;
    page.shelf = Math.max(page.shelf, side);
    return { page, sx, sy };
  }

  private logo(url: string | null): HTMLImageElement | null {
    if (!url) return null;
    const kept = this.images.get(url);
    if (kept === "failed") return null;
    if (kept) return kept.complete && kept.naturalWidth > 0 ? kept : null;
    const image = new Image();
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.onload = () => {
      // Pictures drawn before the logo arrived are made again.
      for (const key of this.waiting.get(url) ?? []) this.sprites.delete(key);
      this.waiting.delete(url);
      this.onChange();
    };
    image.onerror = () => {
      this.images.set(url, "failed");
      this.waiting.delete(url);
    };
    image.src = url;
    this.images.set(url, image);
    return null;
  }

  /** Draws a face into the square at (sx, sy); returns the logo URL it still waits for, if any. */
  private draw(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    side: number,
    look: BubbleLook,
    period: BubblePeriod,
    r: number,
  ): string | null {
    this.colors ??= readColors();
    this.fonts ??= readFonts();
    const colors = this.colors;
    const fonts = this.fonts;
    const half = r * SPRITE_PAD;
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, side, side);
    ctx.clip();
    ctx.clearRect(sx, sy, side, side);
    ctx.translate(sx, sy);
    ctx.scale(side / (half * 2), side / (half * 2));
    const c = half;

    const tone = look.change > 0 ? colors.up : look.change < 0 ? colors.down : colors.flat;
    const strength = moveStrength(look.change, period);
    const fill = ctx.createRadialGradient(c, c - r * 0.08, r * 0.38, c, c, r);
    fill.addColorStop(0, hexToRgba(tone, 0.04 + strength * 0.1));
    fill.addColorStop(1, hexToRgba(tone, 0.18 + strength * 0.4));
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c, c, Math.max(0.5, r - 0.75), 0, Math.PI * 2);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = hexToRgba(tone, 0.4 + strength * 0.45);
    ctx.stroke();

    if (look.marked && r > 6) {
      ctx.beginPath();
      ctx.arc(c, c, r - 3.5, 0, Math.PI * 2);
      ctx.setLineDash([3, 2.5]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = hexToRgba(colors.accent, 0.8);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const label = bubbleLabel(look.token.symbol);
    const symbolSize = Math.max(7, Math.min(20, r * 0.42, (1.95 * r) / Math.max(3, label.length)));
    const showSymbol = r >= 9;
    const showChange = r >= 17;
    const changeSize = Math.max(8, Math.min(14, r * 0.27));
    const logoSize = r >= LOGO_MIN_RADIUS ? Math.round(Math.min(40, r * 0.5)) : 0;
    const logo = logoSize ? this.logo(look.token.image) : null;

    const gap = 2;
    const parts = [logo ? logoSize : 0, showSymbol ? symbolSize : 0, showChange ? changeSize : 0].filter((part) => part > 0);
    let y = c - (parts.reduce((sum, part) => sum + part, 0) + gap * (parts.length - 1)) / 2;

    if (logo) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(c, y + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(logo, c - logoSize / 2, y, logoSize, logoSize);
      ctx.restore();
      y += logoSize + gap;
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.clip();
    if (showSymbol) {
      ctx.fillStyle = colors.ink;
      ctx.font = `600 ${symbolSize}px ${fonts.sans}`;
      ctx.fillText(label, c, y + symbolSize / 2, r * 1.76);
      y += symbolSize + gap;
    }
    if (showChange) {
      ctx.fillStyle = tone;
      ctx.font = `500 ${changeSize}px ${fonts.mono}`;
      ctx.fillText(bubblePct(look.change), c, y + changeSize / 2, r * 1.8);
    }
    ctx.restore();
    ctx.restore();
    return logoSize && !logo && look.token.image && this.images.get(look.token.image) !== "failed" ? look.token.image : null;
  }

  /** The accent colour, for rings drawn on the field itself. */
  accent(): string {
    this.colors ??= readColors();
    return this.colors.accent;
  }
}

/** How much a bubble grows: dragged 10%, selected 8%, under the mouse 6%. */
function growthOf(id: string, state: FieldState): number {
  if (id === state.draggingId) return 1.1;
  if (id === state.selectedId) return 1.08;
  if (id === state.hoveredId) return 1.06;
  return 1;
}

/**
 * Draws every bubble at its place. The selected, hovered and dragged bubbles are drawn last (on top), the
 * selected one with an accent ring, the keyboard-focused one with a focus ring.
 */
export function drawField(
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  bodies: readonly Body[],
  state: FieldState,
  sprites: BubbleSprites,
): void {
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const late: Body[] = [];
  const drawBody = (body: Body) => {
    const look = state.looks.get(body.id);
    if (!look || body.r <= 0.2) return;
    const sprite = sprites.get(look, state.period, body.target, dpr);
    if (!sprite) return;
    const grow = growthOf(body.id, state);
    const half = body.r * SPRITE_PAD * grow;
    ctx.drawImage(sprite.source, sprite.sx, sprite.sy, sprite.side, sprite.side, body.x - half, body.y - half, half * 2, half * 2);
  };
  for (const body of bodies) {
    if (body.id === state.selectedId || body.id === state.hoveredId || body.id === state.draggingId || body.id === state.focusId) {
      late.push(body);
      continue;
    }
    drawBody(body);
  }
  const order = (body: Body) => (body.id === state.draggingId ? 3 : body.id === state.hoveredId ? 2 : 1);
  late.sort((a, b) => order(a) - order(b));
  const accent = sprites.accent();
  for (const body of late) {
    drawBody(body);
    const r = body.r * growthOf(body.id, state);
    if (body.id === state.selectedId) {
      ctx.beginPath();
      ctx.arc(body.x, body.y, r - 1, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(body.x, body.y, r + 1, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = hexToRgba(accent, 0.35);
      ctx.stroke();
    }
    if (body.id === state.focusId) {
      ctx.beginPath();
      ctx.arc(body.x, body.y, r + 3, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = accent;
      ctx.stroke();
    }
  }
}

/**
 * The bubble under a point: the one whose edge is nearest inside (smaller bubbles win where two touch).
 * `slop` widens small bubbles for fingers (a 5 px bubble is hard to hit).
 */
export function bubbleAt(bodies: readonly Body[], x: number, y: number, slop = 0): string | null {
  let best: string | null = null;
  let bestScore = Infinity;
  for (const body of bodies) {
    const reach = Math.max(body.r, slop);
    const distance = Math.hypot(body.x - x, body.y - y);
    if (distance > reach) continue;
    const score = distance / reach;
    if (score < bestScore) {
      bestScore = score;
      best = body.id;
    }
  }
  return best;
}
