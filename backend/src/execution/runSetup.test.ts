import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertRunDirInContainerResults,
  resolveExecutionMode,
  shouldUseLocalNextflow,
} from "./nextflowLauncher";
import { MODULE_CONFIG_FILE, preparePipelineRun, prepareScriptRun } from "./prepareRun";
import {
  createRunDirectories,
  linkProjectFiles,
  moveNextflowMetadata,
  openRunDirectories,
  restoreNextflowMetadata,
  writeInputFiles,
} from "./runDirectory";
import { describeRunExit } from "./runExit";

const limits = { cpus: 2, memory: "4.GB" } as never;

describe("describeRunExit", () => {
  const context = { limits, timeoutMs: 90 * 60_000, runDir: "/runs/flow_1" };

  it("reports success with where the results are", () => {
    expect(describeRunExit({ code: 0, stopReason: null, outputTail: "" }, context)).toEqual({
      output:
        "\nNextflow execution completed successfully\nResults available in: /runs/flow_1\n",
      status: "succeeded",
    });
  });

  it("reports a cancelled run", () => {
    expect(
      describeRunExit({ code: null, stopReason: "cancelled", outputTail: "" }, context)
    ).toEqual({ output: "\nExecution cancelled\n", status: "cancelled" });
  });

  it("says when a run was stopped because N-WAVE shut down", () => {
    const ending = describeRunExit({ code: null, stopReason: "shutdown", outputTail: "" }, context);
    expect(ending.status).toBe("cancelled");
    expect(ending.output).toContain("stopped because N-WAVE shut down");
    expect(ending.summary).toBe("Stopped because N-WAVE shut down.");
  });

  it("explains a run stopped at its time limit", () => {
    const ending = describeRunExit(
      { code: null, stopReason: "timeout", outputTail: "" },
      context
    );
    expect(ending.status).toBe("failed");
    expect(ending.output).toContain("time limit of 90 minutes");
    expect(ending.output).toContain("Nextflow execution failed with exit code: timeout");
    expect(ending.summary).toBe("Stopped after the time limit of 90 minutes.");
  });

  it("names the resource problem behind a failure", () => {
    const ending = describeRunExit(
      {
        code: 1,
        stopReason: null,
        outputTail:
          "Process requirement exceeds available memory -- req: 8 GB; avail: 4 GB\n",
      },
      context
    );
    expect(ending.output).toContain("N-WAVE resource problem: A task needed 8 GB");
    expect(ending.output).toContain("Nextflow execution failed with exit code: 1");
    expect(ending.summary).toContain("A task needed 8 GB");
  });

  it("summarizes other failures from Nextflow's error", () => {
    const ending = describeRunExit(
      { code: 1, stopReason: null, outputTail: "ERROR ~ No such file: reads.fq\n" },
      context
    );
    expect(ending.output).not.toContain("resource problem");
    expect(ending.summary).toContain("No such file");
    expect(
      describeRunExit({ code: 2, stopReason: null, outputTail: "" }, context).summary
    ).toBe("Nextflow exited with code 2.");
  });
});

describe("run directories", () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-run-"));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it("creates the run's folders and writes its inputs", () => {
    const dirs = createRunDirectories(root, "flow_1");
    expect(dirs.main).toBe(path.join(root, "flow_1"));
    for (const dir of [dirs.workflow, dirs.inputs, dirs.results, dirs.nextflow]) {
      expect(fs.statSync(dir).isDirectory()).toBe(true);
    }
    writeInputFiles(dirs.inputs, { "a.txt": "hello" });
    expect(fs.readFileSync(path.join(dirs.inputs, "a.txt"), "utf8")).toBe("hello");
  });

  it("writes binary inputs byte for byte", () => {
    const dirs = createRunDirectories(root, "flow_bin");
    const gzip = zlib.gzipSync("@read1\nACGT\n+\nIIII\n");
    writeInputFiles(
      dirs.inputs,
      { "reads.fastq.gz": gzip.toString("base64"), "notes.txt": "text" },
      { "reads.fastq.gz": "base64" }
    );
    const written = fs.readFileSync(path.join(dirs.inputs, "reads.fastq.gz"));
    expect(written.equals(gzip)).toBe(true);
    expect(zlib.gunzipSync(written).toString()).toBe("@read1\nACGT\n+\nIIII\n");
    expect(fs.readFileSync(path.join(dirs.inputs, "notes.txt"), "utf8")).toBe("text");
  });

  it("lets an imported project read its files by the paths it has in its folder", () => {
    const dirs = createRunDirectories(root, "flow_links");
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(dirs.workflow, file)), { recursive: true });
      fs.writeFileSync(path.join(dirs.workflow, file), text);
    };
    for (const file of ["flow.nf", "nextflow.config", "nwave_modules.config", "data/reads.txt", "sheet.csv", "inputs/own.txt", "results/old.txt"]) {
      write(file, file);
    }
    writeInputFiles(dirs.inputs, { "up.txt": "uploaded" });
    linkProjectFiles(dirs, "flow.nf");
    const read = (...file: string[]) => fs.readFileSync(path.join(dirs.main, ...file), "utf8");
    // Started from the run's folder, as plain paths; and by projectDir (workflow/).
    expect([read("data", "reads.txt"), read("sheet.csv"), read("inputs", "own.txt")]).toEqual(["data/reads.txt", "sheet.csv", "inputs/own.txt"]);
    expect([read("workflow", "inputs", "own.txt"), read("workflow", "inputs", "up.txt")]).toEqual(["inputs/own.txt", "uploaded"]);
    // The run's own files stay as they are.
    expect(fs.readdirSync(dirs.main).sort()).toEqual(["data", "inputs", "nextflow", "results", "sheet.csv", "workflow"]);
    expect(fs.readdirSync(dirs.results)).toEqual([]);

    // Resumed after the upload was dropped: its link goes, and linking again changes nothing else.
    writeInputFiles(dirs.inputs, {});
    linkProjectFiles(dirs, "flow.nf");
    expect(fs.readdirSync(path.join(dirs.workflow, "inputs"))).toEqual(["own.txt"]);
    expect(read("inputs", "own.txt")).toBe("inputs/own.txt");
  });

  it("moves Nextflow's metadata into nextflow/", () => {
    const dirs = createRunDirectories(root, "flow_2");
    fs.mkdirSync(path.join(dirs.main, ".nextflow"));
    fs.writeFileSync(path.join(dirs.main, ".nextflow.log"), "log");
    fs.writeFileSync(path.join(dirs.nextflow, ".nextflow.log"), "old");
    moveNextflowMetadata(dirs);
    expect(fs.existsSync(path.join(dirs.main, ".nextflow"))).toBe(false);
    expect(fs.statSync(path.join(dirs.nextflow, ".nextflow")).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(dirs.nextflow, ".nextflow.log"), "utf8")).toBe("log");
  });

  it("leaves unchanged inputs alone and removes ones the workflow dropped", () => {
    const dirs = createRunDirectories(root, "flow_resume");
    writeInputFiles(dirs.inputs, { "a.txt": "same", "b.txt": "old", "gone.txt": "x" });
    // Nextflow's cache compares modification times, so they must not move.
    const before = new Date("2020-01-01T00:00:00Z");
    for (const name of ["a.txt", "b.txt"]) fs.utimesSync(path.join(dirs.inputs, name), before, before);

    writeInputFiles(openRunDirectories(dirs.main).inputs, { "a.txt": "same", "b.txt": "new" });
    expect(fs.readdirSync(dirs.inputs).sort()).toEqual(["a.txt", "b.txt"]);
    expect(fs.statSync(path.join(dirs.inputs, "a.txt")).mtime).toEqual(before);
    expect(fs.statSync(path.join(dirs.inputs, "b.txt")).mtime).not.toEqual(before);
    expect(fs.readFileSync(path.join(dirs.inputs, "b.txt"), "utf8")).toBe("new");
  });

  it("puts Nextflow's cache back before a resumed run", () => {
    const dirs = createRunDirectories(root, "flow_restore");
    fs.mkdirSync(path.join(dirs.main, ".nextflow"));
    fs.writeFileSync(path.join(dirs.main, ".nextflow", "history"), "run 1");
    moveNextflowMetadata(dirs);
    restoreNextflowMetadata(dirs);
    expect(fs.readFileSync(path.join(dirs.main, ".nextflow", "history"), "utf8")).toBe("run 1");
    expect(fs.existsSync(path.join(dirs.nextflow, ".nextflow"))).toBe(false);
    // After a failed run it is still in place, and stays.
    restoreNextflowMetadata(dirs);
    expect(fs.existsSync(path.join(dirs.main, ".nextflow", "history"))).toBe(true);
  });

  it("writes a script's config next to it, with Docker for its tasks if asked", async () => {
    const dirs = createRunDirectories(root, "flow_3");
    const scriptPath = path.join(dirs.workflow, "flow.nf");
    const prepared = await prepareScriptRun(
      dirs,
      scriptPath,
      "workflow {\n  println 'hi'\n}\n",
      { useDocker: true, resourceConfig: "process {\n  resourceLimits = [cpus: 2]\n}" }
    );
    expect(prepared).toEqual({ hasNfCoreModules: false, useProcessDocker: true });
    expect(fs.readFileSync(scriptPath, "utf8")).toContain("println 'hi'");
    const config = fs.readFileSync(path.join(dirs.main, MODULE_CONFIG_FILE), "utf8");
    expect(config).toContain("resourceLimits");
    expect(fs.readFileSync(path.join(dirs.workflow, MODULE_CONFIG_FILE), "utf8")).toBe(config);
  });

  it("writes a pipeline's params and limits", () => {
    const dirs = createRunDirectories(root, "flow_4");
    const prepared = preparePipelineRun(
      dirs,
      { name: "rnaseq", version: "3.27.0", profiles: ["docker"], params: { input: "x.csv" } },
      "limits"
    );
    expect(prepared).toEqual({ hasNfCoreModules: true, useProcessDocker: true });
    expect(JSON.parse(fs.readFileSync(path.join(dirs.main, "params.json"), "utf8"))).toEqual({
      input: "x.csv",
    });
    expect(fs.readFileSync(path.join(dirs.main, MODULE_CONFIG_FILE), "utf8")).toBe("limits\n");
    // Resumed without params, the last run's are gone.
    preparePipelineRun(dirs, { name: "rnaseq", version: "3.27.0", profiles: ["docker"], params: {} }, "limits");
    expect(fs.existsSync(path.join(dirs.main, "params.json"))).toBe(false);
  });
});

describe("Nextflow launcher", () => {
  it("reads the execution mode, unknown values meaning auto", () => {
    expect(resolveExecutionMode("DOCKER")).toBe("docker");
    expect(resolveExecutionMode("local")).toBe("local");
    expect(resolveExecutionMode(undefined)).toBe("auto");
    expect(resolveExecutionMode("hybrid")).toBe("auto");
  });

  it("uses a local Nextflow only when the mode allows it", async () => {
    const hasLocal = vi.fn(async () => true);
    expect(await shouldUseLocalNextflow("docker", hasLocal)).toBe(false);
    expect(await shouldUseLocalNextflow("local", hasLocal)).toBe(true);
    expect(hasLocal).not.toHaveBeenCalled();
    expect(await shouldUseLocalNextflow("auto", hasLocal)).toBe(true);
    expect(await shouldUseLocalNextflow("auto", async () => false)).toBe(false);
  });
});

describe("run folders in the Docker setup", () => {
  it("must be inside the results volume", () => {
    expect(() => assertRunDirInContainerResults("/app/results/demo_2")).not.toThrow();
    expect(() => assertRunDirInContainerResults("/app/results/project/demo")).not.toThrow();
    expect(() => assertRunDirInContainerResults("/data/out/demo", true)).toThrow(
      'In the Docker setup, runs are written inside /app/results, but this run\'s folder is /data/out/demo. Set Output Directory in the execution settings to "results" or a folder inside it.',
    );
    expect(() => assertRunDirInContainerResults("/app/results-old/demo", true)).toThrow();
  });

  it("asks for Nextflow when the backend runs outside a container without it", () => {
    expect(() => assertRunDirInContainerResults("/home/me/N-WAVE/backend/results/demo", false)).toThrow("no Nextflow is installed");
  });
});
