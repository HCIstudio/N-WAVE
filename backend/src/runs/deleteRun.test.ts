import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { registerRun, unregisterRun } from "../execution/runRegistry";
import { isDeletableRunDir } from "./deleteRun";
import { listRuns, recordRun } from "./runIndex";

const app = createApp();

/** A run folder as N-WAVE makes one, with a result of `bytes` bytes. */
const makeRunDir = (dir: string, bytes = 10): string => {
  for (const part of ["workflow", "inputs", "results", "nextflow/work/ab"]) {
    fs.mkdirSync(path.join(dir, part), { recursive: true });
  }
  fs.writeFileSync(path.join(dir, "results/out.txt"), "x".repeat(bytes));
  return dir;
};

describe("deleting a run", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-delete-run-"));
    vi.stubEnv("NWAVE_DATA_DIR", path.join(root, "data"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("says what goes, then deletes the folder and the history entry", async () => {
    const dir = makeRunDir(path.join(root, "hello_1"), 100);
    const other = makeRunDir(path.join(root, "hello_2"));
    recordRun("hello_1", dir, { workflowId: "wf" });
    recordRun("hello_2", other, { workflowId: "wf" });

    const described = await request(app).get("/api/execute/runs/hello_1/deletion").expect(200);
    expect(described.body).toEqual({ runs: ["hello_1"], bytes: 100 });

    const deleted = await request(app).delete("/api/execute/runs/hello_1").expect(200);
    expect(deleted.body).toEqual({ runs: ["hello_1"], bytes: 100 });
    expect(fs.existsSync(dir)).toBe(false);
    expect(fs.existsSync(other)).toBe(true);
    expect(listRuns({ workflowId: "wf" }).map((run) => run.id)).toEqual(["hello_2"]);
    await request(app).delete("/api/execute/runs/hello_1").expect(404);
  });

  it("deletes the runs resumed in the same folder with it", async () => {
    const dir = makeRunDir(path.join(root, "hello_1"));
    recordRun("hello_1", dir, { workflowId: "wf" });
    recordRun("hello_2", dir, { workflowId: "wf", resumedFrom: "hello_1" });
    const described = await request(app).get("/api/execute/runs/hello_2/deletion").expect(200);
    expect(described.body.runs).toEqual(["hello_1", "hello_2"]);
    await request(app).delete("/api/execute/runs/hello_2").expect(200);
    expect(listRuns({ workflowId: "wf" })).toEqual([]);
  });

  it("refuses while the run, or one resumed in its folder, goes on", async () => {
    const dir = makeRunDir(path.join(root, "hello_1"));
    recordRun("hello_1", dir);
    recordRun("hello_2", dir, { resumedFrom: "hello_1" });
    registerRun("hello_2", { stop: async () => {} } as never);
    try {
      const refused = await request(app).delete("/api/execute/runs/hello_1").expect(409);
      expect(refused.body.message).toMatch(/still going/);
      expect(fs.existsSync(dir)).toBe(true);
    } finally {
      unregisterRun("hello_2");
    }
  });

  it("takes a run whose folder is gone out of the history", async () => {
    recordRun("gone_1", path.join(root, "gone_1"));
    const deleted = await request(app).delete("/api/execute/runs/gone_1").expect(200);
    expect(deleted.body).toEqual({ runs: ["gone_1"], bytes: 0 });
    expect(listRuns()).toEqual([]);
  });

  it("never deletes a folder that isn't a run folder N-WAVE made", async () => {
    const plain = path.join(root, "not-a-run");
    fs.mkdirSync(plain);
    fs.writeFileSync(path.join(plain, "keep.txt"), "keep");
    recordRun("odd_1", plain);
    await request(app).delete("/api/execute/runs/odd_1").expect(500);
    expect(fs.existsSync(path.join(plain, "keep.txt"))).toBe(true);
    expect(listRuns().map((run) => run.id)).toEqual(["odd_1"]);

    expect(isDeletableRunDir(makeRunDir(path.join(root, "ok_1")))).toBe(true);
    // A folder that holds N-WAVE's data, or the server's working directory.
    makeRunDir(root);
    expect(isDeletableRunDir(root)).toBe(false);
    expect(isDeletableRunDir(process.cwd())).toBe(false);
    expect(isDeletableRunDir("/")).toBe(false);
  });

  it("checks the run id", async () => {
    await request(app).delete("/api/execute/runs/..%2F..").expect(400);
    await request(app).get("/api/execute/runs/missing_1/deletion").expect(404);
  });
});
