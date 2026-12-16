import { describe, expect, it } from "vitest";
import { coveringInsets, overlayInsets, widerInsets } from "./overlayInsets";

// A 1440×900 canvas with the overlays where the workflow page draws them.
const pane = { left: 0, top: 0, right: 1440, bottom: 900 };

describe("overlayInsets", () => {
  it("docks each overlay to the side where it costs the least room", () => {
    const minimap = { left: 16, top: 690, right: 216, bottom: 840 };
    const controls = { left: 16, top: 850, right: 300, bottom: 884 };
    const bottomBar = { left: 408, top: 846, right: 1122, bottom: 884 };
    const runPanel = { left: 720, top: 292, right: 1424, bottom: 836 };
    const courseCard = { left: 16, top: 64, right: 336, bottom: 330 };
    const topBar = { left: 12, top: 12, right: 472, bottom: 46 };
    expect(overlayInsets(pane, [minimap, controls, bottomBar, runPanel, courseCard, topBar])).toEqual({
      top: 46,
      right: 720,
      bottom: 54,
      left: 336,
    });
  });

  it("leaves out what isn't on the canvas, and what covers most of it", () => {
    const outside = { left: 1500, top: 0, right: 1600, bottom: 100 };
    const hidden = { left: 10, top: 10, right: 10, bottom: 10 };
    const maximized = { left: 16, top: 16, right: 1424, bottom: 836 };
    expect(overlayInsets(pane, [outside, hidden, maximized])).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  it("measures from the canvas's own corner", () => {
    const shifted = { left: 100, top: 50, right: 1100, bottom: 750 };
    expect(overlayInsets(shifted, [{ left: 900, top: 100, right: 1100, bottom: 700 }])).toEqual({
      top: 0,
      right: 200,
      bottom: 0,
      left: 0,
    });
  });

  it("makes room only for the overlays that cover a step", () => {
    const minimap = { left: 16, top: 690, right: 216, bottom: 840 };
    const runPanel = { left: 720, top: 292, right: 1424, bottom: 836 };
    const stepUnderPanel = { left: 900, top: 400, right: 1100, bottom: 480 };
    const stepInTheOpen = { left: 300, top: 100, right: 500, bottom: 180 };
    expect(coveringInsets(pane, [minimap, runPanel], [stepUnderPanel, stepInTheOpen])).toEqual({
      top: 0,
      right: 720,
      bottom: 0,
      left: 0,
    });
    expect(coveringInsets(pane, [minimap, runPanel], [stepInTheOpen])).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(widerInsets({ top: 1, right: 5, bottom: 0, left: 2 }, { top: 3, right: 0, bottom: 4, left: 2 })).toEqual({
      top: 3,
      right: 5,
      bottom: 4,
      left: 2,
    });
  });
});
