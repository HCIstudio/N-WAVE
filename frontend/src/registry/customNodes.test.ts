import { describe, expect, it } from "vitest";
import { helperFunctionsFor } from "../generators/core/helpers";
import { makeNode } from "../test/nodes";
import {
  createStoredCustomNode,
  parseCustomNodeSource,
  registerCustomNodes,
} from "./customNodes";
import { getNodeCode } from "./nodeCode";

const source = [
  "process TRIM_READS {",
  "  input:",
  "  tuple val(meta), path(reads)",
  "  output:",
  "  tuple val(meta), path('*.fq.gz'), emit: reads",
  "  script:",
  '  """',
  "  trim ${reads}",
  '  """',
  "}",
].join("\n");

describe("custom node tuple inputs", () => {
  it("take their files through a top-level helper (strict syntax)", () => {
    const parsed = parseCustomNodeSource(source);
    const trimReads = createStoredCustomNode(
      { label: "Trim reads", description: "", icon: "Code", source },
      parsed,
      { inputs: parsed.inputs, outputs: parsed.outputs },
    );
    registerCustomNodes([trimReads]);

    const snippet = getNodeCode(makeNode(trimReads.id))?.workflowSnippet ?? "";
    expect(snippet).toContain("def firstPath = nwaveLastOf(");
    expect(snippet).toContain("tuple(meta, nwaveLastOf(");
    // A closure called like a function isn't valid strict syntax.
    expect(snippet).not.toMatch(/def \w+ = \{ item ->/);
    expect(helperFunctionsFor(snippet).join("\n")).toContain(
      "def nwaveLastOf(item) {",
    );
  });

  it("skip malformed stored arguments instead of crashing", () => {
    const parsed = parseCustomNodeSource(source);
    const node = createStoredCustomNode(
      { label: "Trim reads", description: "", icon: "Code", source },
      parsed,
      { inputs: parsed.inputs, outputs: parsed.outputs },
    );
    registerCustomNodes([node]);
    const expected = getNodeCode(makeNode(node.id));
    const broken = {
      ...node,
      arguments: [
        null,
        { kind: "tuple", name: "x" },
        ...node.arguments,
      ] as unknown as typeof node.arguments,
    };
    registerCustomNodes([broken]);
    expect(getNodeCode(makeNode(node.id))).toEqual(expected);
  });
});

describe("custom node settings", () => {
  it("use their default on copies placed before the setting was added", () => {
    const v1 = parseCustomNodeSource(source);
    const placed = createStoredCustomNode(
      { label: "Count lines", description: "", icon: "Code", source },
      v1,
      { inputs: v1.inputs, outputs: v1.outputs },
    );
    registerCustomNodes([placed]);
    // A copy saved in another workflow, before the edit below.
    const saved = makeNode(placed.id);

    const withSetting = source.replace("tuple val(meta), path(reads)", "tuple val(meta), path(reads)\n  val max_lines");
    const v2 = parseCustomNodeSource(withSetting);
    registerCustomNodes([
      {
        ...createStoredCustomNode(
          { label: "Count lines", description: "", icon: "Code", source: withSetting },
          v2,
          { inputs: v2.inputs, outputs: v2.outputs },
        ),
        // Editing keeps the node's id and process.
        id: placed.id,
        processType: placed.processType,
      },
    ]);
    const snippet = getNodeCode(saved)?.workflowSnippet ?? "";
    // Not 0 (an empty value as an integer).
    expect(snippet).toMatch(/, 20\)\n/);
  });
});


describe("reading a process's inputs and outputs", () => {
  it("reads sections written on one line with their label", () => {
    const parsed = parseCustomNodeSource("process FOO {\n  input: path x\n  output: path 'y.txt'\n  script:\n  'touch y.txt'\n}");
    expect(parsed.inputs.map((input) => input.name)).toEqual(["x"]);
    expect(parsed.outputs.map((output) => output.name)).toEqual(["out"]);
  });

  it("keeps every unnamed output, read by position, and makes none up", () => {
    const parsed = parseCustomNodeSource(
      "process TWO {\n  input:\n  each n\n  env TOKEN\n  output:\n  path 'a'\n  stdout\n  script:\n  'touch a'\n}",
    );
    expect(parsed.outputs.map((output) => output.name)).toEqual(["out", "out_1"]);
    expect(parsed.arguments.map((argument) => [argument.name, argument.kind])).toEqual([
      ["n", "path"],
      ["TOKEN", "val"],
    ]);
    expect(parseCustomNodeSource("process NONE {\n  script:\n  'echo hi'\n}").outputs).toEqual([]);
  });

  it("reads typed tuple inputs (Nextflow 26) and typed outputs", () => {
    const parsed = parseCustomNodeSource(
      [
        "process FORMAT_FASTA {",
        "    input:",
        "    tuple(meta2: Map, fasta: Path)",
        "    species: String",
        "",
        "    output:",
        "    formatted_fasta = tuple(meta2, file('*_idx.fa'))",
        "    versions        = tuple(task.process, 'fastx_toolkit', '0.0.14')",
        "",
        "    script:",
        '    """',
        "    fasta_formatter -i $fasta",
        '    """',
        "}",
      ].join("\n"),
    );
    expect(parsed.arguments.map((argument) => [argument.name, argument.kind, argument.fields.map((field) => `${field.kind} ${field.name}`)])).toEqual([
      ["fasta", "tuple", ["val meta2", "path fasta"]],
      ["species", "val", ["val species"]],
    ]);
    expect(parsed.outputs.map((output) => output.name)).toEqual(["formatted_fasta", "versions"]);
  });
});

describe("tuple output fields", () => {
  it("names each part of a tuple output, for code that takes its items apart", () => {
    const parsed = parseCustomNodeSource(`process P {
  input:
  path x
  output:
  tuple val(id), path("*.tif"), emit: tifs
  tuple val(meta), path(bam), env('SAMPLE'), stdout, emit: bams
  tuple val(id), path('a/*.tif'), path("*.tif"), optional: true, emit: twice
  path 'y.txt', emit: y
  script:
  'x'
}`);
    expect(parsed.outputs.map((output) => [output.name, output.fields])).toEqual([
      ["tifs", ["id", "tif"]],
      ["bams", ["meta", "bam", "sample", "stdout"]],
      ["twice", ["id", "tif", "part_3"]],
      ["y", undefined],
    ]);
  });
});
