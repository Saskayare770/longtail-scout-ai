import { forEachNearbyPair } from "@/lib/spatial-grid";

/**
 * Motion for the Bubbles screen: bubbles drift, bump into each other and the
 * edges, and can be dragged and thrown. Pure (no DOM, no randomness, no clock
 * of its own): the caller passes the elapsed time, so equal inputs give equal
 * positions and the rules can be tested.
 */

export interface Body {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Radius now; eases towards `target` when the bubble's size changes. */
  r: number;
  target: number;
  /** Fixed per bubble: where its slowly turning drift direction starts. */
  phase: number;
}

export interface World {
  width: number;
  height: number;
  /** Seconds simulated so far (drives the drift directions). */
  time: number;
  bodies: Body[];
}

export interface StepOptions {
  /** Drift on its own. Off for reduced motion and when paused: bubbles then only move when pushed or thrown, and stop quickly. */
  drift: boolean;
  /** The bubble being dragged: it goes where the pointer puts it and pushes the others. */
  held: number | null;
  /** The bubble under the mouse: it slows down so it is easy to click. */
  hovered: number | null;
}

export const PHYSICS = {
  /** Drift push, px/s²; the direction keeps turning, so bubbles wander at roughly 10 px/s. */
  drift: 16,
  /** Speed lost per second (exponential) while drifting. */
  drag: 0.55,
  /** Speed lost per second without drift (paused, reduced motion): a throw stops within a second. */
  stopDrag: 6,
  /** Speed lost per second by the bubble under the mouse. */
  hoverDrag: 9,
  /** Fastest a thrown bubble may go, px/s. */
  maxSpeed: 1400,
  /** Bounce between bubbles and off the edges (1 = no loss). */
  bounce: 0.55,
  wallBounce: 0.7,
  /** How fast a changed size is reached (per second). */
  grow: 7,
  /** Longest step simulated at once: a frame after a pause never jumps bubbles through each other. */
  maxStep: 1 / 30,
} as const;

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/** A fixed start direction for the n-th bubble (no randomness). */
export function phaseFor(index: number): number {
  return (index * GOLDEN_ANGLE) % (Math.PI * 2);
}

/**
 * Bodies for a new layout. Bubbles already on screen keep their place and
 * speed and ease to their new size; new ones start at their laid-out spot
 * from zero size. With `snap` (reduced motion, first paint) every bubble
 * takes its laid-out place and size at once.
 */
export function syncBodies(
  previous: readonly Body[],
  next: ReadonlyArray<{ id: string; x: number; y: number; r: number }>,
  scaleX: number,
  scaleY: number,
  snap: boolean,
): Body[] {
  const old = new Map(previous.map((body) => [body.id, body]));
  return next.map((item, index) => {
    const kept = snap ? undefined : old.get(item.id);
    if (kept) {
      return { ...kept, x: kept.x * scaleX, y: kept.y * scaleY, target: item.r };
    }
    return { id: item.id, x: item.x, y: item.y, vx: 0, vy: 0, r: snap ? item.r : 0, target: item.r, phase: phaseFor(index) };
  });
}

function clampSpeed(body: Body): void {
  const speed = Math.hypot(body.vx, body.vy);
  if (speed > PHYSICS.maxSpeed) {
    body.vx = (body.vx / speed) * PHYSICS.maxSpeed;
    body.vy = (body.vy / speed) * PHYSICS.maxSpeed;
  }
}

function keepInside(world: World, body: Body, held: boolean): void {
  const r = body.r;
  const bounce = held ? 0 : PHYSICS.wallBounce;
  if (body.x - r < 0) {
    body.x = r;
    if (body.vx < 0) body.vx = -body.vx * bounce;
  } else if (body.x + r > world.width) {
    body.x = world.width - r;
    if (body.vx > 0) body.vx = -body.vx * bounce;
  }
  if (body.y - r < 0) {
    body.y = r;
    if (body.vy < 0) body.vy = -body.vy * bounce;
  } else if (body.y + r > world.height) {
    body.y = world.height - r;
    if (body.vy > 0) body.vy = -body.vy * bounce;
  }
  // A bubble wider than the box sits in the middle of it.
  if (2 * r > world.width) body.x = world.width / 2;
  if (2 * r > world.height) body.y = world.height / 2;
}

/**
 * Advances the world by `seconds` (capped at PHYSICS.maxStep). Returns true
 * while anything still moves or grows, so a caller can stop its frame loop
 * when drift is off and everything has come to rest.
 */
export function stepWorld(world: World, seconds: number, options: StepOptions): boolean {
  const dt = Math.max(0, Math.min(seconds, PHYSICS.maxStep));
  if (dt === 0) return true;
  world.time += dt;
  const { bodies } = world;
  const n = bodies.length;
  let active = options.held !== null;

  for (let i = 0; i < n; i += 1) {
    const body = bodies[i];
    if (Math.abs(body.target - body.r) > 0.05) {
      body.r += (body.target - body.r) * Math.min(1, dt * PHYSICS.grow);
      active = true;
    } else {
      body.r = body.target;
    }
    if (i === options.held) continue;
    if (options.drift) {
      // A direction that turns slowly, at a different rate for each bubble.
      const angle = body.phase + world.time * (0.18 + (i % 7) * 0.035);
      body.vx += Math.cos(angle) * PHYSICS.drift * dt;
      body.vy += Math.sin(angle * 1.31 + body.phase) * PHYSICS.drift * dt;
    }
    const drag = i === options.hovered ? PHYSICS.hoverDrag : options.drift ? PHYSICS.drag : PHYSICS.stopDrag;
    const keep = Math.exp(-drag * dt);
    body.vx *= keep;
    body.vy *= keep;
    if (!options.drift && Math.hypot(body.vx, body.vy) < 0.5) {
      body.vx = 0;
      body.vy = 0;
    }
    clampSpeed(body);
    body.x += body.vx * dt;
    body.y += body.vy * dt;
    if (body.vx !== 0 || body.vy !== 0) active = true;
  }

  // Two passes: push overlapping bubbles apart (the lighter one moves more; a held bubble does not move)
  // and trade speed along the line between them. Only neighbours in a grid are compared (1,000 bubbles stay cheap).
  let largest = 0;
  for (let i = 0; i < n; i += 1) largest = Math.max(largest, bodies[i].r);
  const readX = (index: number) => bodies[index].x;
  const readY = (index: number) => bodies[index].y;
  for (let pass = 0; pass < 2; pass += 1) {
    forEachNearbyPair(n, readX, readY, 2 * largest, (i, j) => {
      const a = bodies[i];
      const b = bodies[j];
      const need = a.r + b.r;
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      if (Math.abs(dx) >= need || Math.abs(dy) >= need) return;
      let distance = Math.hypot(dx, dy);
      if (distance >= need) return;
      if (distance < 1e-6) {
        const angle = phaseFor(i * 31 + j);
        dx = Math.cos(angle);
        dy = Math.sin(angle);
        distance = 1;
      }
      const nx = dx / distance;
      const ny = dy / distance;
      const heldA = i === options.held;
      const heldB = j === options.held;
      const massA = heldA ? Infinity : a.r * a.r + 1;
      const massB = heldB ? Infinity : b.r * b.r + 1;
      const shareA = heldA ? 0 : heldB ? 1 : massB / (massA + massB);
      const shareB = 1 - shareA;
      const overlap = (need - distance) * 0.8;
      a.x -= nx * overlap * shareA;
      a.y -= ny * overlap * shareA;
      b.x += nx * overlap * shareB;
      b.y += ny * overlap * shareB;
      const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (closing > 0) {
        const impulse = (1 + PHYSICS.bounce) * closing;
        a.vx -= nx * impulse * shareA;
        a.vy -= ny * impulse * shareA;
        b.vx += nx * impulse * shareB;
        b.vy += ny * impulse * shareB;
      }
      active = true;
    });
    for (let i = 0; i < n; i += 1) keepInside(world, bodies[i], i === options.held);
  }
  return active;
}

/** Velocity of a released drag from the last pointer samples (px/s), capped like any throw. */
export function throwVelocity(samples: ReadonlyArray<{ x: number; y: number; t: number }>, windowMs = 90): { vx: number; vy: number } {
  if (samples.length < 2) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  let first = samples[samples.length - 2];
  for (let i = samples.length - 2; i >= 0; i -= 1) {
    if (last.t - samples[i].t > windowMs) break;
    first = samples[i];
  }
  const ms = last.t - first.t;
  if (ms <= 0) return { vx: 0, vy: 0 };
  let vx = ((last.x - first.x) / ms) * 1000;
  let vy = ((last.y - first.y) / ms) * 1000;
  const speed = Math.hypot(vx, vy);
  if (speed > PHYSICS.maxSpeed) {
    vx = (vx / speed) * PHYSICS.maxSpeed;
    vy = (vy / speed) * PHYSICS.maxSpeed;
  }
  return { vx, vy };
}
