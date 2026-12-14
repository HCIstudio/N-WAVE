import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";

const app = createApp();
const payload = {
  intent: "propose", question: "Add a filter after reads",
  consent: { filePreviews: false, onlineDocs: false },
  workflow: {
    nodes: [{ id: "reads", type: "fileInput", label: "Reads", inputs: [], outputs: [{ name: "ch_files_out" }],
      settings: {}, files: [{ name: "reads.fastq", size: 4, preview: "SECRET" }] }],
    edges: [],
    availableNodes: [{ id: "filter", label: "Filter", description: "Filter files by text", type: "operator",
      inputs: [{ name: "in" }], outputs: [{ name: "out" }], editableSettings: ["filterText"] }],
  },
};
const mergePayload = { ...payload, question: "Add a fly filter and merge its output", workflow: {
  ...payload.workflow,
  nodes: [...payload.workflow.nodes, { id: "merge-1", type: "operator", label: "Merge", definitionId: "merge",
    inputs: [{ name: "in", multiple: true }], outputs: [{ name: "out" }], settings: { mergeOperation: "join" } }],
  availableNodes: [...payload.workflow.availableNodes, { id: "merge", label: "Merge", description: "Merge files", type: "operator",
    inputs: [{ name: "in", multiple: true }], outputs: [{ name: "out" }], editableSettings: ["mergeOperation"] }],
} };

afterEach(() => {
  delete process.env.NWAVE_OLLAMA_MODEL;
  vi.unstubAllGlobals();
});

describe("POST /api/assistant/messages", () => {
  it("defaults missing consent to no previews or online lookup", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const requestBody = JSON.parse(String(init.body));
      expect(requestBody.messages[1].content).not.toContain("SECRET");
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Review the reads.", confidence: "medium", citations: [],
      }) } }) };
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages")
      .send({ ...payload, consent: undefined, intent: "explain" }).expect(200);
    expect(response.body.explanation).toBe("Review the reads.");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("accepts legacy canvas nodes without sending uploaded content to the model", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const context = JSON.parse(String(init.body)).messages[1].content;
      expect(context).toContain('"label": "Reads"');
      expect(context).toContain('"name": "ch_files_out"');
      expect(context).not.toContain("SECRET");
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Add a filter to the reads.", confidence: "medium", citations: [],
        proposal: { summary: "Filter reads", operations: [
          { type: "addNode", ref: "new:filter", definitionId: "filter", settings: { filterText: "adapter" } },
          { type: "addEdge", source: "reads", target: "new:filter", sourceHandle: "ch_files_out", targetHandle: "in" },
        ] },
      }) } }) };
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send({
      ...payload, consent: undefined, workflow: { ...payload.workflow,
        nodes: [{ id: "reads", type: "fileInput", position: { x: 0, y: 0 }, data: {
          label: "Reads", outputs: [{ name: "ch_files_out", isConnectable: true }],
          files: [{ name: "reads.fastq", size: 4, content: "SECRET" }],
        } }],
      },
    }).expect(200);
    expect(response.body.proposal.operations).toHaveLength(2);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("accepts a concrete node proposal while withholding unapproved previews", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      const requestBody = JSON.parse(String(init.body));
      expect(requestBody.messages[1].content).not.toContain("SECRET");
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Add a filter to the reads.", confidence: "medium", citations: [{ id: "node:reads", note: "Input reads." }],
        proposal: { summary: "Filter reads", operations: [
          { type: "addNode", ref: "new:filter", definitionId: "filter", settings: { filterText: "adapter" } },
          { type: "addEdge", source: "reads", target: "new:filter", sourceHandle: "ch_files_out", targetHandle: "in" },
        ] },
      }) } }) };
    });
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send(payload).expect(200);
    expect(response.body.proposal.operations).toHaveLength(2);
    expect(response.body.promptVersion).toBe("ai-companion/6");
  });

  it("resolves a FastQC catalog citation before validating a proposal", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ message: { content: JSON.stringify({
      explanation: "Add FastQC.", confidence: "medium", citations: [],
      proposal: { summary: "Add FastQC", operations: [
        { type: "addNode", ref: "new:qc", definitionId: "catalog:nf-core/fastqc" },
      ] },
    }) } }) })));
    const response = await request(app).post("/api/assistant/messages")
      .send({ ...payload, question: "Add FastQC for reads" }).expect(200);
    expect(response.body.proposal.operations.some((operation: { type: string; definitionId?: string }) =>
      operation.type === "addNode" && operation.definitionId === "nf-core/fastqc")).toBe(true);
  });

  it("rejects a proposal to add a node outside the current library", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ message: { content: JSON.stringify({
      explanation: "Add an invented node.", confidence: "low", citations: [],
      proposal: { summary: "Invent", operations: [{ type: "addNode", ref: "new:x", definitionId: "invented" }] },
    }) } }) })));
    await request(app).post("/api/assistant/messages").send(payload).expect(422);
  });

  it("retries a well-formed proposal that names an unavailable node", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Add a node.", confidence: "medium", citations: [],
        proposal: { summary: "First try", operations: [{ type: "addNode", ref: "new:x", definitionId: "invented" }] },
      }) } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Add a filter.", confidence: "medium", citations: [],
        proposal: { summary: "Corrected", operations: [
          { type: "addNode", ref: "new:x", definitionId: "filter", settings: { filterText: "adapter" } },
          { type: "addEdge", source: "reads", target: "new:x", sourceHandle: "ch_files_out", targetHandle: "in" },
        ] },
      }) } }) });
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send(payload).expect(200);
    expect(response.body.proposal.summary).toBe("Corrected");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("repairs an unsupported Merge setting and a missing branch connection before showing a proposal", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const invalid = { explanation: "Add a fly branch.", confidence: "medium", citations: [],
      proposal: { summary: "Add fly to Merge", operations: [
        { type: "addNode", ref: "new:fly", definitionId: "filter", settings: { filterText: "fly" } },
        { type: "addEdge", source: "reads", target: "new:fly", sourceHandle: "ch_files_out", targetHandle: "in" },
        { type: "updateNode", nodeId: "merge-1", settings: { mergeOperation: "concatenate" } },
      ] } };
    const corrected = { ...invalid, proposal: { summary: "Connect fly to Merge", operations: [
      { type: "addNode", ref: "new:fly", definitionId: "filter", settings: { filterText: "fly" } },
      { type: "addEdge", source: "reads", target: "new:fly", sourceHandle: "ch_files_out", targetHandle: "in" },
      { type: "addEdge", source: "new:fly", target: "merge-1", sourceHandle: "out", targetHandle: "in" },
    ] } };
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify(invalid) } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify(corrected) } }) });
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send(mergePayload).expect(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body)).messages[1].content).toContain('mergeOperation must be "join"');
    expect(response.body.proposal.operations).toEqual(corrected.proposal.operations);
  });

  it("withholds a Merge update that still leaves its new branch disconnected", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const disconnected = { explanation: "Add a fly branch.", confidence: "medium", citations: [],
      proposal: { summary: "Add fly to Merge", operations: [
        { type: "addNode", ref: "new:fly", definitionId: "filter", settings: { filterText: "fly" } },
        { type: "addEdge", source: "reads", target: "new:fly", sourceHandle: "ch_files_out", targetHandle: "in" },
        { type: "updateNode", nodeId: "merge-1", settings: { mergeOperation: "join" } },
      ] } };
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ message: { content: JSON.stringify(disconnected) } }) }));
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send(mergePayload).expect(422);
    expect(response.body.message).toContain("not connected to Merge.in");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("asks for a concrete Filter condition before returning a new Filter proposal", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const incomplete = { explanation: "Add a fly filter.", confidence: "medium", citations: [],
      proposal: { summary: "Add a filter", operations: [{ type: "addNode", ref: "new:fly", definitionId: "filter" }] } };
    const corrected = { ...incomplete, proposal: { ...incomplete.proposal,
      operations: [
        { type: "addNode", ref: "new:fly", definitionId: "filter", settings: { filterText: "fly" } },
        { type: "addEdge", source: "reads", target: "new:fly", sourceHandle: "ch_files_out", targetHandle: "in" },
      ] } };
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify(incomplete) } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify(corrected) } }) });
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send(mergePayload).expect(200);
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body)).messages[1].content).toContain("nonempty filterText");
    expect(response.body.proposal.operations[0].settings.filterText).toBe("fly");
  });

  it("withholds a Filter connected to Merge but missing its input", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const incomplete = { explanation: "Add a fly branch.", confidence: "medium", citations: [],
      proposal: { summary: "Add fly to Merge", operations: [
        { type: "addNode", ref: "new:fly", definitionId: "filter", settings: { filterText: "fly" } },
        { type: "addEdge", source: "new:fly", target: "merge-1", sourceHandle: "out", targetHandle: "in" },
      ] } };
    const fetcher = vi.fn(async () => ({ ok: true, json: async () => ({ message: { content: JSON.stringify(incomplete) } }) }));
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send(mergePayload).expect(422);
    expect(response.body.message).toContain("incoming connection");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("repairs a FastQC node label used as an output handle", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fastqcId = "fastqc-1";
    const fastqcPayload = { ...payload, question: "Display the FastQC HTML, ZIP, and versions outputs", workflow: {
      ...payload.workflow,
      nodes: [...payload.workflow.nodes, { id: fastqcId, type: "process", label: "fastqc", definitionId: "nf-core/fastqc",
        inputs: [{ name: "reads" }], outputs: [{ name: "html" }, { name: "zip" }, { name: "versions_fastqc" }], settings: {} }],
      availableNodes: [...payload.workflow.availableNodes, { id: "outputDisplay", label: "Display Output", description: "Display files", type: "outputDisplay",
        inputs: [{ name: "in" }], outputs: [], editableSettings: [] }],
    } };
    const displays = [
      { type: "addNode", ref: "new:html", definitionId: "outputDisplay", label: "FastQC HTML" },
      { type: "addNode", ref: "new:zip", definitionId: "outputDisplay", label: "FastQC ZIP" },
      { type: "addNode", ref: "new:versions", definitionId: "outputDisplay", label: "FastQC Versions" },
    ];
    const invalid = { explanation: "Display the reports.", confidence: "medium", citations: [],
      proposal: { summary: "Display FastQC outputs", operations: [
        ...displays,
        { type: "addEdge", source: fastqcId, sourceHandle: `fastqc [${fastqcId}]`, target: "new:html", targetHandle: "in" },
      ] } };
    const corrected = { ...invalid, proposal: { summary: "Display FastQC outputs", operations: [
      ...displays,
      { type: "addEdge", source: fastqcId, sourceHandle: "html", target: "new:html", targetHandle: "in" },
      { type: "addEdge", source: fastqcId, sourceHandle: "zip", target: "new:zip", targetHandle: "in" },
      { type: "addEdge", source: fastqcId, sourceHandle: "versions_fastqc", target: "new:versions", targetHandle: "in" },
    ] } };
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify(invalid) } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify(corrected) } }) });
    vi.stubGlobal("fetch", fetcher);
    const response = await request(app).post("/api/assistant/messages").send(fastqcPayload).expect(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetcher.mock.calls[1][1].body)).messages[1].content).toContain("Valid outputs are: html, zip, versions_fastqc");
    expect(response.body.proposal.operations).toEqual(corrected.proposal.operations);
  });
});
