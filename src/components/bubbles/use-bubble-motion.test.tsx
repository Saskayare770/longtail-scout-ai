// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useBubbleMotion } from "@/components/bubbles/use-bubble-motion";

// Frames run only when the test advances the clock.
let frames: FrameRequestCallback[] = [];
let now = 0;
function advance(seconds: number) {
  for (let i = 0; i < Math.round(seconds * 30); i += 1) {
    now += 1000 / 30;
    const due = frames;
    frames = [];
    for (const callback of due) callback(now);
  }
}

beforeEach(() => {
  frames = [];
  now = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ITEMS = [
  { id: "a", x: 100, y: 150, r: 20 },
  { id: "b", x: 350, y: 150, r: 20 },
];

function setup() {
  const boxRef = { current: document.createElement("div") };
  const draw = vi.fn();
  const { result } = renderHook(() => useBubbleMotion({ boxRef, items: ITEMS, width: 400, height: 300, drift: true, reduced: false, draw }));
  const speed = (id: string) => {
    const body = result.current.bodies().find((item) => item.id === id);
    return body ? Math.hypot(body.vx, body.vy) : NaN;
  };
  return { motion: () => result.current, speed };
}

describe("useBubbleMotion throws", () => {
  it("does not brake a thrown bubble that was under the mouse before the drag", () => {
    const { motion, speed } = setup();
    act(() => {
      motion().hover("a"); // the mouse was on the bubble when the press started
      motion().hold("a");
      motion().place("a", 100, 150);
      motion().release("a", 300, 0); // and stays still after the flick
    });
    advance(0.3);
    // Only the drifting drag (0.55/s) applies: about 250 px/s left. The hover brake (9/s) would leave about 20.
    expect(speed("a")).toBeGreaterThan(200);
  });

  it("still slows a moving bubble once the mouse moves onto it, so it is easy to click", () => {
    const { motion, speed } = setup();
    act(() => {
      motion().hold("a");
      motion().release("a", 300, 0);
      motion().hover("a");
    });
    advance(0.3);
    expect(speed("a")).toBeLessThan(60);
  });

  it("keeps the hover on another bubble when one is thrown", () => {
    const { motion, speed } = setup();
    act(() => {
      motion().hold("b");
      motion().release("b", 0, 300);
      motion().hover("b");
      motion().hold("a");
      motion().release("a", 0, -300);
    });
    advance(0.3);
    expect(speed("b")).toBeLessThan(60);
    expect(speed("a")).toBeGreaterThan(200);
  });
});
