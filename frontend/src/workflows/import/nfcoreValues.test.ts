import { describe, expect, it } from "vitest";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import catalog from "../../registry/nfcore/catalog.json";
import { registerDynamicNodeDefinitions } from "../../registry/nodeDefinitions";
import { importNextflowScript } from "./importScript";

const script = (skip: string, before = "") => `include { FAA_SEQFU_SEQKIT } from './subworkflows/nf-core/faa_seqfu_seqkit/main'

params.fasta = 'proteins.faa'
params.skip_qc = false

workflow {
    ch_fasta = channel.fromPath(params.fasta).map { f -> [[id: f.baseName], f] }
${before}    FAA_SEQFU_SEQKIT(ch_fasta, ${skip})
}
`;

const roundTrip = (skip: string, before = "") => {
  const imported = importNextflowScript(script(skip, before), { catalog: catalog as never });
  registerDynamicNodeDefinitions(imported.definitions);
  const step = imported.nodes.find((node) => node.data.label === "FAA_SEQFU_SEQKIT");
  return { step, written: generateNextflowScript(imported.nodes, imported.edges, "wf", "results") };
};

describe("an nf-core subworkflow's value set by code", () => {
  it("is written back as the code, not as its type's value", () => {
    const { step, written } = roundTrip("params.skip_qc || !params.fasta");
    expect(step?.data.nfcoreExpressions).toEqual(["skip_preprocessing"]);
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, params\.skip_qc \|\| !params\.fasta\)/);
  });

  it("reads a variable of the workflow when one node makes it", () => {
    const { step, written } = roundTrip("skip_it", "    skip_it = params.skip_qc && params.fasta\n");
    expect(step?.data.nfcoreExpressions).toEqual(["skip_preprocessing"]);
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, skip_it\)/);
  });

  it("reads a variable the workflow's code declares with def", () => {
    const { step, written } = roundTrip("skip_it", "    println 'checking'\n    def Boolean skip_it = params.skip_qc\n");
    expect(step?.data.nfcoreExpressions).toEqual(["skip_preprocessing"]);
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, skip_it\)/);
  });

  it("stays a setting when it reads a variable the workflow doesn't make (nothing undefined is written)", () => {
    const { step, written } = roundTrip("nowhere_defined");
    expect(step?.data.nfcoreExpressions).toBeUndefined();
    expect(written).not.toMatch(/FAA_SEQFU_SEQKIT\(.*, nowhere_defined\)/);
  });

  it("is connected to the one node that makes it when another workflow reads it (passed down as a take)", () => {
    const text = [
      "include { FAA_SEQFU_SEQKIT } from './subworkflows/nf-core/faa_seqfu_seqkit/main'",
      "",
      "workflow CALL {",
      "    take:",
      "    ch_fasta",
      "    skip_it",
      "    main:",
      "    FAA_SEQFU_SEQKIT(ch_fasta, skip_it)",
      "}",
      "",
      "workflow {",
      "    ch_fasta = channel.fromPath(params.fasta).map { f -> [[id: f.baseName], f] }",
      "    def skip_it = params.skip_qc && params.fasta",
      "    CALL(ch_fasta, skip_it)",
      "}",
    ].join("\n");
    const imported = importNextflowScript(text, { catalog: catalog as never, groupSubworkflows: true });
    registerDynamicNodeDefinitions(imported.definitions);
    const step = imported.nodes.find((node) => node.data.label === "FAA_SEQFU_SEQKIT");
    const into = imported.edges.find((edge) => edge.target === step?.id && edge.targetHandle === "skip_preprocessing");
    expect(into?.sourceHandle).toBe("skip_it");
    expect(imported.warnings).toEqual([]);
    const written = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(written).toMatch(/def skip_it = params\.skip_qc && params\.fasta/);
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\([^)]*, \w+\)/);
  });

  it("is a value again when written as one", () => {
    const { step, written } = roundTrip("true");
    expect(step?.data.nfcoreExpressions).toBeUndefined();
    expect(written).toMatch(/FAA_SEQFU_SEQKIT\(.*, true\)/);
  });
});

describe("an nf-core module's value given as a channel", () => {
  const macs = (setGsize: string) => `include { MACS3_CALLPEAK } from './modules/nf-core/macs3/callpeak/main'

params.bams = 'bams.csv'
params.gsize = ''

process GSIZE {
    output:
    stdout
    script:
    "echo 2.7e9"
}

workflow {
    ch_bams = channel.fromPath(params.bams).map { f -> [[id: f.baseName], f, []] }
${setGsize}
    MACS3_CALLPEAK(ch_bams, ch_gsize)
}
`;
  const imported = (setGsize: string) => {
    const result = importNextflowScript(macs(setGsize), { catalog: catalog as never });
    registerDynamicNodeDefinitions(result.definitions);
    const step = result.nodes.find((node) => node.data.label === "MACS3_CALLPEAK");
    return { ...result, step, written: generateNextflowScript(result.nodes, result.edges, "wf", "results") };
  };

  it("is connected when an if/else sets it from several places: the step reads either", () => {
    const { step, edges, written } = imported(
      ["    ch_gsize = channel.value(params.gsize)", "    if (!params.gsize) {", "        GSIZE()", "        ch_gsize = GSIZE.out", "    }"].join("\n"),
    );
    expect(edges.some((edge) => edge.target === step?.id && edge.targetHandle === "macs3_gsize")).toBe(true);
    expect(step?.data.inputs?.map((input) => input.name)).toContain("macs3_gsize");
    expect(written).not.toContain("'ch_gsize'");
    expect(written).toMatch(/MACS3_CALLPEAK\([^,]+, (ch_gsize\w*)\)/);
  });

  it("is connected when it is one output of a channel split in code (`ch.small`, from a branch)", () => {
    const script = macs(["    GSIZE()", "    ch_sizes = GSIZE.out.branch { size ->", "        small: size.size() < 4", "        big: true", "    }"].join("\n")).replace(
      "MACS3_CALLPEAK(ch_bams, ch_gsize)",
      "MACS3_CALLPEAK(ch_bams, ch_sizes.small)",
    );
    const result = importNextflowScript(script, { catalog: catalog as never });
    registerDynamicNodeDefinitions(result.definitions);
    const step = result.nodes.find((node) => node.data.label === "MACS3_CALLPEAK");
    expect(result.edges.some((edge) => edge.target === step?.id && edge.targetHandle === "macs3_gsize")).toBe(true);
    expect(step?.data.nfcoreExpressions ?? []).not.toContain("macs3_gsize");
    expect(generateNextflowScript(result.nodes, result.edges, "wf", "results")).toContain("ch_sizes.small");
  });

  it("is connected to the code an arm sets it by (`a.mix(b).collect()`) when the step is in that arm", () => {
    const script = macs(["    if (params.call) {", "        GSIZE()", "        ch_gsize = GSIZE.out.mix(ch_bams).collect()", "        MACS3_CALLPEAK(ch_bams, ch_gsize)", "    }"].join("\n")).replace(
      "\n    MACS3_CALLPEAK(ch_bams, ch_gsize)\n}",
      "\n}",
    );
    const result = importNextflowScript(script, { catalog: catalog as never });
    registerDynamicNodeDefinitions(result.definitions);
    const step = result.nodes.find((node) => node.data.label === "MACS3_CALLPEAK");
    const into = result.edges.find((edge) => edge.target === step?.id && edge.targetHandle === "macs3_gsize");
    const code = result.nodes.find((node) => node.id === into?.source);
    expect(String(code?.data.channelOperatorCode)).toContain(".collect()");
    expect(result.warnings.filter((warning) => warning.includes("macs3_gsize"))).toEqual([]);
    expect(generateNextflowScript(result.nodes, result.edges, "wf", "results")).toMatch(/GSIZE\.out\.mix\(ch_bams\)\.collect\(\)/);
  });

  it("stays a setting, with a note, when the channel was changed on its way (`.collect()`)", () => {
    const { step, edges, warnings } = imported(
      ["    ch_gsize = channel.value(params.gsize)", "    if (!params.gsize) {", "        GSIZE()", "        ch_gsize = GSIZE.out.mix(ch_bams).collect()", "    }"].join("\n"),
    );
    expect(edges.some((edge) => edge.target === step?.id && edge.targetHandle === "macs3_gsize")).toBe(false);
    expect(warnings.some((warning) => warning.includes("MACS3_CALLPEAK's setting macs3_gsize"))).toBe(true);
  });
});

describe("an nf-core module whose input is a tuple of values (`tuple val(meta), val(name), val(accession)`)", () => {
  const text = [
    "include { PRIDEPY_DOWNLOADFILE } from './modules/nf-core/pridepy/downloadfile/main'",
    "",
    "workflow {",
    "    ch_files = channel.fromPath(params.files).splitCsv().map { row -> [[id: row[0]], row[1], row[0]] }",
    "    PRIDEPY_DOWNLOADFILE(ch_files)",
    "    PRIDEPY_DOWNLOADFILE.out.file.view()",
    "}",
    "",
  ].join("\n");

  it("is connected to the channel the call gives it whole, and written back as that channel", () => {
    const imported = importNextflowScript(text, { catalog: catalog as never });
    registerDynamicNodeDefinitions(imported.definitions);
    const step = imported.nodes.find((node) => node.data.label === "PRIDEPY_DOWNLOADFILE");
    expect(imported.edges.some((edge) => edge.target === step?.id)).toBe(true);
    const written = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(written).toMatch(/PRIDEPY_DOWNLOADFILE\(\s*ch_files\s*\)/);
    expect(written).not.toMatch(/\[\s*\[:\],\s*ch_files/);
  });
});
