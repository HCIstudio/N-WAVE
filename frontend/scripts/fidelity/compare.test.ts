import { describe, expect, it } from "vitest";
import { commonLength, compareWorkflows, differingFiles, isConfigDownloadFailure, median, normalizeCode, reachedWorkflowNames, similarity, workflowsOf } from "./compare";

const sub = `
workflow ALIGN {
    take:
    ch_reads // reads
    ch_index

    main:
    STAR(ch_reads, ch_index)
    ch_bam = STAR.out.bam

    emit:
    bam = ch_bam
    versions = STAR.out.versions
}
`;

const main = `
include { ALIGN } from './subworkflows/local/align'
include { FASTQC } from './modules/nf-core/fastqc/main'

workflow {
    ch_reads = channel.fromPath(params.reads)
    FASTQC(ch_reads)
    ALIGN(ch_reads, params.index)
}
`;

const project = {
  "main.nf": main,
  "subworkflows/local/align/main.nf": sub,
  "modules/nf-core/fastqc/main.nf": "process FASTQC { script: 'true' }\nworkflow UNUSED { main: FASTQC(1) }",
  "subworkflows/local/unused.nf": "workflow UNUSED_TOO { main: println 1 }",
};

describe("fidelity comparison", () => {
  it("reads each own workflow's takes, emits and statements", () => {
    const shapes = workflowsOf(project);
    const align = shapes.find((shape) => shape.name === "ALIGN");
    expect(align).toMatchObject({ file: "subworkflows/local/align/main.nf", takes: ["ch_reads", "ch_index"], emits: ["bam", "versions"] });
    expect(align?.statements).toEqual(["STAR(ch_reads, ch_index)", "ch_bam = STAR.out.bam"]);
    // nf-core components are not the project's own code.
    expect(shapes.some((shape) => shape.name === "UNUSED")).toBe(false);
  });

  it("normalizes comments and whitespace away", () => {
    expect(normalizeCode("a  =\n  b // why\n/* c */ d")).toBe("a = b d");
  });

  it("measures similarity as twice the common statements over both", () => {
    expect(commonLength(["a", "b", "c"], ["a", "c"])).toBe(2);
    expect(similarity(["a", "b", "c"], ["a", "c"])).toBeCloseTo(0.8);
    expect(similarity([], [])).toBe(1);
    expect(similarity(["a"], [])).toBe(0);
  });

  it("follows only relative includes from the main script", () => {
    expect([...reachedWorkflowNames(project, "main.nf")].sort()).toEqual(["ALIGN"]);
  });

  it("finds a project exported as written the same", () => {
    const results = compareWorkflows(project, project, { original: "main.nf", exported: "main.nf" });
    expect(results.map((result) => result.name).sort()).toEqual(["(entry)", "ALIGN"]);
    for (const result of results) expect(result).toMatchObject({ kept: true, sameFile: true, sameTakes: true, sameEmits: true, similarity: 1 });
  });

  it("tells a moved, reshaped workflow apart", () => {
    const exported = {
      "main.nf": main.replace("./subworkflows/local/align", "./subworkflows/local/align_x"),
      "subworkflows/local/align_x/main.nf": sub.replace("ch_index\n", "ch_star_index\n").replace("ch_bam = STAR.out.bam", "ch_aligned = STAR.out.bam"),
    };
    const align = compareWorkflows(project, exported, { original: "main.nf", exported: "main.nf" }).find((result) => result.name === "ALIGN");
    expect(align).toMatchObject({ kept: true, sameFile: false, sameTakes: false, sameEmits: true });
    expect(align?.similarity).toBeCloseTo(0.5);
    const gone = compareWorkflows(project, { "main.nf": main }, { original: "main.nf", exported: "main.nf" }).find((result) => result.name === "ALIGN");
    expect(gone).toMatchObject({ kept: false, similarity: 0 });
  });

  it("lists files that differ and takes medians", () => {
    expect(differingFiles({ a: "1", b: new TextEncoder().encode("2"), c: "3" }, { a: "1", b: "2", d: "4" })).toEqual(["c", "d"]);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe("a config file that couldn't be downloaded", () => {
  it("is told apart from a config that is wrong", () => {
    const failed = (what: string) => `ERROR ~ Unable to parse config file: '/out/nextflow.config'\n\n  ${what}\n`;
    expect(isConfigDownloadFailure(failed("Cannot read config file include: https://example.org/configs/pipeline.config"))).toBe(true);
    expect(isConfigDownloadFailure(failed("Cannot read config file include: /out/conf/base.config"))).toBe(false);
    expect(isConfigDownloadFailure(failed("Compile failed for sources FixedSetSources"))).toBe(false);
  });
});
