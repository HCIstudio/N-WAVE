import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { demoWorkflowSeed } from "../demo/demoWorkflow";
import { foldedView, withFolded } from "../groups/folding";
import { withGroup } from "../groups/groups";
import { dimEdgeOffPath, dimOffPath, PATH_DIM_CLASS, stepPath } from "./stepPath";

// Demo 1: File Input → Filter (Barry) → Map → Merge → Display Output, and File Input → Filter (Bee) → Merge.
const demo = () => ({
  nodes: structuredClone(demoWorkflowSeed.nodes) as Node[],
  edges: structuredClone(demoWorkflowSeed.edges) as Edge[],
});
const select = (nodes: Node[], ...ids: string[]) => nodes.map((node) => ({ ...node, selected: ids.includes(node.id) }));
const sorted = (ids: Set<string> | undefined) => [...(ids ?? [])].sort();

describe("a selected step's path (#317)", () => {
  it("is what it depends on and what it affects, not its siblings", () => {
    const { nodes, edges } = demo();
    const path = stepPath(select(nodes, "demo-map-uppercase"), edges);
    expect(sorted(path?.nodes)).toEqual(
      ["demo-file-input", "demo-filter-barry", "demo-map-uppercase", "demo-merge", "demo-output"].sort(),
    );
    // Filter (Bee) feeds Merge too, but Map doesn't depend on it, nor affect it.
    expect(path?.nodes.has("demo-filter-bee")).toBe(false);
    expect(sorted(path?.edges)).toEqual(
      ["demo-edge-file-filter-barry", "demo-edge-filter-barry-map", "demo-edge-map-merge", "demo-edge-merge-output"].sort(),
    );
  });

  it("is nothing with none or several steps selected", () => {
    const { nodes, edges } = demo();
    expect(stepPath(nodes, edges)).toBeNull();
    expect(stepPath(select(nodes, "demo-map-uppercase", "demo-merge"), edges)).toBeNull();
  });

  it("dims the rest, and leaves everything as it is without a path", () => {
    const { nodes, edges } = demo();
    const path = stepPath(select(nodes, "demo-filter-bee"), edges);
    const dimmed = nodes.map((node) => dimOffPath(node, path)).filter((node) => node.className?.includes(PATH_DIM_CLASS));
    expect(dimmed.map((node) => node.id).sort()).toEqual(["demo-filter-barry", "demo-map-uppercase"]);
    // File Input → Filter (Barry) → Map → Merge: the other branch.
    expect(
      edges
        .map((edge) => dimEdgeOffPath(edge, path))
        .filter((edge) => edge.className === PATH_DIM_CLASS)
        .map((edge) => edge.id)
        .sort(),
    ).toEqual(["demo-edge-file-filter-barry", "demo-edge-filter-barry-map", "demo-edge-map-merge"]);
    const [first] = nodes;
    expect(dimOffPath(first, null)).toBe(first);
  });

  it("runs through a folded group as its folded node", () => {
    const { nodes, edges } = demo();
    const grouped = withFolded(withGroup(nodes, ["demo-filter-barry", "demo-map-uppercase"], "BARRY"), true);
    const view = foldedView(select(grouped, "demo-file-input"), edges);
    const path = stepPath([...view.nodes, ...view.folds], view.edges);
    expect(path?.nodes.has("fold:BARRY")).toBe(true);
    // Hidden steps aren't on it: their folded node is.
    expect(path?.nodes.has("demo-map-uppercase")).toBe(false);
    expect(path?.nodes.has("demo-output")).toBe(true);
  });
});
