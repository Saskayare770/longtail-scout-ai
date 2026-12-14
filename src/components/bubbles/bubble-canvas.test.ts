import { describe, expect, it } from "vitest";
import { bubbleAt } from "@/components/bubbles/bubble-canvas";
import type { Body } from "@/lib/bubble-physics";

const body = (id: string, x: number, y: number, r: number): Body => ({ id, x, y, r, target: r, vx: 0, vy: 0, phase: 0 });

describe("bubbleAt", () => {
  const bodies = [body("big", 100, 100, 50), body("small", 160, 100, 10), body("dot", 300, 300, 4)];

  it("finds the bubble under a point, or none in a gap", () => {
    expect(bubbleAt(bodies, 90, 110)).toBe("big");
    expect(bubbleAt(bodies, 165, 100)).toBe("small");
    expect(bubbleAt(bodies, 250, 250)).toBeNull();
  });

  it("prefers the bubble whose centre is relatively closer where two touch", () => {
    // Inside both reaches: 49 px from the big centre (0.98) and 9 px from the small one (0.9).
    expect(bubbleAt([body("big", 100, 100, 50), body("small", 158, 100, 10)], 149, 100)).toBe("small");
  });

  it("widens small bubbles for a finger", () => {
    expect(bubbleAt(bodies, 310, 300)).toBeNull();
    expect(bubbleAt(bodies, 310, 300, 14)).toBe("dot");
  });
});
