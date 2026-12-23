import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { acceptedRunParams, readConfigs, RUN_PARAMS } from "./runParams";

describe("acceptedRunParams", () => {
  it("passes every parameter to a script without a params block", () => {
    expect(acceptedRunParams("params.reads = 'x'\nworkflow { }", [])).toEqual([...RUN_PARAMS]);
  });

  it("passes none that a params block and the config don't declare", () => {
    const script = `params {
    // outdir: where results go
    query: Path = "\${projectDir}/a.fa"
    out: String = "outdir = {"
}
workflow { println params.outdir }`;
    expect(acceptedRunParams(script, ["manifest { name = 'x' }", "// params.outdir = 'x'"])).toEqual([]);
  });

  it("passes those the block or a config declares", () => {
    const script = "params {\n    input: Path\n    outdir: String\n}\n";
    expect(acceptedRunParams(script, [])).toEqual(["outdir"]);
    expect(acceptedRunParams("params {\n    input: Path\n}\n", ["params {\n  outdir = null\n}\nparams.max_cpus = 4"])).toEqual(["outdir", "max_cpus"]);
  });
});

describe("readConfigs", () => {
  it("reads the configs in subfolders too", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-configs-"));
    fs.mkdirSync(path.join(folder, "conf"));
    fs.writeFileSync(path.join(folder, "nextflow.config"), "a");
    fs.writeFileSync(path.join(folder, "conf", "base.config"), "b");
    fs.writeFileSync(path.join(folder, "main.nf"), "c");
    expect(readConfigs(folder).sort()).toEqual(["a", "b"]);
    fs.rmSync(folder, { recursive: true });
  });
});
