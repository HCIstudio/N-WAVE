import { describe, expect, it } from "vitest";
import type { NodeData } from "../../components/nodes/BaseNode";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import { gatherCollectors } from "./collectors";
import source from "./fixtures/collected-versions.nf?raw";
import { importNextflowScript } from "./importScript";
import { splitWorkflowStatements } from "./nextflowSource";

/** The statements of a workflow's main, as their code, after gathering. */
const gathered = (main: string) => gatherCollectors(splitWorkflowStatements(main)).map((statement) => statement.text.trim());

describe("gatherCollectors", () => {
  it("writes a channel collected a line at a time as one mix, where the last line was", () => {
    expect(
      gathered(`
ch_versions = Channel.empty()
A(x)
ch_versions = ch_versions.mix(A.out.versions)
B(A.out.reads)
ch_versions = ch_versions.mix(B.out.versions.first())
C(ch_versions)`),
    ).toEqual([
      "A(x)",
      "B(A.out.reads)",
      "ch_versions = Channel.empty().mix(\n    A.out.versions,\n    B.out.versions.first()\n)",
      "C(ch_versions)",
    ]);
  });

  it("adds to a channel from before (a take) without naming it again", () => {
    expect(gathered("v = v.mix(A.out.a)\nB(x)\nv = v.mix(B.out.b)")).toEqual(["B(x)", "v = v.mix(\n    A.out.a,\n    B.out.b\n)"]);
  });

  it("keeps an if that only adds, and the first line before it", () => {
    expect(
      gathered(`
v = Channel.empty()
A(x)
v = v.mix(A.out.a)
if (params.b) {
    B(x)
    v = v.mix(B.out.b)
}
C(x)
v = v.mix(C.out.c)`),
    ).toEqual([
      "v = Channel.empty()",
      "A(x)",
      "if (params.b) {\n    B(x)\n    v = v.mix(B.out.b)\n}",
      "C(x)",
      "v = v.mix(\n    A.out.a,\n    C.out.c\n)",
    ]);
  });

  it("gathers concat only when every line concats, in order", () => {
    expect(gathered("v = A.out.a\nv = v.concat(B.out.b)\nv = v.concat(C.out.c)")).toEqual([
      "v = A.out.a.concat(\n    B.out.b,\n    C.out.c\n)",
    ]);
    const mixed = "v = A.out.a\nv = v.concat(B.out.b)\nv = v.mix(C.out.c)";
    expect(gathered(mixed)).toEqual(mixed.split("\n"));
  });

  it("puts a first line another operator can't follow in parentheses", () => {
    expect(gathered("v = params.x ? A.out.a : B.out.b\nv = v.mix(C.out.c)")).toEqual(["v = (params.x ? A.out.a : B.out.b).mix(\n    C.out.c\n)"]);
  });

  it.each([
    ["a read in between", "v = Channel.empty()\nv = v.mix(A.out.a)\nB(v)\nv = v.mix(C.out.c)"],
    ["an if that does more than add", "v = Channel.empty()\nv = v.mix(A.out.a)\nif (params.b) {\n    v = B.out.b\n}\nv = v.mix(C.out.c)"],
    ["an if that adds with concat", "v = Channel.empty()\nv = v.concat(A.out.a)\nif (params.b) {\n    v = v.concat(B.out.b)\n}\nv = v.concat(C.out.c)"],
    ["something other than adding", "v = Channel.empty()\nv = v.mix(A.out.a)\nv = v.map { it }"],
    ["a line reading a channel that changes before the last", "v = Channel.empty()\nv = v.mix(x)\nx = A.out.a\nv = v.mix(C.out.c)"],
    ["a line reading the channel itself", "v = Channel.empty()\nv = v.mix(v.map { it })\nv = v.mix(C.out.c)"],
    ["only one line", "v = Channel.empty()\nA(x)"],
  ])("leaves the lines as they are with %s", (_case, main) => {
    expect(gathered(main)).toEqual(splitWorkflowStatements(main).map((statement) => statement.text.trim()));
  });
});

describe("a collected channel, imported", () => {
  const imported = importNextflowScript(source);
  const collector = imported.nodes.filter((node) => /\.mix\(/.test(String((node.data as NodeData).channelOperatorCode ?? "")));

  it("is one node with an input for each step it collects from", () => {
    expect(collector).toHaveLength(1);
    const sources = imported.edges.filter((edge) => edge.target === collector[0].id).map((edge) => edge.source);
    expect(sources).toEqual(expect.arrayContaining([expect.stringContaining("fastqc"), expect.stringContaining("align")]));
  });

  it("is written back as one mix, and imports again as the same node", () => {
    const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    // One mix of the steps' versions, after the if that adds TRIM's.
    expect(script.match(/\.mix\(/g)).toHaveLength(1);
    expect(script).toMatch(/ch_versions = \w+\.mix\(\s*FASTQC\.out\.versions,\s*ALIGN\.out\.versions\.first\(\)\s*\)/);
    expect(script).toMatch(/if \(params\.trim\) \{[^}]*TRIM\.out\.versions/);
    const again = importNextflowScript(script);
    expect(generateNextflowScript(again.nodes, again.edges, "wf", "results")).toBe(script);
    expect(again.nodes.map((node) => node.type).sort()).toEqual(imported.nodes.map((node) => node.type).sort());
  });
});
