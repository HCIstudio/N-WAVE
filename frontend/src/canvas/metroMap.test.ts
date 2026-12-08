import { describe, expect, it } from "vitest";
import { groupColor } from "../groups/groupColors";
import { metroRoute, metroScene, NO_GROUP_COLOR, placeLabels, type SceneEdge, type SceneNode, shortName } from "./metroMap";

/** Each run of a route: level, upright or at 45°. */
const angles = (route: Array<[number, number]>) =>
  route.slice(1).map(([x, y], index) => {
    const [px, py] = route[index];
    const dx = Math.abs(x - px);
    const dy = Math.abs(y - py);
    if (dx === 0 && dy === 0) return "none";
    if (dy === 0) return "level";
    if (dx === 0) return "upright";
    return dx === dy ? "45" : "other";
  });

describe("metroRoute", () => {
  it("runs level, at 45° and level again, from one end to the other", () => {
    const route = metroRoute([0, 0], [300, 100]);
    expect(route[0]).toEqual([0, 0]);
    expect(route.at(-1)).toEqual([300, 100]);
    expect(angles(route)).toEqual(["level", "45", "level"]);
  });

  it("runs upright when the ends are more above each other than beside", () => {
    expect(angles(metroRoute([0, 0], [50, 400]))).toEqual(["upright", "45", "upright"]);
  });

  it("bends early (lines into a step share its trunk) or late (lines out of a step share its trunk)", () => {
    // Early: the 45° run first, then level into the end.
    expect(metroRoute([0, 0], [300, 100], "early")).toEqual([[0, 0], [100, 100], [300, 100]]);
    // Late: level out of the start, then the 45° run.
    expect(metroRoute([0, 0], [300, 100], "late")).toEqual([[0, 0], [200, 0], [300, 100]]);
  });
});

describe("metroScene", () => {
  const step = (id: string, extra: Partial<SceneNode> = {}): SceneNode => ({ id, type: "process", x: 0, y: 0, width: 200, height: 80, data: { label: id }, ...extra });
  const frame = (id: string, color: number, members: string[]): SceneNode => ({
    id,
    type: "groupFrame",
    x: 0,
    y: 0,
    width: 1000,
    height: 1000,
    data: { color, members },
  });
  const edge = (source: string, target: string, data?: Record<string, unknown>): SceneEdge => ({ id: `${source}-${target}`, source, target, data });

  it("makes each step a station in its group's color, and each connection a line", () => {
    const scene = metroScene([frame("frame:QC", 2, ["a", "b"]), step("a"), step("b"), step("c")], [edge("a", "b"), edge("b", "c")]);
    expect([...scene.stations.keys()]).toEqual(["a", "b", "c"]);
    expect(scene.stations.get("a")).toMatchObject({ x: 100, y: 40, color: groupColor(2), kind: "step", label: "a" });
    expect(scene.stations.get("c")?.color).toBeNull();
    // Inside the group: its color. Out of it: a transfer, thin.
    expect(scene.lines).toMatchObject([
      { from: "a", to: "b", color: groupColor(2), transfer: false },
      { from: "b", to: "c", color: groupColor(2), transfer: true },
    ]);
    expect(scene.stations.get("b")?.interchange).toBe(false);
  });

  it("draws the workflow's own steps in a color of their own, connections in code amber", () => {
    const scene = metroScene([step("a"), step("b"), step("x", { type: "channelOperator" })], [edge("a", "b"), edge("a", "x", { kind: "code" })]);
    expect(scene.lines[0].color).toBe(NO_GROUP_COLOR);
    expect(scene.lines[1]).toMatchObject({ code: true });
    expect(scene.lines[1].color).not.toBe(NO_GROUP_COLOR);
    expect(scene.stations.get("x")?.kind).toBe("code");
    // Two colors meet at a: an interchange.
    expect(scene.stations.get("a")?.interchange).toBe(true);
  });

  it("leaves out a branch's lines to its arms, hidden nodes, frames and lanes", () => {
    const scene = metroScene(
      [step("if", { type: "branch", data: { label: "If" } }), step("a"), step("h", { hidden: true }), { ...step("lane:if:a"), type: "branchLane" }],
      [edge("if", "a", { kind: "branch" }), edge("a", "h")],
    );
    expect([...scene.stations.keys()]).toEqual(["if", "a"]);
    expect(scene.stations.get("if")).toMatchObject({ kind: "branch", label: "" });
    expect(scene.lines).toEqual([]);
  });

  it("dims what is off a selected step's path", () => {
    const scene = metroScene([step("a", { selected: true }), step("b", { className: "path-dim" })], [{ ...edge("a", "b"), className: "path-dim" }]);
    expect(scene.stations.get("a")).toMatchObject({ selected: true, dim: false });
    expect(scene.stations.get("b")?.dim).toBe(true);
    expect(scene.lines[0].dim).toBe(true);
  });
});

describe("placeLabels", () => {
  const measure = (text: string) => text.length * 7;
  const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  it("puts a name right of its station", () => {
    const [label] = placeLabels([{ id: "a", x: 100, y: 100, label: "FASTQC", priority: 1 }], measure);
    expect(label.x).toBeGreaterThan(100);
    expect(label.y).toBeLessThan(100);
    expect(label.y + label.height).toBeGreaterThan(100);
  });

  it("never draws two names over each other, the more connected station's first", () => {
    const stations = Array.from({ length: 30 }, (_, index) => ({ id: `s${index}`, x: 100 + (index % 3) * 20, y: 100 + Math.floor(index / 3) * 8, label: `STEP_${index}`, priority: index }));
    const labels = placeLabels(stations, measure);
    for (const [index, label] of labels.entries()) for (const other of labels.slice(index + 1)) expect(overlap(label, other)).toBe(false);
    expect(labels.length).toBeLessThan(stations.length);
    expect(labels[0].id).toBe("s29");
  });

  it("keeps clear of what is taken (the group names) and of the stations", () => {
    const taken = [{ x: 105, y: 80, width: 300, height: 40 }];
    const labels = placeLabels([{ id: "a", x: 100, y: 100, label: "FASTQC", priority: 1 }], measure, { taken });
    for (const label of labels) expect(overlap(label, taken[0])).toBe(false);
  });

  it("cuts long names", () => {
    expect(shortName("A".repeat(40))).toHaveLength(30);
    expect(shortName("A".repeat(40)).endsWith("…")).toBe(true);
    expect(shortName("FASTQC")).toBe("FASTQC");
  });
});
