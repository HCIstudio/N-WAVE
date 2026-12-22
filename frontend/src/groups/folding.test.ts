import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { codeSignature } from "../analysis/analysis";
import type { NodeData } from "../components/nodes/BaseNode";
import { demoWorkflowSeed } from "../demo/demoWorkflow";
import { generateNextflowScript } from "../generators/core/generateNextflowScript";
import { CONTEXT_CLASS, foldedGroups, foldedView, foldId, foldMoveTargets, withFolded } from "./folding";
import { branchGroupsOf, drawnGroupsOf, withGroup, withoutGroup } from "./groups";

// Demo 1: a File Input read by two filters, one of them followed by Map; Merge, Display Output.
const demo = (ids = ["demo-filter-barry", "demo-map-uppercase"]) => ({
  nodes: withGroup(structuredClone(demoWorkflowSeed.nodes) as Node<NodeData>[], ids, "BARRY"),
  edges: structuredClone(demoWorkflowSeed.edges) as Edge[],
});
const shownEdges = (edges: Edge[]) => edges.filter((edge) => !edge.hidden);

describe("folding a group", () => {
  it("is saved on its steps, and undone with the group", () => {
    const { nodes } = demo();
    expect(foldedGroups(nodes).size).toBe(0);
    const folded = withFolded(nodes, true, ["BARRY"]);
    expect([...foldedGroups(folded)]).toEqual(["BARRY"]);
    expect(foldedGroups(withFolded(folded, false)).size).toBe(0);
    // Ungrouped, the steps aren't folded any more.
    expect(withoutGroup(folded, "BARRY").some((node) => "groupFolded" in node.data)).toBe(false);
  });

  it("deselects its steps: what can't be seen isn't deleted", () => {
    const { nodes } = demo();
    const selected = nodes.map((node) => ({ ...node, selected: true }));
    const folded = withFolded(selected, true);
    expect(folded.filter((node) => node.selected).map((node) => node.id)).not.toContain("demo-filter-barry");
    expect(folded.find((node) => node.id === "demo-merge")?.selected).toBe(true);
  });

  it("changes neither the code nor its signature", () => {
    const { nodes, edges } = demo();
    const folded = withFolded(nodes, true);
    expect(generateNextflowScript(folded, edges, "Demo", "results")).toBe(
      generateNextflowScript(nodes, edges, "Demo", "results"),
    );
    expect(codeSignature(folded, edges)).toBe(codeSignature(nodes, edges));
  });

  it("shows the group as one node, with its takes and emits", () => {
    const { nodes, edges } = demo();
    const view = foldedView(withFolded(nodes, true), edges);
    expect(view.folds).toHaveLength(1);
    const [fold] = view.folds;
    expect(fold.id).toBe(foldId("BARRY"));
    // At the top left of its steps.
    const members = nodes.filter((node) => node.data.group === "BARRY");
    expect(fold.position).toEqual({
      x: Math.min(...members.map((node) => node.position.x)),
      y: Math.min(...members.map((node) => node.position.y)),
    });
    expect(fold.data.takes.map((take) => take.id)).toEqual(["take:demo-file-input|ch_files_out"]);
    expect(fold.data.emits).toEqual([{ id: "emit:demo-map-uppercase|out", label: "Map" }]);
    expect([...view.hidden].sort()).toEqual(["demo-filter-barry", "demo-map-uppercase"]);
    expect(view.nodes.filter((node) => node.hidden).map((node) => node.id).sort()).toEqual([
      "demo-filter-barry",
      "demo-map-uppercase",
    ]);
  });

  it("names an emit as the imported code does", () => {
    const { nodes, edges } = demo();
    const named = nodes.map((node) => (node.id === "demo-map-uppercase" ? { ...node, data: { ...node.data, emitNames: { BARRY: { out: "uppercased" } } } } : node));
    const [fold] = foldedView(withFolded(named, true), edges).folds;
    expect(fold.data.emits).toEqual([{ id: "emit:demo-map-uppercase|out", label: "uppercased" }]);
  });

  it("combines the connections across it: one per input or output", () => {
    // The File Input feeds two of the group's steps: one input.
    const { nodes, edges } = demo(["demo-filter-barry", "demo-map-uppercase", "demo-filter-bee"]);
    const view = foldedView(withFolded(nodes, true), edges);
    expect(view.folds[0].data.takes).toHaveLength(1);
    expect(view.folds[0].data.emits).toHaveLength(2);
    const shown = shownEdges(view.edges);
    expect(shown.map((edge) => [edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual([
      ["demo-file-input", "ch_files_out", "fold:BARRY", "take:demo-file-input|ch_files_out"],
      ["fold:BARRY", "emit:demo-map-uppercase|out", "demo-merge", edges.find((edge) => edge.id === "demo-edge-map-merge")?.targetHandle],
      ["fold:BARRY", "emit:demo-filter-bee|out", "demo-merge", edges.find((edge) => edge.id === "demo-edge-filter-bee-merge")?.targetHandle],
      ["demo-merge", "out", "demo-output", edges.find((edge) => edge.id === "demo-edge-merge-output")?.targetHandle],
    ]);
    // They stand for several connections: removed inside the group.
    expect(shown.filter((edge) => edge.source.startsWith("fold:") || edge.target.startsWith("fold:")).every((edge) => edge.deletable === false)).toBe(true);
  });

  it("leaves the canvas as it is with no group folded", () => {
    const { nodes, edges } = demo();
    const view = foldedView(nodes, edges);
    expect(view.nodes).toBe(nodes);
    expect(view.edges).toBe(edges);
    expect(view.folds).toEqual([]);
  });

  it("moves its steps when its node moves", () => {
    const { nodes } = demo();
    const barry = nodes.find((node) => node.id === "demo-filter-barry") as Node;
    const map = nodes.find((node) => node.id === "demo-map-uppercase") as Node;
    const left = Math.min(barry.position.x, map.position.x);
    const top = Math.min(barry.position.y, map.position.y);
    const moved = foldMoveTargets(nodes, "BARRY", { x: left + 10, y: top - 5 });
    expect(moved).toEqual([
      { id: barry.id, position: { x: barry.position.x + 10, y: barry.position.y - 5 } },
      { id: map.id, position: { x: map.position.x + 10, y: map.position.y - 5 } },
    ]);
  });
});

describe("stepping into a group", () => {
  it("shows its steps, and faded the nodes they connect to outside it", () => {
    const { nodes, edges } = demo();
    // Folded or not: stepped in, its steps show.
    const view = foldedView(withFolded(nodes, true), edges, "BARRY");
    expect(view.folds).toEqual([]);
    const byId = new Map(view.nodes.map((node) => [node.id, node]));
    expect(byId.get("demo-filter-barry")?.hidden).toBeFalsy();
    expect(byId.get("demo-map-uppercase")?.hidden).toBeFalsy();
    expect(byId.get("demo-file-input")?.className).toContain(CONTEXT_CLASS);
    expect(byId.get("demo-merge")?.className).toContain(CONTEXT_CLASS);
    expect(byId.get("demo-filter-bee")?.hidden).toBe(true);
    expect(byId.get("demo-output")?.hidden).toBe(true);
    // Only the group's own connections.
    expect(shownEdges(view.edges).map((edge) => edge.id)).toEqual([
      "demo-edge-file-filter-barry",
      "demo-edge-filter-barry-map",
      "demo-edge-map-merge",
    ]);
  });

  it("shows everything again for a group that is gone", () => {
    const { nodes, edges } = demo();
    expect(foldedView(nodes, edges, "GONE").hidden.size).toBe(0);
  });
});

describe("a group's Branch nodes", () => {
  const step = (id: string, data: Record<string, unknown> = {}): Node<NodeData> =>
    ({ id, type: "process", position: { x: 0, y: 0 }, data: { label: id.toUpperCase(), ...data } }) as Node<NodeData>;
  const branch = (id: string, data: Record<string, unknown> = {}): Node<NodeData> =>
    ({ id, type: "branch", position: { x: 0, y: 0 }, data: { label: "If", conditions: ["params.x"], ...data } }) as Node<NodeData>;
  const nodes = [
    step("a", { group: "G", branch: { id: "inner", arm: "if" } }),
    step("b", { group: "G", branch: { id: "nested", arm: "if" } }),
    step("c", { group: "G" }),
    step("d", { group: "H", branch: { id: "around", arm: "if" } }),
    step("e", { branch: { id: "mixed", arm: "if" } }),
    step("f", { group: "G", branch: { id: "mixed", arm: "else" } }),
    branch("inner"),
    branch("nested", { branch: { id: "inner", arm: "else" } }),
    branch("around"),
    branch("mixed"),
  ];

  it("are those whose steps are all some of its steps", () => {
    expect(Object.fromEntries(branchGroupsOf(nodes))).toEqual({ inner: "G", nested: "G" });
    expect(drawnGroupsOf(nodes).get("G")?.map((node) => node.id)).toEqual(["a", "b", "c", "f", "inner", "nested"]);
  });

  it("fold with it: hidden, and not counted as its steps", () => {
    const view = foldedView(withFolded(nodes, true, ["G"]), []);
    expect([...view.hidden].sort()).toEqual(["a", "b", "c", "f", "inner", "nested"]);
    expect(view.folds[0].data.steps).toEqual(["A", "B", "C", "F"]);
  });

  it("step in with it, and move with its folded node", () => {
    const view = foldedView(nodes, [], "G");
    expect(view.hidden.has("inner")).toBe(false);
    expect(view.hidden.has("around")).toBe(true);
    expect(foldMoveTargets(nodes, "G", { x: 10, y: 10 }).map((move) => move.id)).toContain("nested");
  });
});
