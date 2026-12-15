"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { TokenMark } from "@/components/market/token-mark";
import { BubbleSprites, bubbleAt, drawField, type BubbleLook, type FieldState } from "@/components/bubbles/bubble-canvas";
import { bubblePct, moveTone, TONE_VAR } from "@/components/bubbles/bubble-look";
import { useBoxWidth, useBubbleMotion } from "@/components/bubbles/use-bubble-motion";
import { bubbleLabel, fieldHeight, layoutBubbles, moveStrength, type BubbleOptions } from "@/lib/bubbles";
import { throwVelocity, type Body } from "@/lib/bubble-physics";
import { cn } from "@/lib/utils";
import type { ListToken } from "@/lib/types";

export { bubblePct, moveTone, TONE_VAR };

/** Pointer travel (px) below which a press counts as a tap (select), not a drag. */
const DRAG_THRESHOLD = 5;
/** A finger hits a bubble within this radius (px), however small it is drawn. */
const TOUCH_SLOP = 14;

/** A pointer or touch position in the canvas's own pixels, or null before it is drawn. */
function pointIn(canvas: HTMLCanvasElement | null, event: { clientX: number; clientY: number }): { x: number; y: number } | null {
  const rect = canvas?.getBoundingClientRect();
  return rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : null;
}

interface Drag {
  id: string;
  pointerId: number;
  /** Pointer position minus bubble centre when the press began. */
  dx: number;
  dy: number;
  startX: number;
  startY: number;
  moved: boolean;
  samples: Array<{ x: number; y: number; t: number }>;
}

/**
 * The bubbles. They start where the pure layout in src/lib/bubbles.ts puts them, then
 * src/lib/bubble-physics.ts moves them (useBubbleMotion): they drift and bump into each other, and a bubble
 * can be dragged anywhere in the box and thrown.
 *
 * They are drawn on one canvas (src/components/bubbles/bubble-canvas.ts), so a thousand stay smooth; the
 * pointer is matched to a bubble by position. Keyboard and screen-reader users get one (visually hidden)
 * button per bubble in the same order, named with symbol, name, move and size; the focused one is ringed on
 * the canvas, and Enter or Space selects it. A mouse shows the same words in a tooltip.
 *
 * `drift` is false when the visitor paused the motion or asked for reduced motion; `reduced` also places
 * bubbles at once on a new layout and drops a dragged bubble where it is let go instead of throwing it.
 * `markedIds` are top coins from other chains (a dashed ring).
 */
export function BubbleField({
  tokens,
  options,
  selectedId,
  onSelect,
  describe,
  drift,
  reduced,
  markedIds,
}: {
  tokens: readonly ListToken[];
  options: Pick<BubbleOptions, "period" | "sizeBy">;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Accessible name and hover text for a bubble. */
  describe: (token: ListToken, change: number) => string;
  drift: boolean;
  reduced: boolean;
  markedIds?: ReadonlySet<string>;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const width = useBoxWidth(boxRef);
  const drag = useRef<Drag | null>(null);

  const height = width === null ? 520 : fieldHeight(width, tokens.length);
  const bubbles = useMemo(
    () => (width === null ? [] : layoutBubbles(tokens, options, width, height)),
    [tokens, options, width, height],
  );
  const items = useMemo(() => bubbles.map((bubble) => ({ id: bubble.token.id, x: bubble.x, y: bubble.y, r: bubble.r })), [bubbles]);
  const looks = useMemo(
    () =>
      new Map<string, BubbleLook>(
        bubbles.map((bubble) => [bubble.token.id, { token: bubble.token, change: bubble.change, marked: markedIds?.has(bubble.token.id) ?? false }]),
      ),
    [bubbles, markedIds],
  );
  const describeRef = useRef(describe);

  // What the canvas draws besides positions; kept in a ref so a frame never waits for React.
  const field = useRef<FieldState>({ looks, period: options.period, selectedId, hoveredId: null, draggingId: null, focusId: null });
  const sprites = useRef<BubbleSprites | null>(null);
  const redrawRef = useRef<() => void>(() => {});
  useEffect(() => {
    // A theme switch changes every colour: draw the pictures again.
    const observer = new MutationObserver(() => {
      sprites.current?.clear();
      redrawRef.current();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  const draw = useCallback((bodies: readonly Body[], w: number, h: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    sprites.current ??= new BubbleSprites(() => redrawRef.current());
    drawField(canvas, w, h, bodies, field.current, sprites.current);
  }, []);

  // Declared before the motion hook, so its first frame already sees the new looks.
  useLayoutEffect(() => {
    field.current.looks = looks;
    field.current.period = options.period;
    describeRef.current = describe;
  }, [looks, options.period, describe]);

  const { position, hold, hover, place, release, bodies, redraw } = useBubbleMotion({ boxRef, items, width, height, drift, reduced, draw });

  useLayoutEffect(() => {
    redrawRef.current = redraw;
    field.current.selectedId = selectedId;
    redraw();
  }, [redraw, selectedId]);

  const showTip = (id: string | null) => {
    const tip = tipRef.current;
    if (!tip) return;
    const look = id ? field.current.looks.get(id) : undefined;
    const at = id ? position(id) : null;
    const token = look ? tokens.find((item) => item.id === look.token.id) : undefined;
    if (!look || !at || !token || width === null) {
      tip.hidden = true;
      return;
    }
    tip.textContent = describeRef.current(token, look.change);
    tip.hidden = false;
    // Above the bubble, or below it near the top edge; kept inside the box sideways.
    const body = bodies().find((item) => item.id === id);
    const r = body?.r ?? 0;
    const tipWidth = tip.offsetWidth;
    const left = Math.min(Math.max(4, at.x - tipWidth / 2), width - tipWidth - 4);
    const top = at.y - r - tip.offsetHeight - 6 < 4 ? at.y + r + 6 : at.y - r - tip.offsetHeight - 6;
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };

  const setHovered = (id: string | null) => {
    if (field.current.hoveredId === id) return;
    field.current.hoveredId = id;
    hover(id);
    showTip(id);
    if (canvasRef.current) canvasRef.current.style.cursor = id ? "grab" : "default";
    redraw();
  };

  // A finger that lands on a bubble drags it instead of scrolling the page; anywhere else the page scrolls.
  // React's touch listeners are passive (they cannot stop the scroll), so these are attached directly.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      const at = touch ? pointIn(canvas, touch) : null;
      if (event.touches.length === 1 && at && bubbleAt(bodies(), at.x, at.y, TOUCH_SLOP)) event.preventDefault();
    };
    const onTouchMove = (event: TouchEvent) => {
      if (drag.current) event.preventDefault();
    };
    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
    };
  }, [bodies]);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || drag.current) return;
    const at = pointIn(canvasRef.current, event);
    if (!at) return;
    const id = bubbleAt(bodies(), at.x, at.y, event.pointerType === "mouse" ? 0 : TOUCH_SLOP);
    const body = id ? position(id) : null;
    if (!id || !body) return;
    drag.current = {
      id,
      pointerId: event.pointerId,
      dx: at.x - body.x,
      dy: at.y - body.y,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      samples: [{ x: body.x, y: body.y, t: event.timeStamp }],
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone (released before the handler ran): the drag ends on the next pointer event.
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    const at = pointIn(canvasRef.current, event);
    if (!current || current.pointerId !== event.pointerId) {
      if (event.pointerType === "mouse" && at && !current) setHovered(bubbleAt(bodies(), at.x, at.y));
      return;
    }
    if (!current.moved) {
      if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < DRAG_THRESHOLD) return;
      current.moved = true;
      hold(current.id);
      field.current.draggingId = current.id;
      // Nothing is hovered while dragging, so the bubble is not braked as "under the mouse" once it is thrown;
      // the next mouse move finds what is under it again.
      setHovered(null);
      event.currentTarget.style.cursor = "grabbing";
    }
    if (!at) return;
    const x = at.x - current.dx;
    const y = at.y - current.dy;
    place(current.id, x, y);
    current.samples.push({ x, y, t: event.timeStamp });
    if (current.samples.length > 8) current.samples.shift();
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    field.current.draggingId = null;
    event.currentTarget.style.cursor = field.current.hoveredId ? "grab" : "default";
    if (!current.moved) {
      // A tap (or a click that barely moved) selects, or clears the selection when it hits the selected bubble.
      if (event.type === "pointerup") onSelect(current.id === selectedId ? null : current.id);
      redraw();
      return;
    }
    // A cancelled touch (the browser took the gesture) drops the bubble where it is; a release throws it.
    const { vx, vy } = event.type === "pointerup" ? throwVelocity(current.samples) : { vx: 0, vy: 0 };
    release(current.id, vx, vy);
  };

  const setFocus = (id: string | null) => {
    field.current.focusId = id;
    redraw();
  };

  return (
    <div ref={boxRef} className="relative w-full select-none overflow-hidden" style={{ height }}>
      <canvas
        ref={canvasRef}
        className="absolute inset-0 block"
        style={{ width: width ?? "100%", height }}
        aria-hidden
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse" && !drag.current) setHovered(null);
        }}
      />
      <div
        ref={tipRef}
        hidden
        className="pointer-events-none absolute left-0 top-0 z-10 max-w-64 rounded-md border border-line bg-panel px-2 py-1 text-[11px] leading-snug text-ink shadow-lg"
      />
      {/* The same bubbles as buttons, for the keyboard and screen readers; the canvas rings the focused one. */}
      <ul className="sr-only" aria-label="Bubbles">
        {bubbles.map(({ token, change }) => {
          const selected = token.id === selectedId;
          return (
            <li key={token.id}>
              <button
                type="button"
                aria-pressed={selected}
                aria-label={describe(token, change)}
                onClick={() => onSelect(selected ? null : token.id)}
                onFocus={(event) => setFocus(event.currentTarget.matches(":focus-visible") ? token.id : null)}
                onBlur={() => setFocus(null)}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * What a bubble shows: a fill tinted by the move (stronger for bigger moves), the logo on big bubbles, the
 * symbol and the move. Shared by the Bubbles screen and the Overview's preview.
 */
export function BubbleFace({
  token,
  change,
  r,
  period,
  selected = false,
  marked = false,
  className,
}: {
  token: Pick<ListToken, "symbol" | "accent" | "image">;
  change: number;
  r: number;
  period: BubbleOptions["period"];
  selected?: boolean;
  /** A top coin from another chain: a dashed ring. */
  marked?: boolean;
  className?: string;
}) {
  const tone = moveTone(change);
  const strength = moveStrength(change, period);
  const color = TONE_VAR[tone];
  const label = bubbleLabel(token.symbol);
  const symbolSize = Math.max(7, Math.min(20, r * 0.42, (1.95 * r) / Math.max(3, label.length)));
  const showSymbol = r >= 9;
  const showChange = r >= 17;
  const logoSize = r >= 34 ? Math.round(Math.min(40, r * 0.5)) : 0;
  return (
    <span
      className={cn(
        "relative flex size-full flex-col items-center justify-center gap-[2px] overflow-hidden rounded-full",
        selected && "scale-[1.08]",
        className,
      )}
      style={{
        background: `radial-gradient(circle at 50% 42%, color-mix(in srgb, ${color} ${Math.round(4 + strength * 10)}%, transparent) 38%, color-mix(in srgb, ${color} ${Math.round(18 + strength * 40)}%, transparent) 100%)`,
        boxShadow: selected
          ? `inset 0 0 0 2px var(--color-accent), 0 0 0 2px color-mix(in srgb, var(--color-accent) 35%, transparent)`
          : `inset 0 0 0 1.5px color-mix(in srgb, ${color} ${Math.round(40 + strength * 45)}%, transparent)`,
      }}
    >
      {marked ? (
        // Top coin from another chain: a dashed accent ring inside the bubble's own edge.
        <span className="pointer-events-none absolute inset-[3px] rounded-full border border-dashed border-accent/80" aria-hidden />
      ) : null}
      {logoSize ? <TokenMark symbol={token.symbol} accent={token.accent} image={token.image} size={logoSize} /> : null}
      {showSymbol ? (
        <span className="pointer-events-none max-w-[88%] truncate font-semibold leading-none text-ink" style={{ fontSize: symbolSize }}>
          {label}
        </span>
      ) : null}
      {showChange ? (
        <span
          className={cn(
            "num pointer-events-none font-mono font-medium leading-none",
            tone === "up" ? "text-mint" : tone === "down" ? "text-rose" : "text-muted",
          )}
          style={{ fontSize: Math.max(8, Math.min(14, r * 0.27)) }}
        >
          {bubblePct(change)}
        </span>
      ) : null}
    </span>
  );
}
