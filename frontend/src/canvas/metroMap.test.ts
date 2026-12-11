import { describe, expect, it } from "vitest";
import { groupColor } from "../groups/groupColors";
import { type BundleLine, bundleLines, labelSpots, type LabelBox, metroScene, NO_GROUP_COLOR, placeLabels, type SceneEdge, type SceneNode, shortName } from "./metroMap";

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

describe("bundleLines", () => {
  const at = (entries: Array<[string, number, number]>) => new Map(entries.map(([id, x, y]) => [id, [x, y] as [number, number]]));
  const line = (stations: Map<string, [number, number]>, from: string, to: string, extra: Partial<BundleLine> = {}): BundleLine => ({
    id: `${from}-${to}`,
    from,
    to,
    start: stations.get(from) as [number, number],
    end: stations.get(to) as [number, number],
    ...extra,
  });

  it("runs the lines into one station side by side, ordered by where they come from", () => {
    const stations = at([["a", 0, 0], ["b", 0, 100], ["c", 0, 200], ["hub", 600, 100]]);
    const { routes, lanes } = bundleLines(stations, [line(stations, "c", "hub"), line(stations, "a", "hub"), line(stations, "b", "hub")], 6, 5);
    const ends = ["a", "b", "c"].map((from) => routes.get(`${from}-hub`)?.at(-1) as [number, number]);
    // Each in a lane of its own, the one from the top at the top: none crosses another there.
    expect(ends.map(([x]) => x)).toEqual([600, 600, 600]);
    expect(ends.map(([, y]) => y)).toEqual([94, 100, 106]);
    // The station is as tall as its lanes.
    expect(lanes.get("hub")).toEqual([-6, 6]);
    // Each runs level into it, and level or at 45° on its way.
    for (const route of routes.values()) {
      expect(angles(route).every((angle) => angle === "level" || angle === "45")).toBe(true);
      expect(angles(route).at(-1)).toBe("level");
    }
  });

  it("keeps a line off a station it doesn't stop at, and off another line's track", () => {
    const stations = at([["a", 0, 0], ["mid", 300, 0], ["z", 600, 0], ["b", 0, 0.5]]);
    const { routes } = bundleLines(stations, [line(stations, "a", "mid"), line(stations, "a", "z")], 6, 5);
    const long = routes.get("a-z") as Array<[number, number]>;
    // Not through mid: no run level with it passes it.
    const runs = long.slice(1).map((point, index) => [long[index], point]);
    for (const [[ax, ay], [bx, by]] of runs) if (Math.abs(ay) < 5 && Math.abs(by) < 5) expect(Math.min(ax, bx) > 300 || Math.max(ax, bx) < 300).toBe(true);
    expect(long.at(-1)).toEqual([600, 0]);
  });

  it("runs lines that go more down than across upright, each on its own track", () => {
    const stations = at([["a", 0, 0], ["b", 40, 300], ["c", 40, 400]]);
    const { routes } = bundleLines(stations, [line(stations, "a", "b"), line(stations, "a", "c")], 6, 5);
    const tracks = ["a-b", "a-c"].map((id) => {
      const route = routes.get(id) as Array<[number, number]>;
      expect(angles(route)).toContain("upright");
      return route.find(([x], index) => index > 0 && route[index - 1][0] === x)?.[0];
    });
    expect(tracks[0]).not.toBe(tracks[1]);
  });

  it("keeps every run of a route clear of the stations it doesn't stop at, slanted runs too", () => {
    // Two stations sit between a and z, one above the straight way and one on it.
    const stations = at([["a", 0, 0], ["z", 400, 60], ["on", 200, 30], ["off", 120, 0]]);
    const { routes } = bundleLines(stations, [line(stations, "a", "z")], 6, 5);
    const route = routes.get("a-z") as Array<[number, number]>;
    const distance = ([px, py]: [number, number], [ax, ay]: [number, number], [bx, by]: [number, number]) => {
      const dx = bx - ax;
      const dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
      return Math.hypot(px - ax - t * dx, py - ay - t * dy);
    };
    for (const station of [stations.get("on"), stations.get("off")] as Array<[number, number]>)
      for (let index = 1; index < route.length; index++) expect(distance(station, route[index - 1], route[index])).toBeGreaterThan(5);
  });

  it("gives every connection a line, however long", () => {
    const stations = at([["a", 0, 0], ["b", 0, 100], ["hub", 6000, 100]]);
    const { routes } = bundleLines(stations, [line(stations, "a", "hub"), line(stations, "b", "hub")], 6, 5);
    expect(routes.get("a-hub")?.at(-1)?.[0]).toBe(6000);
    expect(routes.get("b-hub")?.at(-1)?.[0]).toBe(6000);
  });

  it("never runs a line back past where it goes", () => {
    const stations = at([["a", 0, 0], ["b", 20, 300]]);
    const { routes } = bundleLines(stations, [line(stations, "a", "b")], 6, 5);
    for (const [x] of routes.get("a-b") as Array<[number, number]>) expect(x).toBeLessThanOrEqual(20 + 12);
  });

  it("runs the lines into a junction to one point: no lanes there", () => {
    const stations = at([["a", 0, 0], ["b", 0, 100], ["c", 0, 200], ["hub", 600, 100]]);
    const { routes, lanes } = bundleLines(stations, ["a", "b", "c"].map((from) => line(stations, from, "hub")), 6, 5, new Set(["hub"]));
    for (const from of ["a", "b", "c"]) expect(routes.get(`${from}-hub`)?.at(-1)).toEqual([600, 100]);
    expect(lanes.get("hub") ?? [0, 0]).toEqual([0, 0]);
  });

  it("runs a junction's lines out on one trunk, each branching off near its station", () => {
    const stations = at([["j", 0, 0], ["t1", 1000, 100], ["t2", 1200, 200], ["t3", 1400, -150]]);
    const lines = ["t1", "t2", "t3"].map((to) => line(stations, "j", to));
    const tracks = (points: ReadonlySet<string>) => {
      const { routes } = bundleLines(stations, lines, 6, 5, points);
      // The track each runs level on, away from its ends.
      return new Set(lines.map((each) => (routes.get(each.id) as Array<[number, number]>)[2][1]));
    };
    expect(tracks(new Set(["j"])).size).toBe(1);
    // From a station: a track each.
    expect(tracks(new Set()).size).toBe(3);
  });

  it("packs lanes closer where the next station is near", () => {
    const stations = at([["a", 0, 0], ["b", 0, 50], ["c", 0, 100], ["hub", 600, 50], ["next", 600, 80]]);
    const { lanes } = bundleLines(stations, ["a", "b", "c"].map((from) => line(stations, from, "hub")), 10, 5);
    const [top, bottom] = lanes.get("hub") as [number, number];
    expect(bottom - top).toBeLessThanOrEqual(80 - 50 - 15);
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

  it("draws a subworkflow that runs no tasks as code: dim and unnamed", () => {
    const scene = metroScene([step("init", { data: { label: "INIT", nfcoreSubworkflowComponents: { modules: [], subworkflows: [] } } }), step("run", { data: { label: "RUN", nfcoreSubworkflowComponents: { modules: ["fastqc"], subworkflows: [] } } })], []);
    expect(scene.stations.get("init")?.kind).toBe("code");
    expect(scene.stations.get("run")?.kind).toBe("step");
  });

  it("draws one line between two stations, however many channels run between them", () => {
    const scene = metroScene([step("a"), step("b", { x: 400 })], [
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "a", target: "b" },
    ]);
    expect(scene.lines).toHaveLength(1);
    expect(scene.stations.get("a")?.degree).toBe(1);
  });

  it("keeps what each channel on a line carries: its ports, its name and the code it runs through", () => {
    const scene = metroScene([step("a"), step("b", { x: 400 })], [
      { id: "e1", source: "a", target: "b", sourceHandle: "bam", targetHandle: "reads", data: { via: "ch_bam" } },
      { id: "e2", source: "a", target: "b", sourceHandle: "bai", targetHandle: "index", data: { via: [{ id: "m", label: "map" }] } },
      { id: "e3", source: "a", target: "b", sourceHandle: "bam", targetHandle: "reads", data: { via: "ch_bam" } },
    ]);
    expect(scene.lines[0].carries).toEqual([
      { out: "bam", in: "reads", via: [], channel: "ch_bam" },
      { out: "bai", in: "index", via: ["map"] },
    ]);
  });

  it("runs lines through the same hidden code to many steps via one junction: n + m lines, not n × m", () => {
    const sources = ["s1", "s2", "s3"];
    const targets = ["t1", "t2", "t3", "t4"];
    const nodes = [...sources.map((id, index) => step(id, { y: index * 200 })), ...targets.map((id, index) => step(id, { x: 2000, y: index * 200 }))];
    const via = [{ id: "code", label: "Gather the references" }];
    const edges = sources.flatMap((source) => targets.map((target) => ({ id: `${source}-${target}`, source, target, data: { kind: "through", via } })));
    const scene = metroScene(nodes, edges);
    const junction = scene.stations.get("junction:code");
    expect(junction?.junction).toBe(true);
    expect(junction?.label).toBe("Gather the references");
    expect(junction?.kind).toBe("code");
    expect(scene.lines).toHaveLength(sources.length + targets.length);
    // Right of the steps it reads, off every station.
    expect(junction?.x).toBeGreaterThan(200);
    for (const station of scene.stations.values()) if (station !== junction) expect(Math.hypot(station.x - (junction?.x ?? 0), station.y - (junction?.y ?? 0))).toBeGreaterThan(50);
    // Through code: thin.
    expect(scene.lines.every((line) => line.transfer)).toBe(true);
  });

  it("keeps a junction before the steps it feeds, though one step it reads comes late", () => {
    const sources = ["s1", "s2", "late"];
    const targets = ["t1", "t2", "t3"];
    const nodes = [
      ...["s1", "s2"].map((id, index) => step(id, { y: index * 200 })),
      step("late", { x: 9000, y: 400 }),
      ...targets.map((id, index) => step(id, { x: 3000, y: index * 200 })),
    ];
    const via = [{ id: "code", label: "Gather" }];
    const edges = sources.flatMap((source) => targets.map((target) => ({ id: `${source}-${target}`, source, target, data: { kind: "through", via } })));
    const junction = metroScene(nodes, edges).stations.get("junction:code");
    expect(junction?.x).toBeGreaterThan(200);
    expect(junction?.x).toBeLessThan(3000);
  });

  it("keeps the lines of one step through code to one other as they are: a junction would save none", () => {
    const scene = metroScene([step("a"), step("b", { x: 2000 })], [{ id: "a-b", source: "a", target: "b", data: { kind: "through", via: [{ id: "code", label: "map" }] } }]);
    expect(scene.stations.has("junction:code")).toBe(false);
    expect(scene.lines.map((line) => [line.from, line.to])).toEqual([["a", "b"]]);
  });

  it("fades the lines out of a step that feeds many other groups, never a group's own", () => {
    const targets = ["t1", "t2", "t3", "t4", "t5"];
    const scene = metroScene(
      [frame("frame:REF", 1, ["ref", "own"]), step("ref"), step("own"), step("pair"), ...targets.map((id) => step(id))],
      [edge("ref", "own"), ...targets.map((target) => edge("ref", target)), edge("pair", "t1")],
    );
    const line = (from: string, to: string) => scene.lines.find((each) => each.from === from && each.to === to);
    // Five lines out to other groups, one more than a step feeds before it broadcasts.
    for (const target of targets) expect(line("ref", target)?.broadcast).toBe(true);
    // Its own group's line stays solid, and so does a line between two steps that feed one.
    expect(line("ref", "own")?.broadcast).toBe(false);
    expect(line("pair", "t1")?.broadcast).toBe(false);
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

  it("makes a station with lanes taller: its name goes beside or below them", () => {
    const [label] = placeLabels([{ id: "a", x: 100, y: 100, label: "MULTIQC", priority: 1, lanes: [-40, 40] }], measure, { taken: [{ x: 105, y: 80, width: 300, height: 40 }] });
    expect(label.y >= 140 || label.y + label.height <= 60 || label.x + label.width <= 95).toBe(true);
  });

  it("keeps off the lines where it can, and writes over them where it can't", () => {
    const lines = [{ x: 100, y: 90, width: 400, height: 20 }];
    const [label] = placeLabels([{ id: "a", x: 100, y: 100, label: "FASTQC", priority: 1 }], measure, { lines });
    expect(overlap(label, lines[0])).toBe(false);
    const everywhere = [{ x: 0, y: 0, width: 400, height: 400 }];
    expect(placeLabels([{ id: "a", x: 100, y: 100, label: "FASTQC", priority: 1 }], measure, { lines: everywhere })).toHaveLength(1);
  });

  it("offers the right of a station first, then below and above", () => {
    const spots = labelSpots(100, 100, [0, 0], 50, 6, 15);
    expect(spots[0].x).toBeGreaterThan(100);
    expect(spots[1].y).toBeGreaterThan(100);
    expect(spots[2].y + spots[2].height).toBeLessThan(100);
    const [label] = placeLabels([{ id: "a", x: 100, y: 100, label: "FASTQC", priority: 1 }], measure);
    expect(label.spot).toBe(0);
  });

  it("never puts a name past a neighbor's: zoomed in, stations move apart faster than names grow", () => {
    // Two stations close above each other, a line out of the upper one to the right and into the
    // lower one from the left, a group's name above them and another below.
    const labels = placeLabels(
      [
        { id: "up", x: 100, y: 100, label: "UPPER", priority: 2 },
        { id: "down", x: 100, y: 118, label: "LOWER", priority: 1 },
      ],
      measure,
      {
        radius: 8,
        lineHeight: 15,
        taken: [
          { x: 0, y: 60, width: 400, height: 30 },
          { x: 0, y: 128, width: 400, height: 40 },
        ],
        lines: [
          { x: 100, y: 99, width: 300, height: 2 },
          { x: -300, y: 117, width: 400, height: 2 },
        ],
      },
    );
    const up = labels.find((label) => label.id === "up") as LabelBox;
    const down = labels.find((label) => label.id === "down");
    // The lower one's name is not above the upper one's, beside it.
    if (down && down.x < up.x + up.width && up.x < down.x + down.width) expect(down.y).toBeGreaterThanOrEqual(up.y + up.height);
  });

  it("cuts long names", () => {
    expect(shortName("A".repeat(40))).toHaveLength(30);
    expect(shortName("A".repeat(40)).endsWith("…")).toBe(true);
    expect(shortName("FASTQC")).toBe("FASTQC");
  });
});
