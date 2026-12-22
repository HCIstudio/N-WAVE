import { describe, expect, it } from "vitest";
import catalog from "../../registry/nfcore/catalog.json";
import { importNextflowScript, type NfCoreCatalogForImport } from "./importScript";
import { readProject } from "./readProject";

// A project as nf-core lays one out: a subworkflow of its own calls an nf-core
// module, and the step settings are in a file nextflow.config includes.
const project = (modules: string) =>
  readProject({
    "p/main.nf": `include { QC } from './subworkflows/local/qc'

workflow {
    QC(channel.of([[id: 'a'], file('a.fq')]))
}
`,
    "p/subworkflows/local/qc/main.nf": `include { FASTQC } from '../../../modules/nf-core/fastqc/main'

workflow QC {
    take:
    reads

    main:
    FASTQC(reads)

    emit:
    html = FASTQC.out.html
}
`,
    "p/nextflow.config": "params { outdir = 'results' }\nincludeConfig 'conf/modules.config'\n",
    "p/conf/modules.config": modules,
  });

const fastqcOf = (modules: string, configAsWritten = false) => {
  const read = project(modules);
  const imported = importNextflowScript(read.source, {
    catalog: catalog as unknown as NfCoreCatalogForImport,
    files: read.files,
    path: read.path,
    config: read.config,
    configAsWritten,
  });
  const node = imported.nodes.find((entry) => String(entry.data.label ?? "").includes("FASTQC") || entry.id.includes("fastqc"));
  return { data: (node?.data ?? {}) as Record<string, unknown>, warnings: imported.warnings };
};

describe("the step settings of a project's config", () => {
  it("come from a file nextflow.config includes, by a selector that matches the call path", () => {
    const { data } = fastqcOf(`process {
    withName: '.*:FASTQC' {
        ext.args = '--quiet'
        ext.prefix = { "\${meta.id}_qc" }
        cpus = 3
        publishDir = [ path: { "\${params.outdir}/fastqc" }, mode: 'copy' ]
    }
}
`);
    expect(data.nfcoreExtArgs).toBe("--quiet");
    expect(data.nfcoreExtPrefix).toBe("${meta.id}_qc");
    expect(data.cpus).toBe(3);
    expect(data.nfcorePublish).toBe(true);
  });

  it("take the last of several selectors that match, as Nextflow does", () => {
    const { data } = fastqcOf(`process {
    withName: 'FASTQC' { ext.args = '--first' }
    withName: 'QC:FASTQC|OTHER' { ext.args = '--second' }
}
`);
    expect(data.nfcoreExtArgs).toBe("--second");
  });

  it("leave out an expression the node can't hold, and say so; a publishDir switched off publishes nothing", () => {
    const { data, warnings } = fastqcOf(`process {
    withName: 'FASTQC' {
        ext.args = { [ '--quiet', params.extra ? '--extra' : '' ].join(' ').trim() }
        memory = { 6.GB * task.attempt }
        publishDir = [ enabled: false ]
    }
}
`);
    expect(data.nfcoreExtArgs).toBeUndefined();
    expect(data.memory).toBeUndefined();
    expect(data.nfcorePublish).toBe(false);
    expect(data.projectConfigSettings).toBeUndefined();
    expect(warnings.some((warning) => warning.startsWith("2 step settings of the project's config"))).toBe(true);
  });

  it("the node can't hold are shown on it as written when the project keeps its config, without a note", () => {
    const { data, warnings } = fastqcOf(
      `process {
    withName: 'FASTQC' {
        ext.args = { params.extra ? '--extra' : '' }
        memory = { 6.GB * task.attempt }
        cpus = 2
    }
}
`,
      true,
    );
    expect(data.projectConfigSettings).toEqual(["ext.args = { params.extra ? '--extra' : '' }", "memory = { 6.GB * task.attempt }"]);
    expect(data.cpus).toBe(2);
    expect(warnings.some((warning) => warning.includes("step settings of the project's config"))).toBe(false);
  });

  it("leave out arguments that read a parameter the workflow doesn't set", () => {
    const { data } = fastqcOf(`process {
    withName: 'FASTQC' { ext.args = { "--kmers \${params.kmers}" } }
}
`);
    expect(data.nfcoreExtArgs).toBeUndefined();
  });

  it("don't come from a profile's config or one chosen by a condition", () => {
    const read = readProject({
      "p/main.nf": "workflow {\n}",
      "p/nextflow.config": "profiles { test { includeConfig 'conf/test.config' } }\nincludeConfig params.x ? 'conf/a.config' : 'conf/b.config'\n",
      "p/conf/test.config": "process { withName: 'FASTQC' { ext.args = '--test' } }",
      "p/conf/a.config": "process { withName: 'FASTQC' { ext.args = '--a' } }",
      "p/conf/b.config": "process { withName: 'FASTQC' { ext.args = '--b' } }",
    });
    expect(read.config).not.toContain("ext.args");
  });
});
