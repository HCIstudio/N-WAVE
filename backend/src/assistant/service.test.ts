import { afterEach, describe, expect, it, vi } from "vitest";
import { assistantConfig } from "./config";
import { askAssistant, assistantResponseSchema, explanationResponseSchema, normalizeAssistantResponse } from "./service";

describe("AI companion configuration and response schema", () => {
  afterEach(() => {
    for (const key of ["NWAVE_OLLAMA_URL", "NWAVE_OLLAMA_MODEL", "NWAVE_OLLAMA_TIMEOUT_MS", "NWAVE_OLLAMA_NUM_CTX", "NWAVE_OLLAMA_MAX_CONTEXT_CHARS", "NWAVE_OLLAMA_MAX_OUTPUT_CHARS"]) delete process.env[key];
    vi.unstubAllGlobals();
  });

  it("uses bounded installation settings", () => {
    process.env.NWAVE_OLLAMA_URL = "http://ollama:11434/";
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    process.env.NWAVE_OLLAMA_TIMEOUT_MS = "999999";
    expect(assistantConfig()).toMatchObject({ baseUrl: "http://ollama:11434", model: "local-model", timeoutMs: 300_000, numCtx: 16_384 });
  });

  it("disables thinking and sets a larger context for JSON replies", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body))).toMatchObject({
        model: "local-model", format: "json", think: false,
        options: { num_ctx: 16_384 },
      });
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "A workflow explanation.", confidence: "medium", citations: [],
      }) } }) };
    });
    vi.stubGlobal("fetch", fetcher);
    await askAssistant("explain", "Explain it", "{}");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("includes recent turns when continuing a saved chat", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      expect(request.messages[1].content).toContain('"question":"What is the first step?"');
      expect(request.messages[1].content).toContain('"answer":"It checks reads."');
      expect(request.messages[1].content).toContain("Question: What happens next?");
      return { ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "It filters reads.", confidence: "medium", citations: [],
      }) } }) };
    }));
    await askAssistant("explain", "What happens next?", "{}", [
      { question: "What is the first step?", answer: "It checks reads." },
    ]);
  });

  it("accepts only structured, non-code proposals", () => {
    expect(assistantResponseSchema.parse({ explanation: "Connect the output.", confidence: "medium", citations: [{ id: "workflow", note: "The output is unused." }], proposal: { summary: "Connect two nodes", operations: [{ type: "addEdge", source: "a", target: "b" }] } }).proposal?.operations).toHaveLength(1);
    expect(() => assistantResponseSchema.parse({ explanation: "x", confidence: "high", proposal: { summary: "x", operations: [{ type: "runShell", command: "rm -rf" }] } })).toThrow();
    expect(() => assistantResponseSchema.parse({ explanation: "x", confidence: "high", proposal: { summary: "x", operations: [{ type: "updateNode", nodeId: "a", settings: { source: "process X {}" } }] } })).toThrow();
    expect(assistantResponseSchema.parse({ explanation: "Add QC", confidence: "medium", proposal: { summary: "Add FastQC", operations: [
      { type: "installNfCore", id: "nf-core/fastqc" }, { type: "addNode", ref: "new:qc", definitionId: "nf-core/fastqc" },
      { type: "addEdge", source: "reads", target: "new:qc", sourceHandle: "ch_files_out", targetHandle: "reads" },
    ] } }).proposal?.operations).toHaveLength(3);
    expect(() => assistantResponseSchema.parse({ explanation: "x", confidence: "high", proposal: { summary: "x", operations: [
      { type: "addNode", ref: "new:x", definitionId: "process", settings: { command: "rm -rf /" } },
    ] } })).toThrow();
  });

  it("drops an accidental proposal from explain and debug responses", () => {
    const result = explanationResponseSchema.parse({
      explanation: "This workflow has one step.", confidence: "low",
      proposal: { summary: "Ignored", operations: [{ type: "addNode" }] },
    });
    expect(result).not.toHaveProperty("proposal");
  });

  it("resolves catalog citation ids to exact component ids", () => {
    const context = JSON.stringify({ catalog: [{ id: "nf-core/fastqc", citationId: "catalog:nf-core/fastqc" }] });
    const result = normalizeAssistantResponse({ proposal: { summary: "Add output", operations: [
      { type: "addNode", ref: "new:qc", definitionId: "catalog:nf-core/fastqc" },
      { type: "installNfCore", id: "catalog:nf-core/fastqc" },
    ] } }, context) as { proposal: { operations: Record<string, unknown>[] } };
    expect(result.proposal.operations).toEqual([
      { type: "addNode", ref: "new:qc", definitionId: "nf-core/fastqc" },
      { type: "installNfCore", id: "nf-core/fastqc" },
    ]);
  });

  it("normalizes a model's local node reference and matching edge", () => {
    const result = normalizeAssistantResponse({ proposal: { summary: "Add output", operations: [
      { type: "addNode", ref: "fastqc html", definitionId: "outputDisplay" },
      { type: "addEdge", source: "reads", target: "fastqc html", sourceHandle: "out", targetHandle: "in" },
    ] } }) as { proposal: { operations: Record<string, unknown>[] } };
    expect(result.proposal.operations[0].ref).toBe("new:fastqc_html");
    expect(result.proposal.operations[1].target).toBe("new:fastqc_html");
    expect(() => assistantResponseSchema.parse({ explanation: "Add output", ...result })).not.toThrow();
  });

  it("uses low confidence when a local model omits that field", () => {
    expect(assistantResponseSchema.parse({ explanation: "Connect the branch.", proposal: {
      summary: "Connect it", operations: [{ type: "addEdge", source: "filter", target: "merge" }],
    } }).confidence).toBe("low");
  });

  it("normalizes common local-model names for a new connection", () => {
    const normalized = normalizeAssistantResponse({
      explanation: "Connect the two steps.", confidence: "medium",
      proposal: { summary: "Connect them", operations: [{ type: "add_connection", from: "filter-a", to: "map" }] },
    });
    expect(assistantResponseSchema.parse(normalized).proposal?.operations).toEqual([{
      type: "addEdge", source: "filter-a", sourceHandle: null, target: "map", targetHandle: null,
    }]);
  });

  it("uses raw canvas ids when a model copies a node citation id", () => {
    const normalized = normalizeAssistantResponse({
      explanation: "Connect the steps.", confidence: "medium",
      proposal: { summary: "Connect them", operations: [{ type: "addEdge", source: "node:filter-a", target: "node:map" }] },
    });
    expect(assistantResponseSchema.parse(normalized).proposal?.operations).toMatchObject([
      { type: "addEdge", source: "filter-a", target: "map" },
    ]);
  });

  it("resolves an unambiguous source/target removal to an existing edge id", () => {
    const context = JSON.stringify({ graph: {
      nodes: [{ id: "filter", label: "Filter" }, { id: "merge", label: "Merge" }],
      connections: [{ id: "edge-1", from: "Filter [filter]", to: "Merge [merge]" }],
    } });
    const normalized = normalizeAssistantResponse({
      explanation: "Move it.", confidence: "medium",
      proposal: { summary: "Move edge", operations: [{ type: "removeEdge", source: "filter", target: "merge" }] },
    }, context);
    expect(assistantResponseSchema.parse(normalized).proposal?.operations).toEqual([{ type: "removeEdge", edgeId: "edge-1" }]);
  });

  it("retries malformed local-model JSON once with schema feedback", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: "{invalid" } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Connect reads to QC.", confidence: "medium", citations: [],
        proposal: { summary: "Add QC", operations: [{ type: "add_node", ref: "new:qc", definitionId: "filter" }] },
      }) } }) });
    vi.stubGlobal("fetch", fetcher);
    const result = await askAssistant("propose", "Add QC", "{}");
    expect(result.proposal?.operations).toEqual([{ type: "addNode", ref: "new:qc", definitionId: "filter" }]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("asks once more for concrete operations when a change answer only gives advice", async () => {
    process.env.NWAVE_OLLAMA_MODEL = "local-model";
    const fetcher = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Add a filter.", confidence: "medium", citations: [],
      }) } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ message: { content: JSON.stringify({
        explanation: "Add a filter.", confidence: "medium", citations: [],
        proposal: { summary: "Filter input", operations: [{ type: "addNode", ref: "new:filter", definitionId: "filter" }] },
      }) } }) });
    vi.stubGlobal("fetch", fetcher);
    const result = await askAssistant("propose", "Add a filter", "{}");
    expect(result.proposal?.operations[0]).toMatchObject({ type: "addNode", definitionId: "filter" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
