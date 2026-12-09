import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { buildLintFixtures } from "../../scripts/lint/fixtures";
import { lineOwners } from "../analysis/scriptLines";
import type { NodeData } from "../components/nodes/BaseNode";
import { generateNextflowScriptWithNames } from "../generators/core/generateNextflowScript";
import { importNextflowScript } from "../workflows/import/importScript";
import { codeConnections, DISTANT, DISTANT_CLASS, markDistant, groupFrames, isDrawnNode, keepUnchanged, unconnectedCode, withReason } from "./canvasViews";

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
  it("finds none in a subworkflow that is one step: the steps and channels it names are its own", () => {
    const script = [
      "workflow BAM_STATS {",
      "    take:",
      "    ch_bam",
      "    main:",
      "    SORT(ch_bam)",
      "}",
      "workflow {",
      "    ch_bam = SORT(channel.fromPath('*.bam'))",
      "    BAM_STATS(ch_bam)",
      "}",
    ].join("\n");
    const nodes = [
      { id: "sort", type: "process", position: { x: 0, y: 0 }, data: {} },
      { id: "stats", type: "process", position: { x: 0, y: 0 }, data: {} },
    ] as Node[];
    const names = new Map([["sort", "SORT"], ["stats", "BAM_STATS"]]);
    expect(codeConnections(nodes, [], script, names, new Map([[5, "stats"]]))).toEqual([]);
  });
  it("finds none where code sets a variable another node sets too: it reads nothing of it", () => {
    const script = ["workflow {", "    ch_bed = channel.empty()", "    if (params.blacklist) {", "        ch_bed = channel.fromPath(params.blacklist)", "    }", "}"].join("\n");
    const nodes = [
      { id: "empty", type: "channelOperator", position: { x: 0, y: 0 }, data: {} },
      { id: "given", type: "channelOperator", position: { x: 0, y: 0 }, data: {} },
    ] as Node[];
    const names = new Map([["empty", "ch_bed"], ["given", "ch_bed_2"]]);
    expect(codeConnections(nodes, [], script, names, new Map([[2, "empty"], [4, "given"]]))).toEqual([]);
  });
  it("finds none for channel code written into the step it feeds: the canvas connects through it", () => {
    const script = ["workflow {", "    ch_versions = channel.of('v')", "    MULTIQC(ch_files.mix(", "        ch_versions", "    ).collect())", "}"].join("\n");
    const node = (id: string, data = {}) => ({ id, type: "channelOperator", position: { x: 0, y: 0 }, data }) as Node;
    const nodes = [node("versions"), node("files", { channelOperatorCode: "ch_files.mix(input.ch_versions)" }), { ...node("multiqc"), type: "process" }];
    const edges = [{ id: "a", source: "versions", target: "files" }, { id: "b", source: "files", target: "multiqc" }] as Edge[];
    const names = new Map([["versions", "ch_versions"], ["files", "ch_files_2"], ["multiqc", "MULTIQC"]]);
    expect(codeConnections(nodes, edges, script, names, new Map([[2, "versions"], [3, "multiqc"], [4, "multiqc"], [5, "multiqc"]]))).toEqual([]);
  });
  it("finds none in N-WAVE's join after an if/else: the channel set in its arms", () => {
    const script = ["workflow {", "    ch_bed = ch_bed_2", "    ch_all = ch_a.concat(ch_b)", "}"].join("\n");
    const node = (id: string, label: string) => ({ id, type: "channelOperator", position: { x: 0, y: 0 }, data: { label } }) as Node;
    const nodes = [node("bed", "ch_bed"), node("bed2", "ch_bed"), node("a", "ch_a"), node("b", "ch_b"), node("c", "c")];
    const names = new Map([["bed", "ch_bed"], ["bed2", "ch_bed_2"], ["a", "ch_a"], ["b", "ch_b"], ["c", "c"]]);
    expect(codeConnections(nodes, [], script, names, new Map([[2, "bed"], [3, "c"]]))).toEqual([]);
  });
  it("finds none for names that aren't channels: named arguments, closure parameters, Nextflow's functions", () => {
    const script = ["workflow {", "    ch_csv = ch_bam.collectFile(", "        sort: true, name: 'x.csv') { meta, file ->", "        file.name + file(params.x)", "    }", "}"].join("\n");
    const node = (id: string, data = {}) => ({ id, type: "channelOperator", position: { x: 0, y: 0 }, data }) as Node;
    const nodes = [node("csv"), node("bam"), node("sort", { channelOperatorCode: "sort = false" }), node("meta"), node("file", { channelOperatorCode: "file('x').text = ''" })];
    const edges = [{ id: "a", source: "bam", target: "csv" }] as Edge[];
    const names = new Map([["csv", "ch_csv"], ["bam", "ch_bam"], ["sort", "sort"], ["meta", "meta"], ["file", "file"]]);
    expect(codeConnections(nodes, edges, script, names, new Map([[2, "csv"], [3, "csv"], [4, "csv"], [5, "csv"]]))).toEqual([]);
  });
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

describe("channel code nothing connects to", () => {
  const code = (id: string, inputs: number, outputs: number): Node => ({
    id,
    type: "channelOperator",
    position: { x: 0, y: 0 },
    data: {
      inputs: Array.from({ length: inputs }, (_, index) => ({ name: `in${index}` })),
      outputs: Array.from({ length: outputs }, (_, index) => ({ name: `out${index}` })),
    },
  });
  const nodes = [code("check", 0, 0), code("start", 0, 1), code("used", 0, 1), code("reader", 1, 0), code("waiting", 1, 1)];
  const edges: Edge[] = [{ id: "e", source: "used", target: "reader" }];

  it("says why: code that makes no channel runs on its own, a channel nobody reads", () => {
    expect(Object.fromEntries(unconnectedCode(nodes, edges))).toEqual({
      check: "Makes no channel: runs on its own",
      start: "Nothing reads this channel",
    });
  });

  it("names the step whose setting, written as code, reads the channel", () => {
    const step: Node = {
      id: "step",
      type: "process",
      position: { x: 0, y: 0 },
      data: { label: "VALIDATE", inputs: [], outputs: [], nfcoreExpressions: ["text"], nfcoreValues: { text: "out0 + '\\n'" } },
    };
    expect(unconnectedCode([...nodes, step], edges).get("start")).toBe("Read in the settings of VALIDATE");
  });

  it("leaves steps alone, and code waiting for an input to be connected", () => {
    const step: Node = { id: "step", type: "process", position: { x: 0, y: 0 }, data: { inputs: [], outputs: [] } };
    expect(unconnectedCode([...nodes, step], edges).has("step")).toBe(false);
    expect(unconnectedCode(nodes, edges).has("waiting")).toBe(false);
  });

  it("shows the reason on the node, the same node when it already does", () => {
    const shown = withReason(nodes[0], "Makes no channel: runs on its own");
    expect(shown.data.unconnected).toBe("Makes no channel: runs on its own");
    expect(withReason(shown, "Makes no channel: runs on its own")).toBe(shown);
    expect(withReason(nodes[1], undefined)).toBe(nodes[1]);
  });
});

describe("imported code that makes no channel", () => {
  const labels = (body: string) =>
    importNextflowScript(`workflow {\n${body}\n\n    ch_reads = channel.of(1)\n    ch_reads.view()\n}\n`)
      .nodes.filter((node) => node.type === "channelOperator")
      .map((node) => node.data.label);

  it("is named by its comment, else by what it calls or declares", () => {
    expect(labels("    //\n    // Check the config\n    //\n    checkConfigProvided()")).toContain("Check the config");
    expect(labels("    validateInputParameters()")).toContain("validateInputParameters()");
    expect(labels("    def ch_later")).toContain("Declares ch_later");
  });
});

describe("distant lines", () => {
  const at = (id: string, x: number): Node => ({ id, type: "process", position: { x, y: 0 }, data: {} });
  it("are marked faint between steps far apart, the same edges where nothing changes", () => {
    const nodes = [at("a", 0), at("b", 400), at("c", DISTANT + 1000)];
    const edges: Edge[] = [
      { id: "ab", source: "a", target: "b" },
      { id: "ac", source: "a", target: "c", className: "path-on" },
    ];
    const marked = markDistant(edges, nodes);
    expect(marked[0]).toBe(edges[0]);
    expect(marked[1].className).toBe(`path-on ${DISTANT_CLASS}`);
    expect(markDistant(marked, nodes)).toBe(marked);
    // Moved close: no longer distant.
    expect(markDistant(marked, [at("a", 0), at("b", 400), at("c", 600)])[1].className).toBe("path-on");
  });
});
