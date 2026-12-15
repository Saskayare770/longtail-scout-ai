"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { stepWorld, syncBodies, type Body, type World } from "@/lib/bubble-physics";

/** The box's width, measured after render (null until then) and rounded to 8 px, so a scrollbar or a sub-pixel change does not lay everything out again. */
export function useBoxWidth(boxRef: RefObject<HTMLElement | null>, min = 240): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setWidth(Math.max(min, Math.round(box.clientWidth / 8) * 8));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, [boxRef, min]);
  return width;
}

export interface MotionControl {
  drift: boolean;
  reduced: boolean;
  /** The bubble being dragged, by id. */
  heldId: string | null;
  /** The bubble under the mouse, by id (it slows down so it is easy to click). */
  hoveredId: string | null;
}

/**
 * Moves the bubbles of a box with src/lib/bubble-physics.ts. Each frame (no React render per frame) either
 * writes positions straight to the elements registered with `register` (a few dozen HTML bubbles, sized to
 * their laid-out radius; the transform scales them while a size eases in) or hands the bodies to `draw`
 * (the canvas of the Bubbles screen, which may hold a thousand). The loop runs only while the box is on
 * screen and, with drift off, only until everything rests.
 *
 * A new layout keeps bubbles already on screen where they are (scaled to a resized box) and eases them to
 * their new size; new ones grow from their laid-out spot. With `reduced` (reduced motion) or on the first
 * layout everything takes its laid-out place at once.
 */
export function useBubbleMotion({
  boxRef,
  items,
  width,
  height,
  drift,
  reduced,
  draw,
}: {
  boxRef: RefObject<HTMLElement | null>;
  items: ReadonlyArray<{ id: string; x: number; y: number; r: number }>;
  width: number | null;
  height: number;
  drift: boolean;
  reduced: boolean;
  /** Draws a frame (canvas); called after every step and on `redraw`. Keep it stable (useCallback). */
  draw?: (bodies: readonly Body[], width: number, height: number) => void;
}) {
  const nodes = useRef(new Map<string, HTMLElement>());
  const world = useRef<World>({ width: 0, height: 0, time: 0, bodies: [] });
  const control = useRef<MotionControl>({ drift, reduced, heldId: null, hoveredId: null });
  const wake = useRef<() => void>(() => {});
  const drawRef = useRef(draw);
  useLayoutEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  const paint = useCallback(() => {
    const current = world.current;
    if (drawRef.current) {
      if (current.width > 0) drawRef.current(current.bodies, current.width, current.height);
      return;
    }
    for (const body of current.bodies) {
      const node = nodes.current.get(body.id);
      if (!node) continue;
      const scale = body.target > 0 ? body.r / body.target : 1;
      node.style.transform = `translate3d(${(body.x - body.target).toFixed(2)}px, ${(body.y - body.target).toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    }
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let frame: number | null = null;
    let last: number | null = null;
    let onScreen = true;
    const indexOf = (id: string | null) => (id === null ? -1 : world.current.bodies.findIndex((body) => body.id === id));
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
  }, [boxRef, paint]);

  useEffect(() => {
    control.current.drift = drift;
    control.current.reduced = reduced;
    wake.current();
  }, [drift, reduced]);

  useLayoutEffect(() => {
    if (width === null) return;
    const current = world.current;
    const scaleX = current.width > 0 ? width / current.width : 1;
    const scaleY = current.height > 0 ? height / current.height : 1;
    const snap = current.bodies.length === 0 || reduced;
    current.bodies = syncBodies(current.bodies, items, scaleX, scaleY, snap);
    current.width = width;
    current.height = height;
    paint();
    wake.current();
  }, [items, width, height, reduced, paint]);

  /** Ref callback for a bubble's element. */
  const register = useCallback(
    (id: string) => (node: HTMLElement | null) => {
      if (node) nodes.current.set(id, node);
      return () => {
        nodes.current.delete(id);
      };
    },
    [],
  );

  /** Where a bubble is now (box pixels), or null when it is not drawn. */
  const position = useCallback((id: string) => {
    const body = world.current.bodies.find((item) => item.id === id);
    return body ? { x: body.x, y: body.y } : null;
  }, []);

  /** Starts or ends holding a bubble (it then pushes the others and is not pushed back). */
  const hold = useCallback((id: string | null) => {
    control.current.heldId = id;
    wake.current();
  }, []);

  /** The bubble under the mouse (slowed down so it is easy to click), or null. */
  const hover = useCallback((id: string | null) => {
    control.current.hoveredId = id;
  }, []);

  /** Puts a held bubble at a point. */
  const place = useCallback((id: string, x: number, y: number) => {
    const body = world.current.bodies.find((item) => item.id === id);
    if (!body) return;
    body.x = x;
    body.y = y;
    body.vx = 0;
    body.vy = 0;
    wake.current();
  }, []);

  /**
   * Lets a held bubble go at a speed (px/s); with reduced motion it stays where it is. A bubble that was under
   * the mouse before the drag stops counting as hovered: otherwise the hover brake stopped a throw within a few
   * frames whenever the mouse stayed still after the flick.
   */
  const release = useCallback((id: string, vx: number, vy: number) => {
    control.current.heldId = null;
    if (control.current.hoveredId === id) control.current.hoveredId = null;
    const body = world.current.bodies.find((item) => item.id === id);
    if (body && !control.current.reduced) {
      body.vx = vx;
      body.vy = vy;
    }
    wake.current();
  }, []);

  /** The bodies as they are now (read-only; for hit tests). */
  const bodies = useCallback((): readonly Body[] => world.current.bodies, []);

  return { register, position, hold, hover, place, release, bodies, redraw: paint };
}
