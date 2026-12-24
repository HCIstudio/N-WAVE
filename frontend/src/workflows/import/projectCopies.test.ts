import { describe, expect, it } from "vitest";
import catalog from "../../registry/nfcore/catalog.json";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import { registerDynamicNodeDefinitions } from "../../registry/nodeDefinitions";
import { importNextflowScript, type NfCoreCatalogForImport } from "./importScript";
import { readProject } from "./readProject";

const FASTQC = (inputs: string) => `process FASTQC {
    label 'process_medium'
    input:
    ${inputs}

    output:
    tuple val(meta), path("*.html"), emit: html
    tuple val(meta), path("*.zip") , emit: zip
    path  "versions.yml"           , emit: versions

    script:
    """
    fastqc \${reads}
    """
}
`;

const projectWith = (fastqc: string) =>
  readProject({
    "p/main.nf": `include { FASTQC } from './modules/nf-core/fastqc/main'

workflow {
    FASTQC(channel.of([[id: 'a'], file('a.fq')]))
    FASTQC.out.html.view()
}
`,
    "p/modules/nf-core/fastqc/main.nf": fastqc,
    "p/modules/nf-core/fastqc/fastqc.diff": "a patch",
    "p/modules/local/unused/main.nf": "process UNUSED { script: 'true' }\n",
    "p/nextflow.config": "manifest { nextflowVersion = '!>=25.10.0' }\n",
  });

const fastqcNode = (fastqc: string, asWritten = false) => {
  const read = projectWith(fastqc);
  const imported = importNextflowScript(read.source, {
    catalog: catalog as unknown as NfCoreCatalogForImport,
    files: read.files,
    path: read.path,
    config: read.config,
    asWritten,
  });
  const node = imported.nodes.find((candidate) => candidate.data.label === "FASTQC");
  return { read, imported, data: node?.data as Record<string, unknown> };
};

describe("a project's own copies of nf-core components", () => {
  it("keeps them with the project, and the scripts nothing includes", () => {
    const { read } = fastqcNode(FASTQC("tuple val(meta), path(reads)"));
    expect(Object.keys(read.support).sort()).toEqual([
      "modules/local/unused/main.nf",
      "modules/nf-core/fastqc/fastqc.diff",
      "modules/nf-core/fastqc/main.nf",
      "nextflow.config",
    ]);
    expect(read.files["modules/nf-core/fastqc/main.nf"]).toContain("process FASTQC");
  });

  it("runs the project's copy when it takes the same inputs and has the outputs the workflow reads", () => {
    const { data, imported } = fastqcNode(FASTQC("tuple val(meta), path(reads)"));
    expect(data.nfcoreCopy).toBe("project");
    expect(data.nfcoreCatalogDirs).toBeUndefined();
    expect(imported.warnings.join("\n")).not.toContain("catalog version");
  });

  it("says that a copy the catalog's node doesn't fit still runs where the project runs as written", () => {
    const other = FASTQC("tuple val(meta), path(reads), path(adapters)\n    val mode");
    const catalogVersion = fastqcNode(other);
    expect(catalogVersion.data.nfcoreCopy).toBe("catalog");
    expect(catalogVersion.data.nfcoreAsWritten).toBeUndefined();
    expect(catalogVersion.imported.warnings.join("\n")).toContain("runs N-WAVE's catalog version");
    const asWritten = fastqcNode(other, true);
    expect(asWritten.data.nfcoreAsWritten).toBe(true);
    expect(asWritten.imported.warnings.join("\n")).not.toContain("catalog version");
  });

  it("runs the project's copy kept as a file of its own, and the export includes that file", () => {
    const read = readProject({
      "p/main.nf": `include { FASTQC } from './modules/nf-core/fastqc'

workflow {
    FASTQC(channel.of([[id: 'a'], file('a.fq')]))
    FASTQC.out.html.view()
}
`,
      "p/modules/nf-core/fastqc.nf": FASTQC("tuple val(meta), path(reads)"),
    });
    const imported = importNextflowScript(read.source, { catalog: catalog as unknown as NfCoreCatalogForImport, files: read.files, path: read.path });
    const data = imported.nodes.find((candidate) => candidate.data.label === "FASTQC")?.data as Record<string, unknown>;
    expect(data.nfcoreCopy).toBe("project");
    registerDynamicNodeDefinitions(imported.definitions);
    expect(generateNextflowScript(imported.nodes, imported.edges, "wf", "results")).toContain("include { FASTQC } from './modules/nf-core/fastqc'\n");
  });

  it("runs an older copy that takes the catalog's first inputs only, and calls it with those", () => {
    const takes = ["input_workflow", "validate_params", "parameters_schema", "help", "help_full", "show_hidden", "before_text", "after_text", "command"];
    const read = readProject({
      "p/main.nf": `include { UTILS_NFSCHEMA_PLUGIN } from './subworkflows/nf-core/utils_nfschema_plugin'

workflow {
    UTILS_NFSCHEMA_PLUGIN(workflow, true, null, false, false, false, '', '', 'nextflow run')
}
`,
      "p/subworkflows/nf-core/utils_nfschema_plugin/main.nf": `workflow UTILS_NFSCHEMA_PLUGIN {
    take:
    ${takes.join("\n    ")}

    main:
    log.info(command)

    emit:
    dummy_emit = true
}
`,
    });
    const imported = importNextflowScript(read.source, { catalog: catalog as unknown as NfCoreCatalogForImport, files: read.files, path: read.path });
    const data = imported.nodes.find((candidate) => candidate.data.label === "UTILS_NFSCHEMA_PLUGIN")?.data as Record<string, unknown>;
    expect(data.nfcoreCopy).toBe("project");
    registerDynamicNodeDefinitions(imported.definitions);
    const call = generateNextflowScript(imported.nodes, imported.edges, "wf", "results").match(/UTILS_NFSCHEMA_PLUGIN\(([^\n]*)\)\n/)?.[1] ?? "";
    expect(call.split(",")).toHaveLength(takes.length);
  });

  it("runs the catalog's version of a copy that includes a component which runs the catalog's", () => {
    const read = readProject({
      "p/main.nf": `include { SAMTOOLS_STATS } from './modules/nf-core/samtools/stats/main'
include { BAM_STATS_SAMTOOLS } from './subworkflows/nf-core/bam_stats_samtools/main'

workflow {
    ch_bam = channel.of([[id: 'a'], file('a.bam'), file('a.bam.bai')])
    ch_fasta_fai = channel.of([[id: 'g'], file('g.fa'), file('g.fa.fai')])
    SAMTOOLS_STATS(ch_bam, ch_fasta_fai)
    BAM_STATS_SAMTOOLS(ch_bam, ch_fasta_fai)
    BAM_STATS_SAMTOOLS.out.stats.view()
    ch_versions = channel.empty().mix(BAM_STATS_SAMTOOLS.out.versions)
    ch_versions.view()
}
`,
      // Its own copy of the module takes other inputs: the step runs the catalog's.
      "p/modules/nf-core/samtools/stats/main.nf": `process SAMTOOLS_STATS {
    input:
    tuple val(meta), path(input)
    output:
    tuple val(meta), path("*.stats"), emit: stats
    script:
    "samtools stats $input"
}
`,
      "p/subworkflows/nf-core/bam_stats_samtools/main.nf": `include { SAMTOOLS_STATS } from '../../../modules/nf-core/samtools/stats/main'

workflow BAM_STATS_SAMTOOLS {
    take:
    ch_bam_bai
    ch_fasta_fai

    main:
    SAMTOOLS_STATS(ch_bam_bai, ch_fasta_fai)

    emit:
    stats    = SAMTOOLS_STATS.out.stats
    flagstat = SAMTOOLS_STATS.out.stats
    idxstats = SAMTOOLS_STATS.out.stats
}
`,
    });
    const imported = importNextflowScript(read.source, { catalog: catalog as unknown as NfCoreCatalogForImport, files: read.files, path: read.path });
    const copyOf = (label: string) => (imported.nodes.find((candidate) => candidate.data.label === label)?.data as Record<string, unknown> | undefined)?.nfcoreCopy;
    expect(copyOf("SAMTOOLS_STATS")).toBe("catalog");
    expect(copyOf("BAM_STATS_SAMTOOLS")).toBe("catalog");
    // The catalog's version gives its versions to the topic: the code's `.out.versions` reads none.
    registerDynamicNodeDefinitions(imported.definitions);
    const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(script).not.toContain("BAM_STATS_SAMTOOLS.out.versions");
    expect(script).toMatch(/channel\.empty\(\)\.mix\(channel\.empty\(\)\)/);
  });

  it("runs the catalog's version when the project's copy is no process at all", () => {
    const { data, imported } = fastqcNode("// not a module\n");
    expect(data.nfcoreCopy).toBe("catalog");
    expect(data.nfcoreCatalogDirs).toEqual(["modules/nf-core/fastqc"]);
    expect(imported.warnings.join("\n")).not.toContain("catalog version");
  });

  it("runs the catalog's version when the project's copy takes other inputs, and says so", () => {
    const { data, imported } = fastqcNode(FASTQC("tuple val(meta), path(reads)\n    path adapters"));
    expect(data.nfcoreCopy).toBe("catalog");
    expect(data.nfcoreCatalogDirs).toEqual(["modules/nf-core/fastqc"]);
    expect(imported.warnings.join("\n")).toContain("The nf-core step FASTQC runs N-WAVE's catalog version");
  });

  it("runs the project's copy, as written, when the code calls it with its own inputs and reads its own outputs", () => {
    const read = readProject({
      "p/main.nf": `include { BAM_MARKDUPLICATES_PICARD } from './subworkflows/nf-core/bam_markduplicates_picard/main'

workflow {
    ch_bam = channel.of([[id: 'a'], file('a.bam')])
    BAM_MARKDUPLICATES_PICARD(ch_bam, channel.value(file('g.fa')), channel.value(file('g.fa.fai')))
    ch_bam_bai = BAM_MARKDUPLICATES_PICARD.out.bam.join(BAM_MARKDUPLICATES_PICARD.out.bai, by: [0])
    ch_bam_bai.view()
}
`,
      // An older copy: three inputs where the catalog's takes two, and `bai` where it has `index`.
      "p/subworkflows/nf-core/bam_markduplicates_picard/main.nf": `include { PICARD_MARKDUPLICATES } from '../../../modules/nf-core/picard/markduplicates/main'
include { SAMTOOLS_INDEX } from '../../../modules/nf-core/samtools/index/main'

workflow BAM_MARKDUPLICATES_PICARD {
    take:
    ch_bam
    ch_fasta
    ch_fai

    main:
    PICARD_MARKDUPLICATES(ch_bam, ch_fasta, ch_fai)
    SAMTOOLS_INDEX(PICARD_MARKDUPLICATES.out.bam)

    emit:
    bam = PICARD_MARKDUPLICATES.out.bam
    bai = SAMTOOLS_INDEX.out.bai
}
`,
    });
    const imported = importNextflowScript(read.source, { catalog: catalog as unknown as NfCoreCatalogForImport, files: read.files, path: read.path });
    const data = imported.nodes.find((candidate) => candidate.data.label === "BAM_MARKDUPLICATES_PICARD")?.data as Record<string, unknown> | undefined;
    expect(data?.nfcoreCopy).toBeUndefined();
    expect(imported.warnings.join("\n")).not.toContain("BAM_MARKDUPLICATES_PICARD runs N-WAVE's catalog version");
    registerDynamicNodeDefinitions(imported.definitions);
    const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(script).toContain("bai = SAMTOOLS_INDEX.out.bai");
    expect(script).toMatch(/\n {4}BAM_MARKDUPLICATES_PICARD\(ch_bam, \w+, \w+\)\n/);
    expect(script).toContain("BAM_MARKDUPLICATES_PICARD.out.bam.join(BAM_MARKDUPLICATES_PICARD.out.bai, by: [0])");
  });

  it("runs the project's copy of a module whose output the code reads, where the catalog's has none of that name", () => {
    const read = readProject({
      "p/main.nf": `include { FASTQC } from './modules/nf-core/fastqc/main'

workflow {
    FASTQC(channel.of([[id: 'a'], file('a.fq')]))
    FASTQC.out.summary.view()
}
`,
      "p/modules/nf-core/fastqc/main.nf": FASTQC("tuple val(meta), path(reads)").replace(
        '    path  "versions.yml"',
        '    tuple val(meta), path("*.txt") , emit: summary\n    path  "versions.yml"',
      ),
    });
    const imported = importNextflowScript(read.source, { catalog: catalog as unknown as NfCoreCatalogForImport, files: read.files, path: read.path });
    const data = imported.nodes.find((candidate) => candidate.data.label === "FASTQC")?.data as Record<string, unknown> | undefined;
    expect(data?.nfcoreCopy).toBeUndefined();
    registerDynamicNodeDefinitions(imported.definitions);
    const script = generateNextflowScript(imported.nodes, imported.edges, "wf", "results");
    expect(script).toContain("emit: summary");
    expect(script).toMatch(/FASTQC\.out\.summary/);
  });
});
