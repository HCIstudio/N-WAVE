import { afterEach, describe, expect, it } from "vitest";
import { buildAssistantContext, withRequiredInstallations } from "./assistantController";

const body = {
  intent: "explain" as const, question: "Explain FASTQ quality control",
  consent: { filePreviews: false, onlineDocs: false },
  workflow: {
    nodes: [
      { id: "filter-a", type: "filter", label: "Filter", inputs: [{ name: "in" }], outputs: [{ name: "out" }],
        settings: { filterText: "adapter" }, files: [{ name: "reads.fastq", size: 12, preview: "PRIVATE READS" }] },
      { id: "filter-b", type: "filter", label: "Filter", inputs: [{ name: "in" }], outputs: [{ name: "out" }], settings: {} },
    ],
    edges: [{ id: "only-edge", source: "filter-a", target: "filter-b" }],
    availableNodes: [{ id: "filter", label: "Filter", description: "Filter items", type: "operator",
      inputs: [{ name: "in" }], outputs: [{ name: "out" }], editableSettings: ["filterText"] }],
  },
};

describe("assistant graph context", () => {
  afterEach(() => { delete process.env.NWAVE_OLLAMA_MAX_CONTEXT_CHARS; });
  it("keeps settings and explicit connections while withholding previews without consent", () => {
    const context = JSON.parse(buildAssistantContext(body));
    expect(context.graph.nodes[0]).toMatchObject({ id: "filter-a", citationId: "node:filter-a", settings: { filterText: "adapter" } });
    expect(context.graph.nodes[0]).toMatchObject({ inputHandles: ["in"], outputHandles: ["out"] });
    expect(context.connectionSyntax).toContain("Node labels and citation ids are never handles");
    expect(context.graph.nodes[0].files[0].preview).toBeUndefined();
    expect(context.graph.connections).toEqual([{ id: "only-edge", citationId: "edge:only-edge", source: "filter-a",
      from: "Filter [filter-a]", fromHandle: null, target: "filter-b", to: "Filter [filter-b]", toHandle: null }]);
  });

  it("includes a bounded supplied preview only with consent", () => {
    const context = JSON.parse(buildAssistantContext({ ...body, consent: { filePreviews: true, onlineDocs: false } }));
    expect(context.graph.nodes[0].files[0].preview).toBe("PRIVATE READS");
  });

  it("describes Merge's supported setting value and connection behavior", () => {
    const merge = { id: "merge", label: "Merge", description: "Merge files", type: "operator",
      inputs: [{ name: "in", multiple: true }], outputs: [{ name: "out" }], editableSettings: ["mergeOperation"] };
    const context = JSON.parse(buildAssistantContext({ ...body, workflow: { ...body.workflow,
      availableNodes: [...body.workflow.availableNodes, merge],
    } }));
    expect(context.availableNodes.find((item: { id: string }) => item.id === "merge")).toMatchObject({
      settingOptions: { mergeOperation: ["join"] },
      behavior: expect.stringContaining("Add an edge"),
    });
    expect(context.availableNodes.find((item: { id: string }) => item.id === "filter").behavior).toContain("nonempty filterText");
  });

  it("keeps oversized context valid JSON and reports omitted graph entries", () => {
    process.env.NWAVE_OLLAMA_MAX_CONTEXT_CHARS = "1000";
    const expanded = { ...body, workflow: { ...body.workflow,
      nodes: Array.from({ length: 40 }, (_, index) => ({ id: `node-${index}`, type: "filter", label: `Filter ${index}`,
        inputs: [{ name: "in" }], outputs: [{ name: "out" }], settings: { filterText: "adapter" } })),
      edges: Array.from({ length: 39 }, (_, index) => ({ id: `edge-${index}`, source: `node-${index}`, target: `node-${index + 1}` })),
    } };
    const encoded = buildAssistantContext(expanded);
    expect(encoded.length).toBeLessThanOrEqual(1000);
    const context = JSON.parse(encoded);
    expect(context.omitted.nodes).toBeGreaterThan(0);
  });

  it("adds installation only for a catalog component that is not installed", () => {
    const result = { explanation: "Add FastQC", confidence: "medium", citations: [],
      proposal: { summary: "QC", operations: [{ type: "addNode", ref: "new:qc", definitionId: "nf-core/fastqc" }] } } as Parameters<typeof withRequiredInstallations>[0];
    const entries = [{ id: "nf-core/fastqc", citationId: "catalog:nf-core/fastqc", label: "FastQC",
      description: "Quality control", installed: false, inputs: ["reads"], outputs: ["html"], installable: true }];
    expect(withRequiredInstallations(result, entries).proposal?.operations[0]).toEqual({ type: "installNfCore", id: "nf-core/fastqc" });
    expect(withRequiredInstallations(result, [{ ...entries[0], installed: true }]).proposal?.operations).toHaveLength(1);
  });
});
