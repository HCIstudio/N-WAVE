import { describe, expect, it } from "vitest";
import { catalogComponentsOf, componentDirs, processInterface, workflowInterface } from "./projectComponents";
import {
  carriedConfig,
  carriedConfigParts,
  laterNextflowVersion,
  plainValue,
  profileParameters,
  requiredNextflowVersion,
  withProjectConfig,
} from "./projectConfig";

const CONFIG = [
  "params {",
  "    input = null",
  "    outdir = 'results'",
  "}",
  "process {",
  "    cpus   = { 1 * task.attempt }",
  "    errorStrategy = { task.exitStatus in [143,137] ? 'retry' : 'finish' }",
  "    resourceLimits = [ cpus: 16, memory: '128.GB' ]",
  "    publishDir = [ path: { \"${params.outdir}/x\" } ]",
  "    ext.args = ''",
  "    withLabel:process_medium {",
  "        cpus   = { 6 * task.attempt }",
  "    }",
  "    withName:FASTQC {",
  "        ext.args = '--quiet'",
  "    }",
  "}",
  "env {",
  "    PYTHONNOUSERSITE = 1",
  "}",
  "process.shell = ['bash', '-euo', 'pipefail']",
  "plugins {",
  "    id 'nf-schema@2.5.1'",
  "}",
  "manifest {",
  "    name = 'nf-core/demo'",
  "    nextflowVersion = '!>=25.04.0'",
  "}",
  "executor { queueSize = 8 }",
].join("\n");

describe("what a project's config gives runs", () => {
  it("carries plugins, environment, shell and resources by label, not N-WAVE's own settings", () => {
    const carried = carriedConfig(CONFIG);
    expect(carried).toContain("id 'nf-schema@2.5.1'");
    expect(carried).toContain("PYTHONNOUSERSITE = 1");
    expect(carried).toContain("process.shell = ['bash', '-euo', 'pipefail']");
    expect(carried).toContain("withLabel:process_medium");
    expect(carried).toContain("cpus   = { 1 * task.attempt }");
    expect(carried).toContain("resourceLimits");
    for (const left of ["withName:FASTQC", "errorStrategy", "publishDir", "ext.args", "params {", "manifest", "executor"]) {
      expect(carried).not.toContain(left);
    }
    expect(carriedConfig("params { x = 1 }")).toBe("");
  });

  it("leaves out settings that call a function the config defines itself, and names them", () => {
    const parts = carriedConfigParts(
      [
        "process {",
        "    cpus = { check_max( 1 * task.attempt, 'cpus' ) }",
        "    withLabel:process_low {",
        "        cpus   = { check_max( 2 * task.attempt, 'cpus' ) }",
        "        time   = { 4.h * task.attempt }",
        "    }",
        "}",
        "env { A = 1 }",
        "def check_max(obj, type) {",
        "    return obj",
        "}",
      ].join("\n"),
    );
    expect(parts.text).not.toContain("check_max");
    expect(parts.text).toContain("withLabel:process_low {\n        time   = { 4.h * task.attempt }\n    }");
    expect(parts.text).toContain("env { A = 1 }");
    expect(parts.leftOut).toEqual(["process.cpus", "withLabel:process_low cpus"]);
  });

  it("reads the least Nextflow version the manifest asks for", () => {
    expect(requiredNextflowVersion(CONFIG)).toBe("25.04.0");
    expect(requiredNextflowVersion("manifest.nextflowVersion = '>=24.10.2'")).toBe("24.10.2");
    expect(requiredNextflowVersion("manifest { name = 'x' }")).toBeNull();
    expect(laterNextflowVersion("25.04.4", "25.10.4")).toBe("25.10.4");
    expect(laterNextflowVersion("25.04.4", "24.10.2")).toBe("25.04.4");
    expect(laterNextflowVersion("25.04.4", undefined)).toBe("25.04.4");
  });

  it("puts the carried config in front of N-WAVE's own, written so the script keeps it", () => {
    const script = withProjectConfig("workflow { }\n", "env {\n    A = '*/'\n}");
    expect(script.startsWith("/* N-WAVE_NEXTFLOW_CONFIG")).toBe(true);
    expect(script).toContain("A = '*\\/'");
    expect(script.endsWith("workflow { }\n")).toBe(true);
    expect(withProjectConfig("workflow { }\n", "")).toBe("workflow { }\n");
  });

  it("gives a parameter's value as a run takes it, or null for code", () => {
    const lookup = (name: string) => ({ outdir: "'results'", genome: "params.outdir" })[name];
    expect(plainValue("'a.csv'", lookup)).toEqual({ type: "text", value: "a.csv" });
    expect(plainValue("12", lookup)).toEqual({ type: "number", value: "12" });
    expect(plainValue("false", lookup)).toEqual({ type: "boolean", value: "false" });
    expect(plainValue("params.outdir + '/x'", lookup)).toEqual({ type: "text", value: "results/x" });
    expect(plainValue("params.genome", lookup)).toEqual({ type: "text", value: "results" });
    expect(plainValue("null", lookup)).toBeNull();
    expect(plainValue("\"${params.outdir}/x\"", lookup)).toBeNull();
    expect(plainValue("params.missing", lookup)).toBeNull();
  });

  it("lists a profile's parameters, from its body and the files it includes", () => {
    const files = {
      "nextflow.config": [
        "profiles {",
        "    docker { docker.enabled = true }",
        "    test      { includeConfig 'conf/test.config' }",
        "    small {",
        "        params.max_reads = 10",
        "        params { input = 'small.csv' }",
        "    }",
        "}",
      ].join("\n"),
      "conf/test.config": "params {\n    input = 'test.csv'\n    genome = 'R64-1-1'\n}\n",
    };
    expect(profileParameters(files, "test").map((p) => [p.name, p.value])).toEqual([
      ["input", "'test.csv'"],
      ["genome", "'R64-1-1'"],
    ]);
    expect(profileParameters(files, "small").map((p) => p.name).sort()).toEqual(["input", "max_reads"]);
    expect(profileParameters(files, "docker")).toEqual([]);
  });
});

describe("a project's own nf-core components", () => {
  it("finds their folders, not their tests", () => {
    expect([
      ...componentDirs([
        "modules/nf-core/fastqc/main.nf",
        "modules/nf-core/fastqc/tests/main.nf",
        "modules/nf-core/samtools/sort/main.nf",
        "subworkflows/nf-core/bam_stats_samtools/main.nf",
        "modules/local/x/main.nf",
      ]),
    ]).toEqual(["modules/nf-core/fastqc", "modules/nf-core/samtools/sort", "subworkflows/nf-core/bam_stats_samtools"]);
  });

  it("reads a process's inputs and outputs, a declaration over lines as one", () => {
    const text = [
      "process SAMTOOLS_INDEX {",
      "    label 'process_low'",
      "    input:",
      "    tuple val(meta), path(bam),",
      "        path(bai)",
      "    path fasta // 'genome.fa'",
      "",
      "    output:",
      "    tuple val(meta), path('*.bai'), optional: true, emit: bai",
      "    path 'versions.yml', emit: versions",
      "",
      "    script:",
      "    \"\"\"emit: nothing\"\"\"",
      "}",
    ].join("\n");
    expect(processInterface(text)).toEqual({ inputs: 2, emits: ["bai", "versions"] });
    expect(processInterface("workflow { }")).toBeNull();
  });

  it("reads a subworkflow's takes and emits", () => {
    const text = [
      "include { X } from '../x'",
      "workflow BAM_STATS {",
      "    take:",
      "    ch_bam // channel: [ meta, bam ]",
      "    ch_fasta",
      "    main:",
      "    X(ch_bam)",
      "    emit:",
      "    stats    = X.out.stats // channel",
      "    versions = X.out.versions",
      "}",
    ].join("\n");
    expect(workflowInterface(text)).toEqual({ takes: ["ch_bam", "ch_fasta"], emits: ["stats", "versions"] });
  });

  it("lists the folders nodes need from the catalog", () => {
    const nodes = [
      { data: { nfcoreCatalogDirs: ["modules/nf-core/a"] } },
      { data: { nfcoreCatalogDirs: ["modules/nf-core/a", "modules/nf-core/b"] } },
      { data: {} },
    ];
    expect(catalogComponentsOf(nodes)).toEqual(["modules/nf-core/a", "modules/nf-core/b"]);
  });
});
