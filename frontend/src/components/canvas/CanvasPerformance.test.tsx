import { describe, expect, it } from "vitest";
import { type CanvasLoad, frameStats, hintOf, limitsOf } from "./CanvasPerformance";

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

  it("names what a large workflow on the metro map leaves out", () => {
    const limits = limitsOf(load({ nodes: 800, hidden: 480, large: true, map: true }), { stations: 260, lines: 513, layoutMs: 150, drawMs: 2 }, true);
    expect(limits.map((limit) => limit.label)).toEqual(["large", "480 hidden", "map", "flow on hover", "no motion"]);
    expect(limits[0].detail).toMatch(/^More than 150 nodes: only what is in view/);
  });
});

describe("hintOf", () => {
  it("suggests the map first, then fewer steps, then no minimap", () => {
    expect(hintOf(load({ nodes: 300 }))).toMatch(/choose Map/);
    expect(hintOf(load({ nodes: 300, map: true }))).toMatch(/Hide channel code/);
    expect(hintOf(load({ map: true }))).toMatch(/minimap off/);
    expect(hintOf(load({ map: true, minimap: false }))).toBe("Close other tabs");
  });
});
