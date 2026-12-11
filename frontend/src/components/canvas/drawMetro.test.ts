import { describe, expect, it } from "vitest";
import { cutRoute, shadeOf } from "./drawMetro";

describe("cutRoute", () => {
  it("cuts a route short at both ends, along its runs", () => {
    expect(cutRoute([[0, 0], [100, 0], [100, 100]], 10, 20)).toEqual([[10, 0], [100, 0], [100, 80]]);
  });

  it("leaves nothing of a route shorter than its cuts", () => {
    expect(cutRoute([[0, 0], [20, 0]], 10, 10)).toEqual([]);
  });
});

describe("shadeOf", () => {
  it("gives lines of one color a few shades of it, the same for the same line", () => {
    const shades = new Set(Array.from({ length: 40 }, (_, index) => shadeOf("#3b82f6", `line-${index}`)));
    expect(shades.size).toBeGreaterThan(2);
    expect(shades.size).toBeLessThanOrEqual(5);
    expect(shadeOf("#3b82f6", "x")).toBe(shadeOf("#3b82f6", "x"));
  });

  it("leaves a color it can't read as it is", () => {
    expect(shadeOf("rgb(1, 2, 3)", "x")).toBe("rgb(1, 2, 3)");
  });
});
