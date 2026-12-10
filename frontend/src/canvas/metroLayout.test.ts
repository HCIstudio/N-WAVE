import { describe, expect, it } from "vitest";
import { FIT_ENDS, FIT_LEFT, FIT_RIGHT, GROW, layoutMetro, referenceZoom, sizeAt, stationRoom } from "./metroLayout";
import { metroScene, type SceneNode } from "./metroMap";

const step = (id: string, x: number, y: number): SceneNode => ({ id, type: "process", x, y, width: 200, height: 80, data: { label: id } });
const scene = metroScene(
  [step("a", 0, 0), step("b", 0, 400), step("c", 1200, 200)],
  [
    { id: "a-c", source: "a", target: "c" },
    { id: "b-c", source: "b", target: "c" },
  ],
);
const measure = (text: string) => text.length * 7;

describe("metro layout", () => {
  it("is laid out for the zoom the whole workflow fits at, never closer than asked", () => {
    const fit = referenceZoom(scene, 1400, 600, 1);
    expect(fit).toBeGreaterThan(0);
    expect(fit).toBeLessThan(1);
    expect(referenceZoom(scene, 100000, 100000, 0.3)).toBe(0.3);
  });

  it("grows with a zoom only up to GROW times its size, and shrinks with it", () => {
    expect(sizeAt({ reference: 0.2 }, 0.2)).toBe(1);
    expect(sizeAt({ reference: 0.2 }, 0.1)).toBe(0.5);
    expect(sizeAt({ reference: 0.2 }, 2)).toBe(GROW);
  });

  it("keeps its lines and names on the canvas: they end at their stations, however it is zoomed", () => {
    const layout = layoutMetro(scene, 0.25, measure);
    const station = scene.stations.get("c");
    for (const id of ["a-c", "b-c"]) {
      const [x, y] = layout.routes.get(id)?.at(-1) ?? [0, 0];
      expect(Math.abs(x - (station?.x ?? 0))).toBeLessThanOrEqual((station?.width ?? 0) / 2 + 1);
      expect(Math.abs(y - (station?.y ?? 0))).toBeLessThan(80);
    }
    expect([...layout.labels.values()].map((label) => label.text).sort()).toEqual(["a", "b", "c"]);
  });

  it("knows how close each station is to the next: across, or up or down past their lanes", () => {
    const close = metroScene([step("a", 0, 0), step("b", 250, 0), step("c", 0, 1000)], []);
    // c is 1000 below a, but a's lanes reach 30 down and c's 20 up.
    const room = stationRoom(close, new Map([["a", [-10, 30]], ["c", [-20, 0]]]));
    expect(room.get("a")).toBe(250);
    expect(room.get("b")).toBe(250);
    expect(room.get("c")).toBe(1000 - 30 - 20);
    // Laid out, each station's room is there for the painter.
    expect(layoutMetro(close, 0.05, measure).room.get("a")).toBe(250);
  });

  it("is laid out for a view with room for the names at its edges, as the canvas fits it", () => {
    // The stations span 1400 × 480 (each 200 × 80 around its middle).
    expect(referenceZoom(scene, 1000, 10000, 1) * 1400).toBeCloseTo(1000 * (1 - FIT_LEFT - FIT_RIGHT));
    expect(referenceZoom(scene, 100000, 400, 1) * 480).toBeCloseTo(400 * (1 - 2 * FIT_ENDS));
  });
});
