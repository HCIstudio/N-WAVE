// Scripts written by hand, the way people write Nextflow (pipes, `if`,
// tuple assignment, branch, typed params, functions, publish: and output):
// import keeps every part, export gives code that does the same, and a
// second round changes nothing.

import { describe, expect, it } from "vitest";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import { buildProjectFiles } from "../../export/exportProject";
import { getNodeCode } from "../../registry/nodeCode";
import { importNextflowScript } from "./importScript";
import { blockBody, expandPipe, maskSource, readIncludeItem, splitWorkflowStatements, topLevelItems } from "./nextflowSource";

const scripts = import.meta.glob("./fixtures/*.nf", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** What the entry workflow calls, by name (a pipe through steps as the calls it makes). */
const callsIn = (source: string): string[] => {
  const entry = topLevelItems(source).find((item) => item.kind === "workflow" && !item.name);
  if (!entry) return [];
  const steps = new Set(
    topLevelItems(source).flatMap((item) =>
      item.kind === "include" ? readIncludeItem(item.text).map((included) => included.alias) : item.name ? [item.name] : [],
    ),
  );
  const body = splitWorkflowStatements(blockBody(entry.text))
    .flatMap((statement) => expandPipe(statement.text, (name) => steps.has(name)) ?? [statement.text])
    .join("\n");
  const names = [...maskSource(body, { keepInterpolations: true }).matchAll(/(?<![.\w])([A-Za-z_]\w*)\s*\(/g)];
  return [...new Set(names.map((match) => match[1]))].filter((name) => !["if", "for", "while"].includes(name)).sort();
};

/** The top-level definitions, by kind and name. */
const definitions = (source: string): string[] =>
  topLevelItems(source)
    .filter((item) => ["process", "workflow", "function", "output"].includes(item.kind))
    .map((item) => `${item.kind} ${item.name}`)
    .sort();

const roundTrip = (source: string) => {
  const imported = importNextflowScript(source);
  return { imported, script: generateNextflowScript(imported.nodes, imported.edges, "wf", "results") };
};

describe.each(Object.entries(scripts))("the hand-written script %s", (_path, source) => {
  it("imports without warnings", () => {
    expect(roundTrip(source).imported.warnings).toEqual([]);
  });

  it("is written back with every call and definition", () => {
    const { script } = roundTrip(source);
    expect(callsIn(script)).toEqual(callsIn(source));
    expect(definitions(script)).toEqual(definitions(source));
  });

  it("comes back the same after a second round", () => {
    const { script } = roundTrip(source);
    expect(roundTrip(script).script).toBe(script);
  });

  it("comes back the same from an exported project (processes in modules/local)", () => {
    const { script } = roundTrip(source);
    const files = Object.fromEntries(
      Object.entries(buildProjectFiles({ workflowName: "wf", script, inputFiles: [], moduleFiles: {} })).map(([path, content]) => [path, String(content)]),
    );
    expect(Object.keys(files).some((path) => path.startsWith("modules/local/"))).toBe(true);
    const imported = importNextflowScript(files["main.nf"], { files, path: "main.nf", config: files["nextflow.config"] });
    expect(imported.warnings).toEqual([]);
    expect(generateNextflowScript(imported.nodes, imported.edges, "wf", "results")).toBe(script);
  });
});

describe("a channel set in both branches of an if", () => {
  it("stays a channel: the other branch's value isn't lost to a step's output", () => {
    const source = scripts["./fixtures/channel-set-in-if-else.nf"];
    const { script } = roundTrip(source);
    expect(script).toContain("ch_align = TRIM.out.reads");
    expect(script).toContain("ch_align = ch_reads");
    expect(script).toContain("ALIGN(ch_align)");
    expect(script).not.toMatch(/TRIM\.out\.reads\s*=/);
  });
});


describe("tuple inputs that a call gives whole channels", () => {
  const { imported } = roundTrip(scripts["./fixtures/tuples-from-channels.nf"]);
  const node = (label: string) => imported.nodes.find((candidate) => candidate.data.label === label);
  const ports = (label: string) => (node(label)?.data.inputs ?? []).map((port) => `${port.name}: ${port.label}`);

  it("are one port each, whatever their fields: values only, values and files, a file and a value", () => {
    expect(ports("SCORE")).toEqual(["tuple_1: site, band"]);
    expect(ports("COMPARE")).toEqual(["a: A"]);
    expect(ports("REPORT")).toEqual(["diff: Diff"]);
    // None of their fields is a setting: they come with the channel's items.
    for (const label of ["SCORE", "COMPARE", "REPORT"]) expect(node(label)?.data.customNodeValues).toEqual({});
  });

  it("are connected to existing ports, and their steps show their code", () => {
    for (const edge of imported.edges) {
      const source = imported.nodes.find((candidate) => candidate.id === edge.source);
      const target = imported.nodes.find((candidate) => candidate.id === edge.target);
      expect(source?.data.outputs?.map((port) => port.name), `${edge.source}.${edge.sourceHandle}`).toContain(edge.sourceHandle);
      expect(target?.data.inputs?.map((port) => port.name), `${edge.target}.${edge.targetHandle}`).toContain(edge.targetHandle);
    }
    for (const step of imported.nodes) expect(getNodeCode(step), String(step.data.label)).not.toBeNull();
  });

  it("are written back with the filtered channel", () => {
    const { script } = roundTrip(scripts["./fixtures/tuples-from-channels.nf"]);
    expect(script).toMatch(/(\w+) = MEASURE\.out\.pairs\.filter \{ site, band -> band != "swir" \}\n\s*SCORE\(\1\)/);
  });
});

describe("pipes through steps and outputs taken apart", () => {
  it("are steps connected as the pipe and the assignment say", () => {
    const { imported, script } = roundTrip(scripts["./fixtures/pipes-and-output-tuples.nf"]);
    const label = (id: string) => imported.nodes.find((node) => node.id === id)?.data.label;
    const into = (step: string) =>
      imported.edges
        .filter((edge) => label(edge.target) === step)
        .map((edge) => `${label(edge.source)}.${edge.sourceHandle} -> ${edge.targetHandle}`)
        .sort();
    expect(into("REPORT")).toEqual(["SPLIT.large -> large", "SPLIT.small -> small"]);
    expect(into("SPLIT")).toHaveLength(1);
    expect(script).toContain("DOUBLE(");
    expect(script).toMatch(/DOUBLE\.out\.doubled\.map \{ n -> n \+ 1 \}/);
    expect(script).toContain("REPORT(SPLIT.out.small, SPLIT.out.large)");
    // `ch_text = REPORT(…).text`: the step, and its output read by name.
    expect(script).toMatch(/REPORT\.out\.text\.view\(\)/);
    expect(imported.nodes.filter((node) => node.type === "channelOperator").map((node) => node.data.label)).not.toContain("ch_text");
  });
});

describe("expandPipe", () => {
  const steps = new Set(["A", "B"]);
  const expand = (text: string) => expandPipe(text, (name) => steps.has(name));
  it("writes a pipe through steps as their calls, with operators in between", () => {
    expect(expand("channel.of(1) | A | B | view")).toEqual(["A(channel.of(1))", "B(A.out)", "B.out.view()"]);
    expect(expand("ch | map { x -> x * 2 } | A")).toEqual(["A(ch.map { x -> x * 2 })"]);
    expect(expand("result = ch | A | collect")).toEqual(["A(ch)", "result = A.out.collect()"]);
  });
  it("leaves alone what isn't a pipe through steps", () => {
    expect(expand("ch | map { x -> x } | view")).toBeNull();
    expect(expand("A(ch.filter { x -> x || y })")).toBeNull();
    expect(expand("ch | (A & B)")).toBeNull();
  });
});

describe("closures an arm defines and reads later in the arm", () => {
  it("keep their names, so the code that reads them finds them", () => {
    const { script } = roundTrip(scripts["./fixtures/closure-in-if-arm.nf"]);
    const read = script.match(/\.map\((\w+)\)/)?.[1];
    expect(read).toBeDefined();
    expect(script).toContain(`def ${read} = {`);
  });
});

describe("a step given one file as a value, as nf-core/viralrecon gives one", () => {
  const script = [
    "process GUNZIP {",
    "    input:",
    "    tuple val(meta), path(archive)",
    "    output:",
    "    tuple val(meta), path('genome.fa'), emit: gunzip",
    "    script:",
    "    \"gunzip -c $archive > genome.fa\"",
    "}",
    "",
    "workflow {",
    "    if (params.fasta.endsWith('.gz')) {",
    "        GUNZIP (",
    "            [ [:], file(params.fasta) ]",
    "        )",
    "        ch_fasta = GUNZIP.out.gunzip.map { it[1] }",
    "    } else {",
    "        ch_fasta = channel.value(file(params.fasta))",
    "    }",
    "    ch_fasta.view()",
    "}",
    "",
  ].join("\n");

  it("reads the call in its if block, the value written as it is, with no finding", () => {
    const imported = importNextflowScript(script);
    expect(imported.warnings.filter((warning) => /couldn't all be read/.test(warning))).toEqual([]);
    expect(imported.nodes.some((node) => node.type === "branch")).toBe(true);
    const gunzip = imported.nodes.find((node) => node.data.label === "GUNZIP");
    expect(gunzip?.data.branch).toBeDefined();
    const written = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(written).toMatch(/GUNZIP\(\[ \[:\], file\(params\.fasta\) \]\)/);
  });
});

describe("a step given a value the script code sets, as nf-core/viralrecon gives one", () => {
  const script = [
    "if (params.hmm) { ch_hmm = file(params.hmm) } else { ch_hmm = [] }",
    "",
    "process ASSEMBLE {",
    "    input:",
    "    tuple val(meta), path(reads)",
    "    path hmm",
    "    output:",
    "    tuple val(meta), path('contigs.fa'), emit: contigs",
    "    script:",
    "    \"assemble $reads > contigs.fa\"",
    "}",
    "",
    "workflow {",
    "    ch_reads = channel.fromPath(params.reads).map { [[id: it.baseName], it] }",
    "    if (!params.skip_assembly) {",
    "        ASSEMBLE ( ch_reads, ch_hmm )",
    "        ASSEMBLE.out.contigs.view()",
    "    }",
    "}",
    "",
  ].join("\n");

  it("reads the call in its if block, the value written as it is, with no finding", () => {
    const imported = importNextflowScript(script);
    expect(imported.warnings.filter((warning) => /couldn't all be read/.test(warning))).toEqual([]);
    const assemble = imported.nodes.find((node) => node.data.label === "ASSEMBLE");
    expect(assemble?.data.branch).toBeDefined();
    const written = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(written).toMatch(/ASSEMBLE\(\w+, ch_hmm\)/);
    expect(written).toContain("if (params.hmm) { ch_hmm = file(params.hmm) } else { ch_hmm = [] }");
  });
});
