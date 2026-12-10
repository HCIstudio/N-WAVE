import { describe, expect, it } from "vitest";
import { byGroup, byKind, kindOf } from "./checkSections";
import type { WorkflowProblem } from "./workflowCheck";

const finding = (id: string, level: "error" | "warning" = "warning", nodeId?: string): WorkflowProblem => ({ id, level, message: id, nodeId });

describe("kindOf", () => {
  it.each([
    [finding("n1:input", "error", "n1"), "Inputs to connect"],
    [finding("n1:samplesheet2", "error", "n1"), "Samplesheets"],
    [finding("n1:empty:reads", "warning", "n1"), "Parameters without a value"],
    [finding("empty", "error"), "The workflow"],
    [finding("pipeline0", "error", "p"), "Pipeline launch"],
    [finding("group-cycle:QC", "error", "n1"), "Loops"],
    [finding("lint:main.nf:3:1:`x` is not defined", "error", "n1"), "nextflow lint"],
    [finding("code:a->b", "warning", "b"), "Connections made in code (dashed lines)"],
    [finding("import:0"), "Import notes"],
    [finding("memory"), "Server"],
    [finding("something-new"), "Other"],
  ])("names %o as %s", (problem, title) => {
    expect(kindOf(problem).title).toBe(title);
  });
});

describe("sections", () => {
  const problems = [
    finding("a:input", "error", "a"),
    finding("b:input", "error", "b"),
    finding("a:unconnected", "warning", "a"),
    finding("import:0"),
  ];

  it("by kind: one section per kind, with its counts, in the list's order", () => {
    expect(byKind(problems).map(({ title, errors, warnings, problems: listed }) => [title, errors, warnings, listed.length])).toEqual([
      ["Inputs to connect", 2, 0, 2],
      ["Not connected", 0, 1, 1],
      ["Import notes", 0, 1, 1],
    ]);
  });

  it("by group: each group by its title, then what is in none", () => {
    const groups: Record<string, string> = { a: "READ_QC" };
    expect(byGroup(problems, (id) => groups[id] ?? null).map(({ key, title, problems: listed }) => [key, title, listed.length])).toEqual([
      ["READ_QC", "Read Qc", 2],
      ["", "Not in a group", 2],
    ]);
  });
});
