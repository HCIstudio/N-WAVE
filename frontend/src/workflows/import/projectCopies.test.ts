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

const fastqcNode = (fastqc: string) => {
  const read = projectWith(fastqc);
  const imported = importNextflowScript(read.source, {
    catalog: catalog as unknown as NfCoreCatalogForImport,
    files: read.files,
    path: read.path,
    config: read.config,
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
});
