"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TokenMark } from "@/components/market/token-mark";
import { bubbleLabel, layoutBubbles, moveStrength, type BubbleOptions } from "@/lib/bubbles";
import { stepWorld, syncBodies, throwVelocity, type Body, type World } from "@/lib/bubble-physics";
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

/** Pointer travel (px) below which a press counts as a tap (select), not a drag. */
const DRAG_THRESHOLD = 5;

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
 * The bubbles: one button per token. They start where the pure layout in
 * src/lib/bubbles.ts puts them, then src/lib/bubble-physics.ts moves them:
 * they drift and bump into each other, and a bubble can be dragged anywhere
 * in the box and thrown. Positions are written straight to each button's
 * transform in a frame loop (no React render per frame); the loop stops when
 * the box is off screen, and, with drift off, once everything is at rest.
 *
 * `drift` is false when the visitor paused the motion or asked for reduced
 * motion; `reduced` also places bubbles at once on a new layout and drops a
 * dragged bubble where it is let go instead of throwing it.
 */
export function BubbleField({
  tokens,
  options,
  selectedId,
  onSelect,
  describe,
  drift,
  reduced,
}: {
  tokens: readonly ListToken[];
  options: Pick<BubbleOptions, "period" | "sizeBy">;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Accessible name and hover text for a bubble. */
  describe: (token: ListToken, change: number) => string;
  drift: boolean;
  reduced: boolean;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const nodes = useRef(new Map<string, HTMLButtonElement>());
  const world = useRef<World>({ width: 0, height: 0, time: 0, bodies: [] });
  const control = useRef({ drift, reduced, heldId: null as string | null, hoveredId: null as string | null });
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef<string | null>(null);
  const wake = useRef<() => void>(() => {});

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

  const paint = useCallback(() => {
    for (const body of world.current.bodies) {
      const node = nodes.current.get(body.id);
      if (!node) continue;
      const scale = body.target > 0 ? body.r / body.target : 1;
      node.style.transform = `translate3d(${(body.x - body.target).toFixed(2)}px, ${(body.y - body.target).toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    }
  }, []);

  // The frame loop. It runs while bubbles drift or still move, and only while the box is on screen.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let frame: number | null = null;
    let last: number | null = null;
    let onScreen = true;
    const indexOf = (id: string | null) => (id === null ? null : world.current.bodies.findIndex((body) => body.id === id));
    const tick = (now: number) => {
      frame = null;
      const seconds = last === null ? 1 / 60 : (now - last) / 1000;
      last = now;
      const c = control.current;
      const held = indexOf(c.heldId);
      const hovered = indexOf(c.hoveredId);
      const active = stepWorld(world.current, seconds, {
        drift: c.drift,
        held: held === -1 ? null : held,
        hovered: hovered === -1 ? null : hovered,
      });
      paint();
      if (onScreen && (c.drift || active)) frame = requestAnimationFrame(tick);
      else last = null;
    };
    wake.current = () => {
      if (frame === null && onScreen) {
        last = null;
        frame = requestAnimationFrame(tick);
      }
    };
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      if (onScreen) wake.current();
    });
    visibility.observe(box);
    wake.current();
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      visibility.disconnect();
      wake.current = () => {};
    };
  }, [paint]);

  useEffect(() => {
    control.current.drift = drift;
    control.current.reduced = reduced;
    wake.current();
  }, [drift, reduced]);

  // A new layout (other tokens, sizes or box size): keep bubbles already on screen where they are.
  useLayoutEffect(() => {
    if (width === null) return;
    const current = world.current;
    const scaleX = current.width > 0 ? width / current.width : 1;
    const scaleY = current.height > 0 ? height / current.height : 1;
    const snap = current.bodies.length === 0 || reduced;
    current.bodies = syncBodies(
      current.bodies,
      bubbles.map((bubble) => ({ id: bubble.token.id, x: bubble.x, y: bubble.y, r: bubble.r })),
      scaleX,
      scaleY,
      snap,
    );
    current.width = width;
    current.height = height;
    paint();
    wake.current();
  }, [bubbles, width, height, reduced, paint]);

  const bodyOf = (id: string): Body | undefined => world.current.bodies.find((body) => body.id === id);

  const pointerIn = (event: React.PointerEvent) => {
    const rect = boxRef.current?.getBoundingClientRect();
    return rect ? { x: event.clientX - rect.left, y: event.clientY - rect.top } : null;
  };

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>, id: string) => {
    if (event.button !== 0 || drag.current) return;
    const body = bodyOf(id);
    const at = pointerIn(event);
    if (!body || !at) return;
    suppressClick.current = null;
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

  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    if (!current.moved) {
      if (Math.hypot(event.clientX - current.startX, event.clientY - current.startY) < DRAG_THRESHOLD) return;
      current.moved = true;
      control.current.heldId = current.id;
      event.currentTarget.dataset.dragging = "true";
    }
    const body = bodyOf(current.id);
    const at = pointerIn(event);
    if (!body || !at) return;
    body.x = at.x - current.dx;
    body.y = at.y - current.dy;
    body.vx = 0;
    body.vy = 0;
    current.samples.push({ x: body.x, y: body.y, t: event.timeStamp });
    if (current.samples.length > 8) current.samples.shift();
    wake.current();
  };

  const onPointerEnd = (event: React.PointerEvent<HTMLButtonElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
    if (!current.moved) return;
    control.current.heldId = null;
    suppressClick.current = current.id;
    const body = bodyOf(current.id);
    if (body && !control.current.reduced && event.type === "pointerup") {
      const { vx, vy } = throwVelocity(current.samples);
      body.vx = vx;
      body.vy = vy;
    }
    wake.current();
  };

  return (
    <div ref={boxRef} className="relative w-full select-none overflow-hidden" style={{ height }}>
      {bubbles.map((bubble) => {
        const { token, change, r } = bubble;
        const tone = moveTone(change);
        const strength = moveStrength(change, options.period);
        const color = TONE_VAR[tone];
        const label = bubbleLabel(token.symbol);
        const symbolSize = Math.max(7, Math.min(20, r * 0.42, (1.95 * r) / Math.max(3, label.length)));
        const showSymbol = r >= 9;
        const showChange = r >= 17;
        const logoSize = r >= 34 ? Math.round(Math.min(40, r * 0.5)) : 0;
        const selected = token.id === selectedId;
        const description = describe(token, change);
        return (
          <button
            key={token.id}
            ref={(node) => {
              if (node) nodes.current.set(token.id, node);
              return () => {
                nodes.current.delete(token.id);
              };
            }}
            type="button"
            onClick={(event) => {
              // A drag ends with a click on the same button; only a tap or a key press (detail 0) selects.
              if (event.detail !== 0 && suppressClick.current === token.id) {
                suppressClick.current = null;
                return;
              }
              onSelect(selected ? null : token.id);
            }}
            onPointerDown={(event) => onPointerDown(event, token.id)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") control.current.hoveredId = token.id;
            }}
            onPointerLeave={() => {
              if (control.current.hoveredId === token.id) control.current.hoveredId = null;
            }}
            aria-pressed={selected}
            aria-label={description}
            title={description}
            className={cn(
              "group absolute left-0 top-0 cursor-grab touch-none rounded-full outline-none will-change-transform",
              "focus-visible:ring-2 focus-visible:ring-accent data-[dragging=true]:z-20 data-[dragging=true]:cursor-grabbing",
              selected && "z-10",
            )}
            style={{ width: r * 2, height: r * 2 }}
          >
            <span
              className={cn(
                "flex size-full flex-col items-center justify-center gap-[2px] overflow-hidden rounded-full transition-transform duration-200 group-hover:scale-[1.06] group-data-[dragging=true]:scale-[1.1]",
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
          </button>
        );
      })}
    </div>
  );
}
