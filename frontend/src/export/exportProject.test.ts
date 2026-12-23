import { withProjectConfig } from "../project/projectConfig";
import { strFromU8, unzipSync } from "fflate";
import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../components/nodes/BaseNode";
// Load the registry first, as the app does (api/nfcore imports the adapters).
import "../registry/nodeDefinitions";
import {
  buildProjectFiles,
  extractNextflowConfig,
  getReferencedNfCoreModules,
  getReferencedNfCoreSubworkflows,
  toProjectName,
  zipProject,
} from "./exportProject";
import { collectInputFiles } from "./exportWorkflow";

const script = `// Workflow Script for qc
nextflow.enable.dsl = 2

params.outdir = 'results'
params.inputdir = "./inputs"

include { FASTQC as FASTQC_N1 } from './modules/nf-core/fastqc/main'
include { MULTIQC as MULTIQC_N2 } from './modules/nf-core/multiqc/main'

/* N-WAVE_NEXTFLOW_CONFIG
process {
  withName: 'FASTQC_N1' {
    ext.args = '--quiet'
  }
}
*/

workflow {
    FASTQC_N1(ch_reads)
}
`;

const moduleFiles = {
  fastqc: { "main.nf": "process FASTQC {}", "meta.yml": "name: fastqc" },
  multiqc: {
    "main.nf": "process MULTIQC {}",
    "templates/report.py": "print()",
    "../escape.txt": "x",
  },
};

describe("extractNextflowConfig", () => {
  it("moves the embedded config out of the script", () => {
    const { script: cleaned, config } = extractNextflowConfig(script);
    expect(cleaned).not.toContain("N-WAVE_NEXTFLOW_CONFIG");
    expect(cleaned).toContain("workflow {");
    expect(config).toBe(
      "process {\n  withName: 'FASTQC_N1' {\n    ext.args = '--quiet'\n  }\n}",
    );
  });
});

describe("extractNextflowConfig with */ in a value", () => {
  it("restores the escaped */ and still reads unescaped blocks", () => {
    const { script: cleaned, config } = extractNextflowConfig(
      [
        "/* N-WAVE_NEXTFLOW_CONFIG",
        "params {",
        String.raw`  reads = 'data/*\/R1.fastq'`,
        "}",
        "*/",
        "/* N-WAVE_NEXTFLOW_CONFIG params.y = 3 */",
        "workflow {}",
      ].join("\n"),
    );
    expect(config).toBe("params {\n  reads = 'data/*/R1.fastq'\n}\n\nparams.y = 3");
    expect(cleaned.trim()).toBe("workflow {}");
  });
});

describe("getReferencedNfCoreModules", () => {
  it("lists included modules by path", () => {
    expect(getReferencedNfCoreModules(script)).toEqual(["fastqc", "multiqc"]);
    expect(
      getReferencedNfCoreModules(
        "include { X } from './modules/nf-core/star/align/main'\ninclude { Y } from './modules/nf-core/../etc/main'",
      ),
    ).toEqual(["star/align"]);
  });
});

describe("buildProjectFiles", () => {
  const files = buildProjectFiles({
    workflowName: "QC run",
    script,
    inputFiles: [
      { name: "sample.txt", content: "hello" },
      { name: "reads.fastq.gz" },
    ],
    moduleFiles,
  });

  it("contains the script, config, modules, inputs and README", () => {
    expect(Object.keys(files).sort()).toEqual([
      "README.md",
      "inputs/sample.txt",
      "main.nf",
      "modules/nf-core/fastqc/main.nf",
      "modules/nf-core/fastqc/meta.yml",
      "modules/nf-core/multiqc/main.nf",
      "modules/nf-core/multiqc/templates/report.py",
      "nextflow.config",
    ]);
    expect(files["main.nf"]).toContain(
      "include { FASTQC as FASTQC_N1 } from './modules/nf-core/fastqc/main'",
    );
    expect(files["inputs/sample.txt"]).toBe("hello");
  });

  it("writes an imported project's other files back, below the files N-WAVE generates", () => {
    const withKept = buildProjectFiles({
      workflowName: "QC run",
      script,
      inputFiles: [],
      moduleFiles,
      projectFiles: {
        "lib/WorkflowMain.groovy": "class WorkflowMain {}",
        "bin/check.py": new Uint8Array([0x23, 0x21]),
        "assets/schema_input.json": "{}",
        "README.md": "the project's own readme",
        "../outside.txt": "x",
      },
    });
    expect(withKept["lib/WorkflowMain.groovy"]).toBe("class WorkflowMain {}");
    expect(withKept["bin/check.py"]).toEqual(new Uint8Array([0x23, 0x21]));
    expect(withKept["assets/schema_input.json"]).toBe("{}");
    expect(withKept["README.md"]).not.toBe("the project's own readme");
    expect(withKept["main.nf"]).toContain("workflow {");
    expect(Object.keys(withKept)).not.toContain("../outside.txt");
  });

  it("writes the project's own nf-core components, but those the nodes need from the catalog", () => {
    const own = buildProjectFiles({
      workflowName: "QC run",
      script,
      inputFiles: [],
      moduleFiles,
      projectFiles: {
        "modules/nf-core/fastqc/main.nf": "process FASTQC { /* pinned */ }",
        "modules/nf-core/fastqc/fastqc.diff": "a patch",
        "modules/nf-core/multiqc/main.nf": "process MULTIQC { /* pinned */ }",
        "modules/nf-core/multiqc/environment.yml": "the project's",
      },
      catalogComponents: ["modules/nf-core/multiqc"],
    });
    expect(own["modules/nf-core/fastqc/main.nf"]).toBe("process FASTQC { /* pinned */ }");
    expect(own["modules/nf-core/fastqc/fastqc.diff"]).toBe("a patch");
    expect(own["modules/nf-core/fastqc/meta.yml"]).toBeUndefined();
    expect(own["modules/nf-core/multiqc/main.nf"]).toBe("process MULTIQC {}");
    expect(own["modules/nf-core/multiqc/templates/report.py"]).toBe("print()");
    expect(own["modules/nf-core/multiqc/environment.yml"]).toBeUndefined();
  });

  it("carries the project's config into nextflow.config, before N-WAVE's settings", () => {
    const carried = buildProjectFiles({
      workflowName: "QC run",
      script: withProjectConfig(script, "plugins {\n    id 'nf-schema@2.5.1'\n}"),
      inputFiles: [],
      moduleFiles,
    });
    expect(carried["nextflow.config"]).toContain("id 'nf-schema@2.5.1'");
    expect(carried["main.nf"]).not.toContain("nf-schema@2.5.1");
  });

  it("keeps Nextflow's error strategy, or the one the execution settings chose", () => {
    expect(files["nextflow.config"]).not.toContain("errorStrategy");
    const ignoring = buildProjectFiles({
      workflowName: "QC run",
      script,
      inputFiles: [],
      moduleFiles,
      errorStrategy: "ignore",
    });
    expect(ignoring["nextflow.config"]).toContain("process.errorStrategy = 'ignore'");
  });

  it("says so in the README when an input's name can't be a file in the project", () => {
    const odd = buildProjectFiles({
      workflowName: "QC run",
      script,
      inputFiles: [
        { name: "ok.txt", content: "fine" },
        { name: "runs/sample.txt", content: "nested" },
      ],
      moduleFiles,
    });
    expect(Object.keys(odd).filter((name) => name.startsWith("inputs/"))).toEqual(["inputs/ok.txt"]);
    const readme = String(odd["README.md"]);
    expect(readme).toContain("- `inputs/ok.txt` (included)");
    expect(readme).toContain("- `runs/sample.txt`: **not included**, its name isn't a plain file name");
    expect(readme).not.toContain("runs/sample.txt` (included)");
  });

  it("writes binary input files as their bytes", () => {
    const binary = buildProjectFiles({
      workflowName: "QC run",
      script,
      inputFiles: [{ name: "reads.fastq.gz", content: "H4sIAA==", encoding: "base64" }],
      moduleFiles,
    });
    expect(binary["inputs/reads.fastq.gz"]).toEqual(new Uint8Array([0x1f, 0x8b, 0x08, 0x00]));
  });

  it("writes the module config and a docker profile", () => {
    const config = files["nextflow.config"];
    expect(config).toContain("withName: 'FASTQC_N1'");
    expect(config).toContain('inputdir = "${projectDir}/inputs"');
    expect(config).toMatch(
      /profiles \{\n {2}docker \{\n {4}docker\.enabled = true/,
    );
    expect(config).toContain("docker.runOptions = '-u $(id -u):$(id -g)'");
  });

  it("turns on Nextflow's execution report, timeline and trace", () => {
    const config = files["nextflow.config"];
    expect(config).toContain(
      'report {\n  enabled = true\n  file = "${params.outdir}/pipeline_info/execution_report.html"\n  overwrite = true\n}',
    );
    expect(config).toContain('file = "${params.outdir}/pipeline_info/execution_timeline.html"');
    expect(config).toContain('file = "${params.outdir}/pipeline_info/execution_trace.txt"');
  });

  it("adds the workflow's run profiles to the config and README", () => {
    const withProfiles = buildProjectFiles({
      workflowName: "QC run",
      script,
      inputFiles: [],
      moduleFiles,
      profiles: [
        { name: "slurm", executor: "slurm", queue: "short", containerEngine: "singularity" },
        { name: "docker", executor: "slurm", containerEngine: "docker" },
      ],
    });
    const config = withProfiles["nextflow.config"];
    expect(config).toContain("  slurm {\n    process.executor = 'slurm'\n    process.queue = 'short'");
    // A profile may not replace the built-in one.
    expect(config.match(/ {2}docker \{/g)).toHaveLength(1);
    const readme = withProfiles["README.md"];
    expect(readme).toContain("## Run profiles");
    expect(readme).toContain("- `slurm`: SLURM cluster, queue short, Singularity");
    expect(readme).toContain("nextflow run main.nf -profile slurm");
    expect(readme).toContain("share: each step runs as its own job");
    expect(files["README.md"]).not.toContain("## Run profiles");
  });

    it("explains how to run it and which inputs are missing", () => {
    const readme = files["README.md"];
    expect(readme).toContain("cd QC_run\nnextflow run main.nf -profile docker");
    expect(readme).toContain("`inputs/sample.txt` (included)");
    expect(readme).toContain(
      "`inputs/reads.fastq.gz`: **not included**, add this file before running",
    );
    expect(readme).toContain("  - `fastqc`\n  - `multiqc`");
  });

  it("fails when a module's files are missing", () => {
    expect(() =>
      buildProjectFiles({
        workflowName: "x",
        script,
        inputFiles: [],
        moduleFiles: { fastqc: moduleFiles.fastqc },
      }),
    ).toThrow("Missing files for nf-core module multiqc.");
  });

  it("ignores file names with path separators", () => {
    const unsafe = buildProjectFiles({
      workflowName: "x",
      script: "workflow {}",
      inputFiles: [{ name: "../evil.txt", content: "x" }],
      moduleFiles: {},
    });
    expect(Object.keys(unsafe).some((path) => path.includes(".."))).toBe(false);
  });
});

describe("projects with nf-core subworkflows", () => {
  const subworkflowScript = `include { BAM_SORT_STATS_SAMTOOLS as SORT_N1 } from './subworkflows/nf-core/bam_sort_stats_samtools/main'
include { FASTQC as FASTQC_N2 } from './modules/nf-core/fastqc/main'

workflow {
    SORT_N1(ch_bam, Channel.value([[:], [], []]))
}
`;
  const subworkflowFiles = {
    bam_sort_stats_samtools: {
      "main.nf": [
        "include { SAMTOOLS_SORT } from '../../../modules/nf-core/samtools/sort/main'",
        "include { BAM_STATS_SAMTOOLS } from '../bam_stats_samtools/main'",
        "workflow BAM_SORT_STATS_SAMTOOLS {}",
      ].join("\n"),
      "nextflow.config": "process {}",
    },
    bam_stats_samtools: {
      "main.nf":
        "include { SAMTOOLS_STATS } from '../../../modules/nf-core/samtools/stats'\nworkflow BAM_STATS_SAMTOOLS {}",
    },
  };
  const modules = {
    fastqc: { "main.nf": "process FASTQC {}" },
    "samtools/sort": { "main.nf": "process SAMTOOLS_SORT {}" },
    "samtools/stats": { "main.nf": "process SAMTOOLS_STATS {}" },
  };

  it("lists the subworkflows a script includes", () => {
    expect(getReferencedNfCoreSubworkflows(subworkflowScript)).toEqual([
      "bam_sort_stats_samtools",
    ]);
  });

  it("adds the subworkflows and every module they include", () => {
    const files = buildProjectFiles({
      workflowName: "sort",
      script: subworkflowScript,
      inputFiles: [],
      moduleFiles: modules,
      subworkflowFiles,
    });
    expect(
      Object.keys(files)
        .filter((name) => /^(modules|subworkflows)\//.test(name))
        .sort(),
    ).toEqual([
      "modules/nf-core/fastqc/main.nf",
      "modules/nf-core/samtools/sort/main.nf",
      "modules/nf-core/samtools/stats/main.nf",
      "subworkflows/nf-core/bam_sort_stats_samtools/main.nf",
      "subworkflows/nf-core/bam_sort_stats_samtools/nextflow.config",
      "subworkflows/nf-core/bam_stats_samtools/main.nf",
    ]);
    expect(files["README.md"]).toContain("  - `bam_stats_samtools`");
  });

  it("adds what an imported project's own scripts include, but for its own copies", () => {
    const files = buildProjectFiles({
      workflowName: "own",
      script: "include { QC } from './workflows/qc'\nworkflow { QC() }",
      preserved: {
        main: "main.nf",
        files: {
          "workflows/qc.nf": [
            "include { FASTQC } from '../modules/nf-core/fastqc/main'",
            "include { SAMTOOLS_SORT } from '../modules/nf-core/samtools/sort'",
            "include { BAM_STATS_SAMTOOLS } from '../subworkflows/nf-core/bam_stats_samtools'",
            "workflow QC { }",
          ].join("\n"),
        },
      },
      inputFiles: [],
      moduleFiles: modules,
      projectFiles: {
        "modules/nf-core/samtools/sort/main.nf": "process OWN_SORT {}",
        "modules/nf-core/samtools/stats/main.nf": "process OWN_STATS {}",
        // One file, as older pipelines have it.
        "subworkflows/nf-core/bam_stats_samtools.nf": subworkflowFiles.bam_stats_samtools["main.nf"],
      },
    });
    expect(Object.keys(files).filter((name) => /^(modules|subworkflows)\//.test(name)).sort()).toEqual([
      "modules/nf-core/fastqc/main.nf",
      "modules/nf-core/samtools/sort/main.nf",
      "modules/nf-core/samtools/stats/main.nf",
      "subworkflows/nf-core/bam_stats_samtools.nf",
    ]);
    expect(files["modules/nf-core/samtools/sort/main.nf"]).toBe("process OWN_SORT {}");
  });

  it("fails when a subworkflow's or an included module's files are missing", () => {
    expect(() =>
      buildProjectFiles({
        workflowName: "sort",
        script: subworkflowScript,
        inputFiles: [],
        moduleFiles: modules,
        subworkflowFiles: {
          bam_sort_stats_samtools: subworkflowFiles.bam_sort_stats_samtools,
        },
      }),
    ).toThrow("Missing files for nf-core subworkflow bam_stats_samtools.");
    expect(() =>
      buildProjectFiles({
        workflowName: "sort",
        script: subworkflowScript,
        inputFiles: [],
        moduleFiles: { fastqc: modules.fastqc },
        subworkflowFiles,
      }),
    ).toThrow("Missing files for nf-core module samtools/sort.");
  });
});

describe("zipProject", () => {
  it("puts every file in a folder named after the workflow", async () => {
    const blob = await zipProject("QC run", {
      "main.nf": "workflow {}",
      "inputs/a.txt": "a",
    });
    const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(entries).sort()).toEqual([
      "QC_run/inputs/a.txt",
      "QC_run/main.nf",
    ]);
    expect(strFromU8(entries["QC_run/main.nf"])).toBe("workflow {}");
  });

  it("keeps bin/ scripts executable", async () => {
    const blob = await zipProject("P", { "bin/run.py": "#!/usr/bin/env python3", "lib/A.groovy": "class A {}" });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    // The Unix mode is in each central directory entry's external attributes.
    const view = new DataView(bytes.buffer);
    const modes: Record<string, number> = {};
    for (let at = 0; at + 46 <= bytes.length; at++) {
      if (view.getUint32(at, true) !== 0x02014b50) continue;
      const nameLength = view.getUint16(at + 28, true);
      const name = strFromU8(bytes.subarray(at + 46, at + 46 + nameLength));
      modes[name] = (view.getUint32(at + 38, true) >>> 16) & 0o777;
    }
    expect(modes).toEqual({ "P/bin/run.py": 0o755, "P/lib/A.groovy": 0 });
  });

  it("names projects safely", () => {
    expect(toProjectName("  My  workflow / v2 ")).toBe("My_workflow_v2");
    expect(toProjectName("")).toBe("workflow");
  });
});

describe("collectInputFiles", () => {
  it("collects File Input files, preferring ones with content", () => {
    const node = (id: string, files: unknown[]) =>
      ({
        id,
        type: "fileInput",
        position: { x: 0, y: 0 },
        data: { files },
      }) as unknown as Node<NodeData>;
    expect(
      collectInputFiles([
        node("a", [{ name: "s.txt" }, { name: "t.txt", content: "t" }]),
        node("b", [{ name: "s.txt", content: "s" }]),
      ]),
    ).toEqual([
      { name: "s.txt", content: "s" },
      { name: "t.txt", content: "t" },
    ]);
  });
});

describe("a project whose scripts can't be written back as written (a DSL1 pipeline)", () => {
  const own = "params {\n  outdir = './results'\n  preseq_mode = 'c_curve'\n}\nincludeConfig 'conf/base.config'\n";

  it("keeps its nextflow.config as written, with N-WAVE's additions after it, and its README", () => {
    const files = buildProjectFiles({
      workflowName: "eager",
      script: "workflow {\n    channel.fromPath(\"${params.inputdir}/x.txt\").view()\n}\n",
      inputFiles: [],
      moduleFiles: {},
      projectFiles: { "README.md": "# The pipeline's own" },
      ownConfig: own,
      errorStrategy: "retry",
    });
    const config = String(files["nextflow.config"]);
    expect(config.startsWith(own.trimEnd())).toBe(true);
    expect(config).toContain("params.inputdir = \"${projectDir}/inputs\"");
    expect(config).toContain("process.errorStrategy = 'retry'");
    expect(config).not.toContain("outdir   = 'results'");
    expect(files["README.md"]).toBe("# The pipeline's own");
  });
});
