import { describe, expect, it } from "vitest";
import { shownTitles, type TitledFrame, titleBox } from "./frameTitles";

const frame = (id: string, x: number, y: number, width = 2000, height = 1000): TitledFrame => ({ id, title: id, x, y, width, height });

describe("group names zoomed far out", () => {
  it("are drawn above their frame, the larger the farther out", () => {
    const near = titleBox(frame("QC", 0, 0), 0.3);
    const far = titleBox(frame("QC", 0, 0), 0.1);
    expect(near.y + near.height).toBeGreaterThan(0);
    expect(near.y).toBeLessThan(0);
    expect(far.width).toBeCloseTo(near.width * 3);
  });

  it("show all names that fit", () => {
    expect(shownTitles([frame("QC", 0, 0), frame("ALIGN", 0, 5000)], 0.2)).toEqual(new Set(["QC", "ALIGN"]));
  });

  it("leave out a name that would run over a larger group's, until zoomed in closer", () => {
    const frames = [frame("SMALL", 100, 20, 500, 200), frame("LARGE", 0, 0)];
    expect(shownTitles(frames, 0.1)).toEqual(new Set(["LARGE"]));
    expect(shownTitles(frames, 30)).toEqual(new Set(["LARGE", "SMALL"]));
  });
});
