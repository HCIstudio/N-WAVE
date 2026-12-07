import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../components/nodes/BaseNode";
import { demoWorkflowSeed } from "../demo/demoWorkflow";
import { withGroup } from "../groups/groups";
import { findSteps, MAX_FOUND } from "./findSteps";

// Demo 1: File Input, two filters (one followed by Map), Merge, Display Output.
const nodes = withGroup(
  structuredClone(demoWorkflowSeed.nodes) as Node<NodeData>[],
  ["demo-filter-barry", "demo-map-uppercase"],
  "BARRY_UPPERCASE",
);
const labels = (query: string, options?: { groups?: boolean }) =>
  findSteps(nodes, query, options).map((found) => found.label);

describe("finding a step (#316)", () => {
  it("matches labels as you type, from their start first, any case", () => {
    expect(labels("")).toEqual([]);
    expect(labels("  ")).toEqual([]);
    expect(labels("filt")).toEqual(["Filter", "Filter"]);
    expect(labels("MERGE")).toEqual(["Merge"]);
    // From a word's start before anywhere in the name.
    expect(labels("out")).toEqual(["Display Output"]);
    // Equally good: by name.
    expect(labels("put")).toEqual(["Display Output", "File Input"]);
    expect(labels("nothing like it")).toEqual([]);
  });

  it("matches process names, and says them where they read differently", () => {
    const step = { id: "s", type: "process", position: { x: 0, y: 0 }, data: { label: "Trim reads", scriptName: "TRIMGALORE" } };
    const [found] = findSteps([step], "galore");
    expect(found).toMatchObject({ kind: "step", id: "s", label: "Trim reads" });
    expect(found.detail).toContain("TRIMGALORE");
    // Spaces, underscores and hyphens are the same.
    expect(findSteps([step], "trim_reads")).toHaveLength(1);
  });

  it("matches group names: the group, and says its steps' group", () => {
    const found = findSteps(nodes, "barry up");
    expect(found[0]).toMatchObject({ kind: "group", group: "BARRY_UPPERCASE", detail: "Group · 2 steps" });
    expect(findSteps(nodes, "map")).toEqual([
      expect.objectContaining({ kind: "step", id: "demo-map-uppercase", group: "BARRY_UPPERCASE" }),
    ]);
    expect(findSteps(nodes, "map")[0].detail).toContain("in Barry Uppercase");
    // Groups switched off: steps only.
    expect(findSteps(nodes, "barry up", { groups: false })).toEqual([]);
  });

  it("leaves out the canvas's own drawings and notes, and lists a few", () => {
    const many = Array.from({ length: 50 }, (_, index) => ({
      id: `n${index}`,
      type: "process",
      position: { x: 0, y: 0 },
      data: { label: `Step ${index}` },
    }));
    const drawn = [
      { id: "frame:G", type: "groupFrame", position: { x: 0, y: 0 }, data: { label: "Step frame" } },
      { id: "note", type: "note", position: { x: 0, y: 0 }, data: { label: "Step note" } },
    ];
    const found = findSteps([...many, ...drawn], "step");
    expect(found).toHaveLength(MAX_FOUND);
    expect(found.some((item) => item.kind === "step" && (item.id === "note" || item.id.startsWith("frame:")))).toBe(false);
  });
});
