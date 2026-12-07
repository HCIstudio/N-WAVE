import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { codeSignature } from "../analysis/analysis";
import { groupFrames } from "../canvas/canvasViews";
import type { NodeData } from "../components/nodes/BaseNode";
import { demoWorkflowSeed } from "../demo/demoWorkflow";
import { generateNextflowScript } from "../generators/core/generateNextflowScript";
import { formatLayoutComment, parseLayoutComment } from "../generators/core/layoutComment";
import { importNextflowScript } from "../workflows/import/importScript";
import { foldedView, withFolded } from "./folding";
import { GROUP_COLORS, groupColorsOf, nextGroupColor, savedColorOf, withGroupColor } from "./groupColors";
import { groupsOf, renamedGroup, withGroup, withoutGroup } from "./groups";

// Demo 1: File Input, Filter (Barry) → Map, Filter (Bee), Merge, Display Output.
const demo = () => ({
  nodes: structuredClone(demoWorkflowSeed.nodes) as Node<NodeData>[],
  edges: structuredClone(demoWorkflowSeed.edges) as Edge[],
});
const colors = (nodes: Node<NodeData>[]) => Object.fromEntries(groupColorsOf(groupsOf(nodes)));

describe("group colors (#318)", () => {
  it("are saved on the group's steps: a new group gets the first free one, the others keep theirs", () => {
    const { nodes } = demo();
    const one = withGroup(nodes, ["demo-filter-barry", "demo-map-uppercase"], "BARRY");
    expect(colors(one)).toEqual({ BARRY: 0 });
    expect(one.filter((node) => node.data.group === "BARRY").every((node) => savedColorOf(node) === 0)).toBe(true);
    const recolored = withGroupColor(one, "BARRY", 3);
    const two = withGroup(recolored, ["demo-filter-bee"], "BEE");
    // The first free color: 0 now that BARRY has 3; BARRY keeps its color.
    expect(colors(two)).toEqual({ BARRY: 3, BEE: 0 });
    // A step joining a group takes its color.
    expect(colors(withGroup(two, ["demo-merge"], "BARRY"))).toEqual({ BARRY: 3, BEE: 0 });
    // Removing the first group doesn't change the second's.
    expect(colors(withoutGroup(two, "BARRY"))).toEqual({ BEE: 0 });
    expect(withoutGroup(two, "BARRY").some((node) => "groupColor" in node.data && !node.data.group)).toBe(false);
    // Renamed, the color stays.
    expect(colors(renamedGroup(two, "BARRY", "UPPER"))).toEqual({ UPPER: 3, BEE: 0 });
  });

  it("gives groups saved before colors the free ones, in order, and repeats after eight", () => {
    expect(nextGroupColor([0, 1, 2])).toBe(3);
    expect(nextGroupColor(GROUP_COLORS.map((_, index) => index), 9)).toBe(1);
    const step = (id: string, group: string, groupColor?: number) =>
      ({ id, type: "process", position: { x: 0, y: 0 }, data: { label: id, group, ...(groupColor !== undefined ? { groupColor } : {}) } }) as Node;
    const groups = groupsOf([step("a", "A"), step("b", "B", 0), step("c", "C")]);
    expect(Object.fromEntries(groupColorsOf(groups))).toEqual({ A: 1, B: 0, C: 2 });
  });

  it("is the same on the frame and the folded node, and doesn't change the code", () => {
    const { nodes, edges } = demo();
    const grouped = withGroupColor(withGroup(nodes, ["demo-filter-barry", "demo-map-uppercase"], "BARRY"), "BARRY", 5);
    expect(groupFrames(grouped)[0].data.color).toBe(5);
    expect(foldedView(withFolded(grouped, true), edges).folds[0].data.color).toBe(5);
    const other = withGroupColor(grouped, "BARRY", 2);
    expect(codeSignature(other, edges)).toBe(codeSignature(grouped, edges));
  });

  it("is written in the layout line and imported back", () => {
    const { nodes, edges } = demo();
    const grouped = withGroup(withGroupColor(withGroup(nodes, ["demo-filter-barry", "demo-map-uppercase"], "BARRY"), "BARRY", 6), ["demo-filter-bee"], "BEE");
    const script = generateNextflowScript(grouped, edges, "Demo", "results");
    expect(script).toMatch(/MAP -?\d+,-?\d+ "Map" @BARRY#6/);
    expect(script).toMatch(/@BEE#0/);
    const imported = importNextflowScript(script);
    expect(colors(imported.nodes as Node<NodeData>[])).toEqual({ BARRY: 6, BEE: 0 });
    expect(generateNextflowScript(imported.nodes as Node<NodeData>[], imported.edges, "Demo", "results")).toBe(script);
  });

  it("reads layout lines without a color, as before", () => {
    const line = formatLayoutComment(
      [{ id: "n", position: { x: 1, y: 2 }, data: { label: "Trim" } }] as Node[],
      new Map([["n", "TRIM"]]),
      new Map([["n", "QC"]]),
    );
    expect(line).toBe('// N-WAVE layout: TRIM 1,2 "Trim" @QC');
    expect(parseLayoutComment(line).get("TRIM")).toEqual({ name: "TRIM", x: 1, y: 2, label: "Trim", group: "QC" });
    expect(parseLayoutComment(`${line.replace("@QC", "@QC#4")}`).get("TRIM")?.color).toBe(4);
  });
});
