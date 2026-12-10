import { describe, expect, it } from "vitest";
import { farTitleZoom, shownTitles, type TitledFrame, titleBox, titlePlacementZoom } from "./frameTitles";

const frame = (id: string, x: number, y: number, width = 2000, height = 1000): TitledFrame => ({ id, title: id, x, y, width, height });

describe("group names zoomed far out", () => {
  it("are drawn above their frame, the larger the farther out", () => {
    const near = titleBox(frame("QC", 0, 0), 0.3);
    const far = titleBox(frame("QC", 0, 0), 0.1);
    expect(near.y + near.height).toBeGreaterThan(0);
    expect(near.y).toBeLessThan(0);
    expect(far.width).toBeCloseTo(near.width * 3);
  });

  it("take the room the canvas draws them in: name, count of steps and a badge of problems", () => {
    // Measured on the canvas at its own scale: "Prepare Genome", 27 steps and a badge, 370 px.
    const box = titleBox({ title: "Prepare Genome", x: 0, y: 0, steps: 27 }, 1);
    expect(box.width).toBeGreaterThan(360);
    expect(box.width).toBeLessThan(420);
    expect(titleBox({ title: "Prepare Genome", x: 0, y: 0, steps: 127 }, 1).width).toBeGreaterThan(box.width);
  });

  it("show all names that fit", () => {
    expect([...shownTitles([frame("QC", 0, 0), frame("ALIGN", 0, 5000)], 0.2).keys()]).toEqual(["QC", "ALIGN"]);
  });

  it("leave out a name that would run over a larger group's, until zoomed in closer", () => {
    const frames = [frame("SMALL", 100, 20, 500, 200), frame("LARGE", 0, 0)];
    expect([...shownTitles(frames, 0.1).keys()]).toEqual(["LARGE"]);
    expect([...shownTitles(frames, 30).keys()]).toEqual(["LARGE", "SMALL"]);
  });

  it("move along their frame's top where they would cover a step, or wait until zoomed in closer", () => {
    const qc = frame("QC", 0, 0, 20000, 1000);
    const atStart = titleBox(qc, 0.1);
    // A step under the name where it would be: moved along.
    const moved = shownTitles([qc], 0.1, [[atStart.x + 10, atStart.y + atStart.height / 2]]).get("QC") ?? 0;
    expect(moved).toBeGreaterThan(0);
    const box = titleBox(qc, 0.1, moved);
    expect(atStart.x + 10).toBeLessThan(box.x);
    // A frame no wider than its name: nowhere to go.
    const narrow = frame("QC", 0, 0, atStart.width, 1000);
    expect(shownTitles([narrow], 0.1, [[atStart.x + 10, atStart.y + atStart.height / 2]]).has("QC")).toBe(false);
  });
});

describe("far titles on a metro map", () => {
  it("are drawn at the map's scale until the map stops growing, then at the canvas's", () => {
    expect(farTitleZoom(0.05, 0.1)).toBe(0.1);
    expect(farTitleZoom(0.15, 0.1)).toBe(0.1);
    expect(farTitleZoom(0.32, 0.1)).toBeCloseTo(0.2);
  });

  it("are shown and placed as at the zoom the map is laid out for, however it is zoomed", () => {
    for (const zoom of [0.05, 0.1, 0.2, 0.3]) expect(titlePlacementZoom(zoom, 0.1)).toBe(0.1);
    // No map: at the canvas's own zoom.
    expect(titlePlacementZoom(0.2, 0)).toBe(farTitleZoom(0.2, 0));
  });
});
