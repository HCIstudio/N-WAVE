import { describe, expect, it } from "vitest";
import { getMetroMode, setMetroMode, showsMap } from "./metroView";

describe("showsMap", () => {
  it("shows the map zoomed out on Auto, always on Map, never on Steps", () => {
    expect(showsMap(0.2, "auto", 0.35)).toBe(true);
    expect(showsMap(0.8, "auto", 0.35)).toBe(false);
    expect(showsMap(0.8, "map", 0.35)).toBe(true);
    expect(showsMap(0.1, "steps", 0.35)).toBe(false);
  });

  it("remembers the choice", () => {
    setMetroMode("steps");
    expect(getMetroMode()).toBe("steps");
    setMetroMode("auto");
    expect(getMetroMode()).toBe("auto");
  });
});
