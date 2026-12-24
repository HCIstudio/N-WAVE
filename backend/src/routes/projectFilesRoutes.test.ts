import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// The files of an imported project kept with its workflow, on disk under the
// data folder; the workflows themselves in an in-memory fake.
const { store, WorkflowModelMock } = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();
  let nextId = 1;
  const toId = () => (nextId++).toString(16).padStart(24, "0");

  class WorkflowModelMock {
    [key: string]: unknown;

    constructor(data: Record<string, unknown>) {
      Object.assign(this, { nodes: [], edges: [], ...data, _id: toId() });
    }

    async save() {
      store.set(String(this._id), { ...this });
      return this;
    }

    static async findById(id: string) {
      return store.get(id) ?? null;
    }

    static async exists(filter: { _id: string }) {
      return store.has(filter._id) ? { _id: filter._id } : null;
    }

    static async findByIdAndDelete(id: string) {
      const existing = store.get(id) ?? null;
      store.delete(id);
      return existing;
    }
  }

  return { store, WorkflowModelMock };
});

vi.mock("../models/WorkflowModel", () => ({ default: WorkflowModelMock }));

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-project-files-"));
// A hidden folder, as the default results/.nwave is.
const dataDir = path.join(tempDir, ".nwave");
process.env.NWAVE_DATA_DIR = dataDir;

const { createApp } = await import("../app");
const { copyProjectFilesInto, MAX_PROJECT_FILE_BYTES, writeProjectScripts } = await import("../workflows/projectFiles");

const app = createApp();

const put = (id: string, filePath: string, content: string | Buffer) =>
  request(app)
    .put(`/api/workflows/${id}/project-files/${filePath}`)
    .set("Content-Type", "application/octet-stream")
    .send(Buffer.isBuffer(content) ? content : Buffer.from(content));

const create = async (): Promise<string> =>
  (await request(app).post("/api/workflows").send({ nodes: [], edges: [] }).expect(201)).body._id;

describe("/api/workflows/:id/project-files", () => {
  beforeEach(() => {
    store.clear();
    fs.rmSync(path.join(dataDir, "project-files"), { recursive: true, force: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterAll(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  it("keeps files by path, lists them and gives their bytes back", async () => {
    const id = await create();
    await put(id, "lib/WorkflowMain.groovy", "class WorkflowMain {}").expect(204);
    await put(id, "assets/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0])).expect(204);
    const list = await request(app).get(`/api/workflows/${id}/project-files`).expect(200);
    expect(list.body).toEqual({
      files: [
        { path: "assets/logo.png", bytes: 5 },
        { path: "lib/WorkflowMain.groovy", bytes: 21 },
      ],
      bytes: 26,
    });
    const file = await request(app)
      .get(`/api/workflows/${id}/project-files/assets/logo.png`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect([...(file.body as Buffer)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0]);
    await request(app).get(`/api/workflows/${id}/project-files/assets/missing.png`).expect(404);
  });

  it("has none for a built-in demo", async () => {
    const res = await request(createApp()).get("/api/workflows/builtin%3Ademo-basic/project-files");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ files: [], bytes: 0 });
  });

  it("removes one file, and the folders it leaves empty", async () => {
    const id = await create();
    await put(id, "bin/greet.sh", "echo hi").expect(204);
    await put(id, "assets/names.txt", "Ada").expect(204);
    await request(app).delete(`/api/workflows/${id}/project-files/bin/greet.sh`).expect(204);
    await request(app).delete(`/api/workflows/${id}/project-files/bin/greet.sh`).expect(404);
    await request(app).delete(`/api/workflows/${id}/project-files/..%2Fsecret`).expect(404);
    const list = await request(app).get(`/api/workflows/${id}/project-files`).expect(200);
    expect(list.body.files).toEqual([{ path: "assets/names.txt", bytes: 3 }]);
    expect(fs.existsSync(path.join(dataDir, "project-files", id, "bin"))).toBe(false);
  });

  it("refuses paths outside the project, hidden files, other content and unknown workflows", async () => {
    const id = await create();
    await put(id, "..%2Fescape.txt", "x").expect(400);
    await put(id, ".github/ci.yml", "x").expect(400);
    await put(id, "lib/%2E%2E/x", "x").expect(400);
    await request(app)
      .put(`/api/workflows/${id}/project-files/lib/a.groovy`)
      .set("Content-Type", "application/json")
      .send({ a: 1 })
      .expect(400);
    await put("ffffffffffffffffffffffff", "lib/a.groovy", "x").expect(404);
    await put("not-an-id", "lib/a.groovy", "x").expect(400);
    expect(fs.existsSync(path.join(dataDir, "escape.txt"))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, "project-files", "escape.txt"))).toBe(false);
  });

  it("keeps N-WAVE's own files of a project (.nwave/), but never runs them", async () => {
    const id = await create();
    await put(id, ".nwave/imported-source.json", "{}").expect(204);
    await put(id, ".nwave", "x").expect(400);
    await put(id, "lib/.nwave/x", "x").expect(400);
    const listed = await request(app).get(`/api/workflows/${id}/project-files`).expect(200);
    expect(listed.body.files).toEqual([{ path: ".nwave/imported-source.json", bytes: 2 }]);
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-run-"));
    try {
      expect(copyProjectFilesInto(id, runDir)).toBe(0);
      expect(fs.existsSync(path.join(runDir, ".nwave"))).toBe(false);
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  });

  it("writes an imported project's own scripts next to a run's script, only inside its folder", () => {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-run-"));
    try {
      const written = writeProjectScripts(runDir, {
        "subworkflows/local/fetch/main.nf": "workflow FETCH {}",
        "workflows/main.nf": "workflow MAIN {}",
        "../escape.nf": "x",
        ".nwave/imported-source.json": "{}",
      });
      expect(written).toBe(2);
      expect(fs.readFileSync(path.join(runDir, "subworkflows/local/fetch/main.nf"), "utf8")).toBe("workflow FETCH {}");
      expect(fs.existsSync(path.join(runDir, "..", "escape.nf"))).toBe(false);
      expect(fs.existsSync(path.join(runDir, ".nwave"))).toBe(false);
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  });

  it("refuses a file larger than a project may keep", async () => {
    const id = await create();
    await put(id, "assets/big.bin", Buffer.alloc(MAX_PROJECT_FILE_BYTES + 1)).expect(413);
  });

  it("removes the files with their workflow, and copies them with it", async () => {
    const id = await create();
    await put(id, "bin/run.sh", "#!/bin/sh\necho hi\n").expect(204);
    const copy = await request(app).post(`/api/workflows/${id}/duplicate`).expect(201);
    const copied = await request(app).get(`/api/workflows/${copy.body._id}/project-files`).expect(200);
    expect(copied.body.files).toEqual([{ path: "bin/run.sh", bytes: 18 }]);
    await request(app).delete(`/api/workflows/${id}`).expect(200);
    const gone = await request(app).get(`/api/workflows/${id}/project-files`).expect(200);
    expect(gone.body.files).toEqual([]);
    // The copy keeps its own.
    const kept = await request(app).get(`/api/workflows/${copy.body._id}/project-files`).expect(200);
    expect(kept.body.files).toHaveLength(1);
  });

  it("puts the files next to a run's script, bin/ executable, without replacing what is there", async () => {
    const id = await create();
    await put(id, "bin/run.sh", "#!/bin/sh\n").expect(204);
    await put(id, "assets/schema.json", "{}").expect(204);
    await put(id, "README.md", "the project's").expect(204);
    // Shown in the Project panel, never read by a run.
    await put(id, "nextflow.config", "plugins { id 'nf-schema' }").expect(204);
    await put(id, "conf/base.config", "process { cpus = 2 }").expect(204);
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-run-"));
    try {
      fs.writeFileSync(path.join(runDir, "README.md"), "N-WAVE's");
      expect(copyProjectFilesInto(id, runDir)).toBe(3);
      expect(fs.existsSync(path.join(runDir, "nextflow.config"))).toBe(false);
      expect(fs.existsSync(path.join(runDir, "conf/base.config"))).toBe(true);
      expect(fs.readFileSync(path.join(runDir, "assets/schema.json"), "utf8")).toBe("{}");
      expect(fs.readFileSync(path.join(runDir, "README.md"), "utf8")).toBe("N-WAVE's");
      expect(fs.statSync(path.join(runDir, "bin/run.sh")).mode & 0o111).not.toBe(0);
      expect(copyProjectFilesInto("not/an/id", runDir)).toBe(0);
      // A project run as written has its own config too.
      expect(copyProjectFilesInto(id, runDir, { withConfig: true })).toBe(1);
      expect(fs.readFileSync(path.join(runDir, "nextflow.config"), "utf8")).toBe("plugins { id 'nf-schema' }");
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  });

  it("puts the project's own nf-core components in place of the catalog's, but those the nodes need from the catalog", async () => {
    const id = await create();
    await put(id, "modules/nf-core/fastqc/main.nf", "project fastqc").expect(204);
    await put(id, "modules/nf-core/fastqc/fastqc.diff", "patch").expect(204);
    await put(id, "modules/nf-core/samtools/sort/main.nf", "project sort").expect(204);
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "nwave-run-"));
    try {
      // What the run installed from the catalog.
      for (const module of ["fastqc", "samtools/sort"]) {
        fs.mkdirSync(path.join(runDir, "modules/nf-core", module), { recursive: true });
        fs.writeFileSync(path.join(runDir, "modules/nf-core", module, "main.nf"), "catalog");
        fs.writeFileSync(path.join(runDir, "modules/nf-core", module, "environment.yml"), "catalog");
      }
      expect(
        copyProjectFilesInto(id, runDir, { ownComponents: true, catalogComponents: ["modules/nf-core/samtools/sort"] })
      ).toBe(2);
      const read = (file: string) => fs.readFileSync(path.join(runDir, file), "utf8");
      expect(read("modules/nf-core/fastqc/main.nf")).toBe("project fastqc");
      expect(read("modules/nf-core/fastqc/fastqc.diff")).toBe("patch");
      expect(fs.existsSync(path.join(runDir, "modules/nf-core/fastqc/environment.yml"))).toBe(false);
      expect(read("modules/nf-core/samtools/sort/main.nf")).toBe("catalog");
      expect(read("modules/nf-core/samtools/sort/environment.yml")).toBe("catalog");
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  });
});
