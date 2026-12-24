import { describe, expect, it, vi } from "vitest";

const readImportedSourceOf = vi.fn();
vi.mock("../../api/projectFiles", async (original) => ({
  ...(await original<typeof import("../../api/projectFiles")>()),
  readImportedSourceOf: (...args: unknown[]) => readImportedSourceOf(...args),
}));

const { usesOwnConfig } = await import("./workflowExport");

const imported = (files: Record<string, string>, main = "main.nf") => readImportedSourceOf.mockResolvedValue({ main, files });
const source = { workflowId: "w1", sourceFormat: "nextflow" as const };

describe("usesOwnConfig", () => {
  it("is so for an imported project that runs as written and has a config", async () => {
    imported({ "main.nf": "workflow { println 'a' }", "nextflow.config": "params.a = 1" });
    expect(await usesOwnConfig(source)).toBe(true);
  });

  it("isn't without a config, with the main script in a subfolder, or for a DSL1 script", async () => {
    imported({ "main.nf": "workflow { println 'a' }" });
    expect(await usesOwnConfig(source)).toBe(false);
    imported({ "src/main.nf": "workflow { println 'a' }", "nextflow.config": "" }, "src/main.nf");
    expect(await usesOwnConfig(source)).toBe(false);
    imported({ "main.nf": "process A { script: 'true' }", "nextflow.config": "" });
    expect(await usesOwnConfig(source)).toBe(false);
  });

  it("isn't for a workflow built in N-WAVE, whose files aren't asked for", async () => {
    readImportedSourceOf.mockClear();
    expect(await usesOwnConfig({ workflowId: "w1", sourceFormat: undefined })).toBe(false);
    expect(readImportedSourceOf).not.toHaveBeenCalled();
  });
});
