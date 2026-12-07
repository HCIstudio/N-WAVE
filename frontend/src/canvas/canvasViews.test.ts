import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { buildLintFixtures } from "../../scripts/lint/fixtures";
import { lineOwners } from "../analysis/scriptLines";
import type { NodeData } from "../components/nodes/BaseNode";
import { generateNextflowScriptWithNames } from "../generators/core/generateNextflowScript";
import { importNextflowScript } from "../workflows/import/importScript";
import { codeConnections, groupFrames, isDrawnNode, keepUnchanged } from "./canvasViews";

const connectionsOf = (nodes: Node<NodeData>[], edges: Edge[]) => {
  const { script, names } = generateNextflowScriptWithNames(
    nodes,
    edges,
    "wf",
    "results",
  );
  return codeConnections(
    nodes,
    edges,
    script,
    names,
    lineOwners(script, names, nodes),
  );
};

const codeCallsStep = Object.values(
  import.meta.glob("../workflows/import/fixtures/code-calls-step.nf", { query: "?raw", import: "default", eager: true }),
)[0] as string;

const conditions = [
  "process QC {",
  "    input:",
  "    path reads",
  "    output:",
  "    path 'qc.txt'",
  "    script:",
  '    "touch qc.txt"',
  "}",
  "process TRIM {",
  "    input:",
  "    path reads",
  "    output:",
  "    path 'trimmed.fq', emit: reads",
  "    script:",
  '    "touch trimmed.fq"',
  "}",
  "process ALIGN {",
  "    input:",
  "    path reads",
  "    output:",
  "    path 'out.bam'",
  "    script:",
  '    "touch out.bam"',
  "}",
  "workflow {",
  "    ch_reads = channel.fromPath('reads/*.fq')",
  "    if (params.qc) {",
  "        QC(ch_reads)",
  "    }",
  "    if (params.trim) {",
  "        TRIM(ch_reads)",
  "        ch_align = TRIM.out.reads",
  "    } else {",
  "        ch_align = ch_reads",
  "    }",
  "    ALIGN(ch_align)",
  "}",
  "",
].join("\n");

describe("codeConnections", () => {
  it("finds the steps code calls and the outputs it reads that the canvas doesn't connect", () => {
    // `ch_trimmed = params.trim ? TRIM(ch_reads).reads : ch_reads`: the code calls TRIM, which the canvas doesn't connect.
    const { nodes, edges } = importNextflowScript(codeCallsStep);
    const id = (label: string) => nodes.find((node) => node.data.label === label)?.id;
    expect(connectionsOf(nodes, edges).map(({ from, to, kind }) => ({ from, to, kind }))).toEqual([
      // The line before ALIGN (its input) calls TRIM.
      { from: id("ALIGN"), to: id("TRIM"), kind: "calls" },
    ]);
  });

  it("finds none for branches: their steps are in them, connected as the code reads", () => {
    const { nodes, edges } = importNextflowScript(conditions);
    expect(connectionsOf(nodes, edges)).toEqual([]);
    // `if (params.qc) { QC(ch_reads) }` and the if/else that passes ch_reads on are branches.
    expect(nodes.find((node) => node.data.label === "QC")?.data.branch).toMatchObject({ arm: "if" });
    expect(nodes.find((node) => node.data.label === "TRIM")?.data.branch).toMatchObject({ arm: "if" });
    expect(edges.some((edge) => (edge.data as { when?: { arm?: string } } | undefined)?.when?.arm === "else")).toBe(true);
  });

  it.each(
    buildLintFixtures().map((fixture) => [fixture.name, fixture] as const),
  )(
    "finds none in the %s fixture, which N-WAVE wrote from its own nodes",
    (_name, fixture) => {
      expect(connectionsOf(fixture.nodes, fixture.edges)).toEqual([]);
    },
  );
});

describe("drawn frames", () => {
  const step = (id: string, group: string, x: number): Node => ({ id, type: "process", position: { x, y: 0 }, data: { label: id, group } });

  it("gives groups side by side colors of their own", () => {
    const frames = groupFrames([step("a", "QC", 0), step("b", "ALIGN", 400)]);
    expect(frames.map((frame) => frame.data.color)).toEqual([0, 1]);
  });

  it("are told apart from the workflow's nodes", () => {
    const [frame] = groupFrames([step("a", "QC", 0)]);
    expect(isDrawnNode(frame.id)).toBe(true);
    expect(isDrawnNode("lane:b1:if")).toBe(true);
    expect(isDrawnNode("a")).toBe(false);
  });

  it("stay the same objects while nothing about them changes", () => {
    const keep = keepUnchanged();
    const first = keep(groupFrames([step("a", "QC", 0), step("b", "ALIGN", 400)]));
    const again = keep(groupFrames([step("a", "QC", 0), step("b", "ALIGN", 400)]));
    expect(again[0]).toBe(first[0]);
    expect(again[1]).toBe(first[1]);
    // A step moved: its group's frame is new, the other one kept.
    const moved = keep(groupFrames([step("a", "QC", 50), step("b", "ALIGN", 400)]));
    expect(moved[0]).not.toBe(first[0]);
    expect(moved[0].position.x).toBe(30);
    expect(moved[1]).toBe(first[1]);
  });
});
