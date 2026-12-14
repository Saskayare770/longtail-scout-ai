import { describe, expect, it } from "vitest";
import { phaseFor, PHYSICS, stepWorld, syncBodies, throwVelocity, type Body, type World } from "@/lib/bubble-physics";
import { packBubbles, relativeRadii, scaleRadii } from "@/lib/bubbles";

function body(id: string, x: number, y: number, r: number, vx = 0, vy = 0): Body {
  return { id, x, y, vx, vy, r, target: r, phase: 0 };
}

function packedWorld(count: number, width: number, height: number): World {
  const radii = scaleRadii(relativeRadii(Array.from({ length: count }, (_, i) => ((i * 37) % 100) + 1)), width, height);
  const positions = packBubbles(radii, width, height);
  return {
    width,
    height,
    time: 0,
    bodies: positions.map((p, i) => ({ id: `t${i}`, x: p.x, y: p.y, vx: 0, vy: 0, r: radii[i], target: radii[i], phase: phaseFor(i) })),
  };
}

function run(world: World, seconds: number, options = { drift: true, held: null as number | null, hovered: null as number | null }) {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i += 1) stepWorld(world, 1 / 60, options);
}

function worstOverlap(world: World): number {
  let worst = 0;
  const { bodies } = world;
  for (let i = 0; i < bodies.length; i += 1) {
    for (let j = i + 1; j < bodies.length; j += 1) {
      worst = Math.max(worst, bodies[i].r + bodies[j].r - Math.hypot(bodies[i].x - bodies[j].x, bodies[i].y - bodies[j].y));
    }
  }
  return worst;
}

describe("stepWorld", () => {
  it("keeps drifting bubbles moving, inside the box and mostly apart", () => {
    const world = packedWorld(100, 900, 520);
    const start = world.bodies.map((b) => ({ x: b.x, y: b.y }));
    run(world, 20);
    const moved = world.bodies.filter((b, i) => Math.hypot(b.x - start[i].x, b.y - start[i].y) > 5).length;
    expect(moved).toBeGreaterThan(50);
    for (const b of world.bodies) {
      expect(b.x - b.r).toBeGreaterThanOrEqual(-0.01);
      expect(b.y - b.r).toBeGreaterThanOrEqual(-0.01);
      expect(b.x + b.r).toBeLessThanOrEqual(world.width + 0.01);
      expect(b.y + b.r).toBeLessThanOrEqual(world.height + 0.01);
      expect(Math.hypot(b.vx, b.vy)).toBeLessThan(80);
    }
    // Drift squeezes neighbours a little; nothing sinks into another.
    expect(worstOverlap(world)).toBeLessThan(world.bodies.reduce((min, b) => Math.min(min, b.r), Infinity));
  });

  it("keeps 1,000 drifting bubbles inside the box and mostly apart", () => {
    const world = packedWorld(1000, 1100, 870);
    run(world, 5);
    for (const b of world.bodies) {
      expect(b.x - b.r).toBeGreaterThanOrEqual(-0.01);
      expect(b.y - b.r).toBeGreaterThanOrEqual(-0.01);
      expect(b.x + b.r).toBeLessThanOrEqual(world.width + 0.01);
      expect(b.y + b.r).toBeLessThanOrEqual(world.height + 0.01);
    }
    expect(worstOverlap(world)).toBeLessThan(world.bodies.reduce((min, b) => Math.min(min, b.r), Infinity));
  });

  it("is deterministic", () => {
    const a = packedWorld(60, 700, 400);
    const b = packedWorld(60, 700, 400);
    run(a, 5);
    run(b, 5);
    expect(a.bodies).toEqual(b.bodies);
  });

  it("stops a thrown bubble quickly without drift and then reports rest", () => {
    const world: World = { width: 600, height: 400, time: 0, bodies: [body("a", 100, 200, 20, 800, 0)] };
    const options = { drift: false, held: null, hovered: null };
    let active = true;
    for (let i = 0; i < 120 && active; i += 1) active = stepWorld(world, 1 / 60, options);
    expect(active).toBe(false);
    expect(world.bodies[0].vx).toBe(0);
    expect(world.bodies[0].x).toBeGreaterThan(100);
    expect(world.bodies[0].x).toBeLessThanOrEqual(580);
  });

  it("bounces off the edges", () => {
    const world: World = { width: 200, height: 200, time: 0, bodies: [body("a", 185, 100, 10, 300, 0)] };
    stepWorld(world, 1 / 30, { drift: false, held: null, hovered: null });
    expect(world.bodies[0].x).toBeLessThanOrEqual(190);
    expect(world.bodies[0].vx).toBeLessThan(0);
  });

  it("lets a held bubble push others without being pushed back", () => {
    const world: World = { width: 400, height: 400, time: 0, bodies: [body("held", 200, 200, 30), body("other", 230, 200, 30)] };
    stepWorld(world, 1 / 60, { drift: false, held: 0, hovered: null });
    expect(world.bodies[0].x).toBe(200);
    expect(world.bodies[1].x).toBeGreaterThan(240);
  });

  it("parts two bubbles on the same spot along a fixed direction", () => {
    const world: World = { width: 400, height: 400, time: 0, bodies: [body("a", 200, 200, 20), body("b", 200, 200, 20)] };
    for (let i = 0; i < 20; i += 1) stepWorld(world, 1 / 60, { drift: false, held: null, hovered: null });
    expect(Math.hypot(world.bodies[0].x - world.bodies[1].x, world.bodies[0].y - world.bodies[1].y)).toBeGreaterThan(30);
  });

  it("slows the hovered bubble down", () => {
    const world: World = { width: 600, height: 600, time: 0, bodies: [body("a", 300, 300, 20, 60, 0), body("b", 100, 100, 20, 60, 0)] };
    for (let i = 0; i < 30; i += 1) stepWorld(world, 1 / 60, { drift: true, held: null, hovered: 0 });
    expect(Math.hypot(world.bodies[0].vx, world.bodies[0].vy)).toBeLessThan(Math.hypot(world.bodies[1].vx, world.bodies[1].vy) / 3);
  });

  it("caps long frames and ignores empty ones", () => {
    const world: World = { width: 600, height: 400, time: 0, bodies: [body("a", 100, 200, 20, 300, 0)] };
    stepWorld(world, 5, { drift: false, held: null, hovered: null });
    expect(world.time).toBeCloseTo(PHYSICS.maxStep);
    expect(world.bodies[0].x).toBeLessThan(115);
    expect(stepWorld(world, 0, { drift: false, held: null, hovered: null })).toBe(true);
  });

  it("eases a bubble to a new size", () => {
    const world: World = { width: 400, height: 400, time: 0, bodies: [{ ...body("a", 200, 200, 10), target: 40 }] };
    stepWorld(world, 1 / 60, { drift: false, held: null, hovered: null });
    expect(world.bodies[0].r).toBeGreaterThan(10);
    expect(world.bodies[0].r).toBeLessThan(40);
    run(world, 2, { drift: false, held: null, hovered: null });
    expect(world.bodies[0].r).toBe(40);
  });
});

describe("syncBodies", () => {
  const previous = [body("a", 100, 50, 10, 5, 5), body("gone", 10, 10, 10)];
  const next = [
    { id: "a", x: 300, y: 300, r: 25 },
    { id: "new", x: 40, y: 60, r: 15 },
  ];

  it("keeps bubbles already shown, scaled to a resized box, and grows new ones from nothing", () => {
    const bodies = syncBodies(previous, next, 2, 1, false);
    expect(bodies.map((b) => b.id)).toEqual(["a", "new"]);
    expect(bodies[0]).toMatchObject({ x: 200, y: 50, vx: 5, r: 10, target: 25 });
    expect(bodies[1]).toMatchObject({ x: 40, y: 60, r: 0, target: 15, vx: 0 });
  });

  it("puts every bubble on its laid-out spot at full size when snapping", () => {
    const bodies = syncBodies(previous, next, 1, 1, true);
    expect(bodies[0]).toMatchObject({ x: 300, y: 300, r: 25, target: 25, vx: 0 });
  });
});

describe("throwVelocity", () => {
  it("measures the last ~90 ms of pointer movement", () => {
    const samples = [
      { x: 0, y: 0, t: 0 },
      { x: 100, y: 0, t: 500 },
      { x: 110, y: 5, t: 550 },
      { x: 120, y: 10, t: 600 },
    ];
    expect(throwVelocity(samples)).toEqual({ vx: 200, vy: 100 });
  });

  it("is zero without movement and capped for flicks", () => {
    expect(throwVelocity([{ x: 1, y: 1, t: 0 }])).toEqual({ vx: 0, vy: 0 });
    expect(throwVelocity([{ x: 0, y: 0, t: 10 }, { x: 5, y: 5, t: 10 }])).toEqual({ vx: 0, vy: 0 });
    const flick = throwVelocity([{ x: 0, y: 0, t: 0 }, { x: 500, y: 0, t: 10 }]);
    expect(Math.hypot(flick.vx, flick.vy)).toBeCloseTo(PHYSICS.maxSpeed);
  });
});
