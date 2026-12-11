import { describe, expect, it } from "vitest";
import { type CanvasLoad, frameStats, hintsOf, limitsOf } from "./CanvasPerformance";

const load = (extra: Partial<CanvasLoad> = {}): CanvasLoad => ({
  nodes: 40,
  hidden: 0,
  edges: 50,
  large: false,
  largeFrom: 150,
  map: false,
  minimap: true,
  ...extra,
});

describe("frameStats", () => {
  it("gives the frame rate, the slowest frame and how many were slow", () => {
    // 60 frames at 60 fps, then one frame of 200 ms.
    const times = Array.from({ length: 61 }, (_, index) => index * (1000 / 60));
    times.push((times.at(-1) as number) + 200);
    const stats = frameStats(times);
    expect(stats?.fps).toBeCloseTo((61 * 1000) / (1000 + 200), 1);
    expect(stats?.worst).toBeCloseTo(200);
    expect(stats?.slow).toBe(1);
  });

  it("says nothing before two frames", () => {
    expect(frameStats([5])).toBeNull();
  });
});

describe("limitsOf", () => {
  it("says nothing is simplified in a small workflow", () => {
    expect(limitsOf(load(), null, false)).toEqual([]);
  });

  it("names what a large workflow on the metro map leaves out, with the map's size", () => {
    const limits = limitsOf(load({ nodes: 800, hidden: 480, large: true, map: true }), { stations: 260, lines: 513, layoutMs: 150, drawMs: 2 }, true);
    expect(limits).toEqual([
      expect.stringMatching(/^A large workflow \(800 nodes, from 150 on\): only what is in view/),
      "480 nodes hidden (channel code or folded groups): not drawn.",
      expect.stringMatching(/260 stations and 513 lines/),
      expect.stringMatching(/^More than 400 lines: data flows only along/),
      expect.stringMatching(/^Reduced motion/),
    ]);
  });
});

describe("hintsOf", () => {
  it("suggests the map, fewer steps and no minimap where they would help", () => {
    const hints = hintsOf(load({ nodes: 300 }));
    expect(hints[0]).toMatch(/choose Map/);
    expect(hints.some((hint) => /Hide channel code/.test(hint))).toBe(true);
    expect(hints.some((hint) => /minimap off/.test(hint))).toBe(true);
    // Already on the map, with no minimap: neither is suggested.
    const fewer = hintsOf(load({ map: true, minimap: false }));
    expect(fewer.some((hint) => /choose Map|minimap/.test(hint))).toBe(false);
  });
});
