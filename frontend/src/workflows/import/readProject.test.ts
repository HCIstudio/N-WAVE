import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildProjectFiles } from "../../export/exportProject";
import { generateNextflowScript } from "../../generators/core/generateNextflowScript";
import { importNextflowScript } from "./importScript";
import { inputsNoNodeHolds, MAX_SUPPORT_FILE_BYTES, looksLikeNextflow, readFolder, readProject, readZip } from "./readProject";

const SCRIPT = [
  "process COUNT {",
  "  input: path x",
  "  output: path 'n.txt', emit: n",
  "  script:",
  "  \"wc -l < ${x} > n.txt\"",
  "}",
  "workflow {",
  "  COUNT(channel.fromPath('*.txt'))",
  "  COUNT.out.n.view()",
  "}",
].join("\n");

describe("reading a project to import", () => {
  it("keeps the input files no node holds", () => {
    const inputs = { "a.txt": { content: "A" }, "b.gz": { content: "H4s=", encoding: "base64" as const }, "s.csv": { content: "x" } };
    const kept = inputsNoNodeHolds(inputs, [{ data: { files: [{ name: "a.txt" }] } }, { data: { samplesheetFileName: "s.csv" } }, { data: {} }]);
    expect(Object.keys(kept)).toEqual(["inputs/b.gz"]);
    expect([...kept["inputs/b.gz"]]).toEqual([0x1f, 0x8b]);
  });

  it("knows a script from other text", () => {
    for (const script of [SCRIPT, "workflow {}", "workflow NAMED {\n}", "include { A } from './a'", "process Ä {}"]) {
      expect(looksLikeNextflow(script)).toBe(true);
    }
    for (const text of ["", "def f(x) { x }", '{"process": 1}', "The process {is} explained in the workflow chapter."]) {
      expect(looksLikeNextflow(text)).toBe(false);
    }
  });

  it("finds main.nf in the project folder, with the other .nf files and nextflow.config", () => {
    const project = readProject({
      "My_Project/main.nf": "workflow {\n}",
      "My_Project/modules/local/count/main.nf": "process COUNT {}",
      "My_Project/nextflow.config": "process { cpus = 2 }",
      "My_Project/README.md": "# Readme",
      "My_Project/inputs/notes.txt": strToU8("Barry"),
      "My_Project/inputs/reads.fq.gz": new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff]),
      "My_Project/work/ab/cd/.command.sh": "x",
    });
    expect(project).toEqual({
      path: "main.nf",
      source: "workflow {\n}",
      files: { "main.nf": "workflow {\n}", "modules/local/count/main.nf": "process COUNT {}", "nextflow.config": "process { cpus = 2 }" },
      config: "process { cpus = 2 }",
      inputs: { "notes.txt": { content: "Barry" }, "reads.fq.gz": { content: "H4sIAP8=", encoding: "base64" } },
      // The config is kept as it is too, to be shown; so is a script nothing includes.
      support: {
        "README.md": strToU8("# Readme"),
        "modules/local/count/main.nf": strToU8("process COUNT {}"),
        "nextflow.config": strToU8("process { cpus = 2 }"),
      },
      skipped: [],
    });
  });

  it("reads the config files nextflow.config includes, as Nextflow does, and keeps them all", () => {
    const project = readProject({
      "p/main.nf": "workflow {\n}",
      "p/nextflow.config": [
        "params { outdir = 'results' }",
        "includeConfig 'conf/base.config'",
        "profiles {",
        "    test { includeConfig 'conf/test.config' }",
        "}",
        "includeConfig !params.igenomes_ignore ? 'conf/igenomes.config' : 'conf/empty.config'",
        "includeConfig 'conf/modules.config'",
      ].join("\n"),
      "p/conf/base.config": "process { withLabel: process_low { cpus = 2 } }",
      "p/conf/test.config": "process { withName: 'FASTQC' { cpus = 1 } }",
      "p/conf/modules.config": "includeConfig 'more/star.config'\nprocess { withName: 'FASTQC' { ext.args = '--quiet' } }",
      "p/conf/more/star.config": "process { withName: 'STAR_ALIGN' { ext.args = '--twopass' } }",
      "p/conf/igenomes.config": "params { genomes = [:] }",
    });
    // Included in place, nested includes too; not those of a profile or chosen by a condition.
    expect(project.config).toContain("withLabel: process_low");
    expect(project.config).toContain("ext.args = '--quiet'");
    expect(project.config).toContain("ext.args = '--twopass'");
    expect(project.config).not.toContain("cpus = 1");
    expect(project.config).not.toContain("genomes = [:]");
    expect(Object.keys(project.support).sort()).toEqual([
      "conf/base.config",
      "conf/igenomes.config",
      "conf/modules.config",
      "conf/more/star.config",
      "conf/test.config",
      "nextflow.config",
    ]);
  });

  it("keeps the project's other files: lib/, bin/, assets/, module templates", () => {
    const project = readProject({
      "pipeline-1.0/main.nf": "workflow {\n}",
      "pipeline-1.0/lib/WorkflowMain.groovy": "class WorkflowMain {}",
      "pipeline-1.0/bin/check_samplesheet.py": "#!/usr/bin/env python3",
      "pipeline-1.0/assets/schema_input.json": "{}",
      "pipeline-1.0/modules/local/tool/templates/run.py": "print(1)",
      "pipeline-1.0/nextflow_schema.json": "{}",
      "pipeline-1.0/.github/workflows/ci.yml": "on: push",
      "pipeline-1.0/.nextflow.log": "log",
    });
    expect(Object.keys(project.support)).toEqual([
      "assets/schema_input.json",
      "bin/check_samplesheet.py",
      "lib/WorkflowMain.groovy",
      "modules/local/tool/templates/run.py",
      "nextflow_schema.json",
    ]);
    expect(new TextDecoder().decode(project.support["lib/WorkflowMain.groovy"])).toBe("class WorkflowMain {}");
    expect(project.skipped).toEqual([]);
  });

  it("leaves out a file too large to keep, and names it", () => {
    const large = new Uint8Array(MAX_SUPPORT_FILE_BYTES + 1);
    const project = readProject({ "P/main.nf": "workflow {\n}", "P/assets/huge.bin": large, "P/assets/small.txt": "x" });
    expect(Object.keys(project.support)).toEqual(["assets/small.txt"]);
    expect(project.skipped).toEqual(["assets/huge.bin"]);
  });

  it("takes the top-most script with an entry workflow when there's no main.nf", () => {
    const project = readProject({ "lib/a.nf": "workflow {\n}", "hello.nf": "workflow {\n}", "modules/x.nf": "process X {}" });
    expect(project.path).toBe("hello.nf");
    expect(() => readProject({ "modules/x.nf": "process X {}" })).toThrow(/No Nextflow script with a workflow/);
  });

  it("reads zips and folders", async () => {
    const zip = zipSync({ "P/main.nf": strToU8("workflow {\n}"), "P/data.bin": new Uint8Array([0, 1]) });
    const text = (entries: Record<string, Uint8Array>) =>
      Object.fromEntries(Object.entries(entries).map(([path, bytes]) => [path, new TextDecoder().decode(bytes)]));
    const zipped = zipSync({ "P/main.nf": strToU8("workflow {\n}"), "P/data.bin": new Uint8Array([0, 1]), "P/.git/HEAD": strToU8("ref") });
    expect(Object.keys(await readZip(zipped)).sort()).toEqual(["P/data.bin", "P/main.nf"]);
    expect(text(await readZip(zip))["P/main.nf"]).toBe("workflow {\n}");
    const inFolder = (content: string, path: string) => {
      const file = new File([content], path.split("/").pop() ?? path);
      Object.defineProperty(file, "webkitRelativePath", { value: path });
      return file;
    };
    expect(
      text(await readFolder([inFolder("workflow {\n}", "P/main.nf"), inFolder("x", "P/bin/run.sh"), inFolder("y", "P/work/ab/out")])),
    ).toEqual({ "P/main.nf": "workflow {\n}", "P/bin/run.sh": "x" });
  });

  it("imports an exported project zip as the workflow it came from", async () => {
    const files = buildProjectFiles({ workflowName: "Count", script: SCRIPT, inputFiles: [], moduleFiles: {} });
    const zip = zipSync(Object.fromEntries(Object.entries(files).map(([path, content]) => [`Count/${path}`, typeof content === "string" ? strToU8(content) : content])));
    const project = readProject(await readZip(zip));
    expect(Object.keys(project.files).sort()).toEqual(["main.nf", "modules/local/count/main.nf", "nextflow.config"]);
    const imported = importNextflowScript(project.source, { files: project.files, path: project.path, config: project.config });
    expect(imported.warnings).toEqual([]);
    const script = generateNextflowScript(imported.nodes, imported.edges, "Count", "results");
    expect(script).toContain("process COUNT {");
    expect(script).toContain("    COUNT(ch_count_x)");
  });

  it("gives File Input nodes their files back from the project's inputs", async () => {
    const script = [
      "params.files = ['notes.txt', 'missing.txt']",
      "params.inputdir = 'inputs'",
      "workflow {",
      "  ch_files = channel.fromList(params.files)",
      "    .map { name -> file(\"${params.inputdir}/${name}\", checkIfExists: true) }",
      "  ch_files.view()",
      "}",
    ].join("\n");
    const zip = zipSync({ "P/main.nf": strToU8(script), "P/inputs/notes.txt": strToU8("Barry") });
    const project = readProject(await readZip(zip));
    const imported = importNextflowScript(project.source, { files: project.files, path: project.path, inputs: project.inputs });
    const input = imported.nodes.find((node) => node.type === "fileInput");
    expect(input?.data.files).toEqual([
      { name: "notes.txt", size: 5, content: "Barry", fileType: "txt" },
      { name: "missing.txt", size: 0, content: "", fileType: "txt" },
    ]);
    // One is missing: still asks for an upload.
    expect(input?.data.subtitle).toBe("2 files (upload again)");
  });
});
