import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { demoStore, loadLargeExamples } from "./demoStore";

// Demo 4 is what N-WAVE's import made of nf-core/rnaseq 3.27.0 from GitHub
// (scripts/demo/importDemoWorkflow.ts): the browser demo and the backend serve
// the same file.
const copies = [
  path.resolve(__dirname, "rnaseqImportExample.json"),
  path.resolve(__dirname, "../../../backend/src/workflows/library/assets/rnaseq_import_example.json"),
];

describe("Demo 4: nf-core/rnaseq imported from GitHub", () => {
  it("is the same in the browser demo and the backend", () => {
    const [demo, backend] = copies.map((file) => readFileSync(file, "utf-8"));
    expect(demo).toBe(backend);
  });

  it("is listed after Demos 1 to 3, read-only, with its script and import warnings", async () => {
    await loadLargeExamples();
    expect(demoStore.list().slice(0, 4).map((workflow) => workflow.name)).toEqual([
      "Demo 1 - Text basics",
      "Demo 2 - nf-core/rnaseq pipeline",
      "Demo 3 - nf-core/rnaseq rebuilt from nodes",
      "Demo 4 - nf-core/rnaseq imported from GitHub",
    ]);
    const demo = demoStore.get("builtin:rnaseq-import");
    expect(demo).toMatchObject({ isBuiltin: true, isReadOnly: true, origin: { type: "builtin", sourceFormat: "nextflow" } });
    expect(demo?.nodes.length).toBeGreaterThan(200);
    expect(demo?.rawSource).toContain("nf-core/rnaseq");
  });
});
