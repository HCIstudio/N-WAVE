import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../../components/nodes/BaseNode";
import { importNextflowProject } from "../../workflows/importNextflowWorkflow";
import { DEFAULT_EXECUTION_SETTINGS } from "./executionSettings";
import {
  buildRunRequest,
  findMissingFileContents,
  findRunProblem,
  readRunOutcome,
  runIdFromOutput,
} from "./runRequest";

const fileInput = (id: string, files?: NodeData["files"]) =>
  ({
    id,
    type: "fileInput",
    position: { x: 0, y: 0 },
    data: { label: id, files },
  }) as Node<NodeData>;
const edge = (source: string, target: string) =>
  ({ id: `${source}-${target}`, source, target }) as Edge;

describe("findRunProblem", () => {
  it("asks for files in connected File Inputs", () => {
    expect(findRunProblem([fileInput("Reads")], [edge("Reads", "x")])).toBe(
      'Add a file to "Reads" before running the workflow.',
    );
    // Unconnected ones don't matter.
    expect(findRunProblem([fileInput("Reads")], [])).toBeNull();
  });

  it("lists uploaded files whose content is gone", () => {
    const nodes = [
      fileInput("in", [
        { name: "a.txt", size: 1, content: "" },
        { name: "b.txt", size: 1, content: "b" },
      ]),
    ];
    expect(findMissingFileContents(nodes)).toEqual(["a.txt"]);
    expect(findRunProblem(nodes, [])).toContain("1 file missing content");
    expect(findRunProblem(nodes, [])).toContain("• a.txt");
  });

  it("is null when the workflow can run", () => {
    expect(
      findRunProblem(
        [fileInput("in", [{ name: "a.txt", size: 1, content: "a" }])],
        [edge("in", "x")],
      ),
    ).toBeNull();
  });
});

describe("buildRunRequest", () => {
  const base = {
    edges: [],
    workflowId: "wf1",
    workflowName: "My run",
    settings: DEFAULT_EXECUTION_SETTINGS,
    launch: null,
    rawSource: null,
    sourceFormat: "visual" as const,
  };

  it("runs an imported workflow's own source while it shows imported processes", () => {
    // Their code is only in the source: generating would run empty stubs.
    const imported = {
      id: "p1",
      type: "process",
      position: { x: 0, y: 0 },
      data: { label: "COUNT_LINES", importedProcess: true },
    } as Node<NodeData>;
    const body = buildRunRequest({
      ...base,
      nodes: [imported],
      rawSource: "process COUNT_LINES { script: 'wc -l' }\nworkflow { COUNT_LINES() }",
      sourceFormat: "nextflow",
    });
    expect(body.nextflowScript).toContain("wc -l");
    expect(body.nextflowScript).not.toContain("Hello World");
  });

  it("runs an imported workflow's own source while it has no nodes", () => {
    const body = buildRunRequest({
      ...base,
      nodes: [],
      rawSource: "workflow { println 'hi' }",
      sourceFormat: "nextflow",
    });
    expect(body).toMatchObject({
      nextflowScript: "workflow { println 'hi' }",
      workflowName: "My run",
      workflowId: "wf1",
      fileContent: {},
      executionSettings: { maxCpus: 4, executionTimeout: 0 },
    });
  });

  it("runs an imported project as written: its own scripts and config, with the edits in them", async () => {
    const main = "include { GREETING } from './subworkflows/local/greeting'\n\nworkflow {\n    GREETING ( channel.of('world') )\n}\n";
    const greeting =
      "workflow GREETING {\n    take:\n    names\n\n    main:\n    GREET ( names )\n\n    emit:\n    greeted = GREET.out\n}\n\nprocess GREET {\n    input:\n    val name\n    output:\n    stdout\n    script:\n    \"echo hello ${name}\"\n}\n";
    const files = { "main.nf": main, "subworkflows/local/greeting/main.nf": greeting, "nextflow.config": "process.cpus = 1\n" };
    const { draft, importedSource } = await importNextflowProject({ rawSource: main, files, path: "main.nf", config: files["nextflow.config"], catalog: { modules: [] } as never });
    const body = buildRunRequest({
      ...base,
      nodes: draft.nodes as Node<NodeData>[],
      edges: draft.edges as Edge[],
      rawSource: main,
      sourceFormat: "nextflow",
      importedSource,
    });
    expect(body.asWritten).toBe(true);
    expect(body.projectConfig).toBe(true);
    expect(body.nextflowScript).toContain("include { GREETING } from './subworkflows/local/greeting'");
    expect(body.nextflowScript).toContain("    GREETING ( channel.of('world') )");
    expect(body.projectScripts).toEqual({ "subworkflows/local/greeting/main.nf": greeting });
  });

  it("asks to resume only for a saved workflow", () => {
    const script = { ...base, nodes: [], rawSource: "workflow {}", sourceFormat: "nextflow" as const };
    expect(buildRunRequest({ ...script, resume: true })).toMatchObject({ resume: true });
    expect(buildRunRequest({ ...script })).not.toHaveProperty("resume");
    expect(buildRunRequest({ ...script, workflowId: undefined, resume: true })).not.toHaveProperty(
      "resume",
    );
  });

    it("sends the run profile chosen in the settings", () => {
    const script = { ...base, nodes: [], rawSource: "workflow {}", sourceFormat: "nextflow" as const };
    const hpc = { name: "hpc", executor: "slurm" as const, queue: "short", containerEngine: "none" as const };
    const settings = { ...DEFAULT_EXECUTION_SETTINGS, runProfiles: [hpc], runProfile: "hpc" };
    expect(buildRunRequest({ ...script, settings })).toMatchObject({ runProfile: hpc });
    expect(buildRunRequest({ ...script })).not.toHaveProperty("runProfile");
    expect(() => buildRunRequest({ ...script, settings: { ...settings, runProfile: "gone" } })).toThrow(
      'The run profile "gone" no longer exists',
    );
    expect(() =>
      buildRunRequest({ ...script, settings: { ...settings, runProfiles: [{ ...hpc, queue: "a b" }] } }),
    ).toThrow("can't be used");
    const aws = {
      name: "aws",
      executor: "awsbatch" as const,
      queue: "q",
      containerEngine: "docker" as const,
      awsRegion: "eu-west-1",
      workDir: "s3://bucket/work",
    };
    expect(() =>
      buildRunRequest({ ...script, settings: { ...settings, runProfiles: [aws], runProfile: "aws" } }),
    ).toThrow("for exported projects only");
  });

    it("sends binary input files as base64 and names them", () => {
    const body = buildRunRequest({
      ...base,
      nodes: [
        fileInput("in", [
          { name: "reads.fastq.gz", size: 3, content: "H4sI", encoding: "base64" },
          { name: "notes.txt", size: 2, content: "hi" },
        ]),
      ],
    });
    expect(body).toMatchObject({
      fileContent: { "reads.fastq.gz": "H4sI", "notes.txt": "hi" },
      fileEncoding: { "reads.fastq.gz": "base64" },
    });
  });

  it("carries the imported project's config, its Nextflow version and the components it needs from the catalog", () => {
    const step = {
      id: "s1",
      type: "nfcore",
      position: { x: 0, y: 0 },
      data: { label: "FASTQC", nfcoreCopy: "catalog", nfcoreCatalogDirs: ["modules/nf-core/fastqc"] },
    } as unknown as Node<NodeData>;
    const body = buildRunRequest({
      ...base,
      nodes: [step],
      settings: {
        ...DEFAULT_EXECUTION_SETTINGS,
        project: { config: "plugins {\n    id 'nf-schema@2.5.1'\n}", nextflowVersion: "25.10.0" },
      },
    }) as { nextflowScript: string; catalogComponents?: string[]; executionSettings: Record<string, unknown> };
    expect(body.nextflowScript).toMatch(/^\/\* N-WAVE_NEXTFLOW_CONFIG\n\/\/ From the imported project's config\nplugins/);
    expect(body.catalogComponents).toEqual(["modules/nf-core/fastqc"]);
    expect(body.executionSettings.requiredNextflowVersion).toBe("25.10.0");
    const plain = buildRunRequest({ ...base, nodes: [] }) as Record<string, unknown>;
    expect(plain).not.toHaveProperty("catalogComponents");
    expect(plain.executionSettings).not.toHaveProperty("requiredNextflowVersion");
  });

  it("generates the script from the canvas, into the chosen directory", () => {
    const body = buildRunRequest({
      ...base,
      nodes: [],
      settings: {
        ...DEFAULT_EXECUTION_SETTINGS,
        output: { ...DEFAULT_EXECUTION_SETTINGS.output, directory: "out" },
      },
    });
    expect(body).toHaveProperty("nextflowScript");
    expect((body as { nextflowScript: string }).nextflowScript).toContain(
      "params.outdir = 'out'",
    );
  });

  it("uses the default naming pattern when the field is empty", () => {
    const body = buildRunRequest({
      ...base,
      nodes: [],
      settings: {
        ...DEFAULT_EXECUTION_SETTINGS,
        output: { ...DEFAULT_EXECUTION_SETTINGS.output, namingPattern: "  " },
      },
    });
    expect(body.executionSettings.outputNaming).toBe(
      "{workflow_name}_{timestamp}",
    );
  });

  it("sends a pipeline launch instead of a script", () => {
    const body = buildRunRequest({
      ...base,
      nodes: [],
      launch: {
        nodeId: "p",
        name: "rnaseq",
        version: "3.27.0",
        profiles: ["docker"],
        params: { input: "inputs/samplesheet.csv" },
        inputFiles: [{ name: "samplesheet.csv", content: "sample\n" }],
      } as never,
    });
    expect(body).toMatchObject({
      pipeline: { name: "rnaseq", version: "3.27.0", profiles: ["docker"] },
      fileContent: { "samplesheet.csv": "sample\n" },
    });
    expect(body).not.toHaveProperty("nextflowScript");
  });
});

describe("readRunOutcome", () => {
  it("reads success, failure, resource problems and cancellation", () => {
    expect(readRunOutcome("N-WAVE run: r1\nDone")).toEqual({ kind: "succeeded" });
    expect(
      readRunOutcome("Nextflow execution failed with exit code 1"),
    ).toEqual({ kind: "failed", resourceProblem: null });
    expect(readRunOutcome("ERROR ~ boom").kind).toBe("failed");
    expect(readRunOutcome("x\nExecution cancelled\n")).toEqual({
      kind: "cancelled",
    });
  });

  it("says when N-WAVE stopped a run because it shut down", () => {
    // Not a success, though Nextflow ended without an error of its own.
    expect(
      readRunOutcome(
        "N-WAVE run: r2\nN-WAVE: the run was stopped because N-WAVE shut down. Resume it to reuse the steps it finished.\n",
      ),
    ).toEqual({
      kind: "failed",
      resourceProblem: null,
      reason: "The run was stopped because N-WAVE shut down. Resume it to reuse the steps it finished.",
    });
  });

  it("reads a run that ended while installing its nf-core components", () => {
    const installing =
      "N-WAVE run: r3\nN-WAVE: installing nf-core/fastqc …\n";
    expect(readRunOutcome(`${installing}\nExecution cancelled\n`)).toEqual({
      kind: "cancelled",
    });
    expect(
      readRunOutcome(
        `${installing}\nFailed to setup workflow execution: timeout of 60000ms exceeded\n`,
      ).kind,
    ).toBe("failed");
  });

  it("finds the run id", () => {
    expect(runIdFromOutput("N-WAVE run: bee_7\nmore")).toBe("bee_7");
    expect(runIdFromOutput("nothing")).toBeUndefined();
  });
});
