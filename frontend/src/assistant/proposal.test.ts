import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import type { AssistantResponse } from "../api/assistant";
import { generateNextflowScript } from "../generators/core/generateNextflowScript";
import { prepareAssistantProposal } from "./proposal";

const nodes: Node<NodeData>[] = [{ id: "reads", type: "fileInput", position: { x: 0, y: 0 },
  data: { label: "Reads", outputs: [{ name: "ch_files_out" }] } }];
const proposal = (operations: NonNullable<AssistantResponse["proposal"]>["operations"]) => ({ summary: "Change the graph", operations });

describe("assistant proposal application", () => {
  it("adds a registered node and connects its real handles", () => {
    const result = prepareAssistantProposal(proposal([
      { type: "addNode", ref: "new:filter", definitionId: "filter", settings: { filterText: "adapter" } },
      { type: "addEdge", source: "reads", sourceHandle: "ch_files_out", target: "new:filter", targetHandle: "in" },
    ]), nodes, []);
    expect(result.nodes).toHaveLength(2);
    expect(result.nodes[1].data).toMatchObject({ operatorType: "filter", filterText: "adapter" });
    expect(result.edges[0]).toMatchObject({ source: "reads", target: result.nodes[1].id,
      sourceHandle: "ch_files_out", targetHandle: "in" });
    expect(generateNextflowScript(result.nodes, result.edges, "Assistant test", "results")).toContain("process");
    expect(nodes).toHaveLength(1);
  });

  it("rejects unknown handles and unsafe settings without changing the canvas", () => {
    expect(() => prepareAssistantProposal(proposal([
      { type: "addNode", ref: "new:filter", definitionId: "filter" },
      { type: "addEdge", source: "reads", target: "new:filter", targetHandle: "missing" },
    ]), nodes, [])).toThrow(/no input port/);
    expect(() => prepareAssistantProposal(proposal([
      { type: "addNode", ref: "new:filter", definitionId: "filter", settings: { source: "rm -rf /" } },
    ]), nodes, [])).toThrow(/not supported/);
    expect(nodes).toHaveLength(1);
  });

  it("connects a new filter into Merge and keeps its supported join operation", () => {
    const merge: Node<NodeData> = { id: "merge-1", type: "operator", position: { x: 400, y: 0 },
      data: { label: "Merge", operatorType: "merge", mergeOperation: "join",
        inputs: [{ name: "in", multiple: true }], outputs: [{ name: "out" }] } };
    const result = prepareAssistantProposal(proposal([
      { type: "addNode", ref: "new:fly", definitionId: "filter", settings: { filterText: "fly" } },
      { type: "addEdge", source: "reads", target: "new:fly", sourceHandle: "ch_files_out", targetHandle: "in" },
      { type: "addEdge", source: "new:fly", target: "merge-1", sourceHandle: "out", targetHandle: "in" },
    ]), [...nodes, merge], []);
    expect(result.edges[1]).toMatchObject({ source: result.nodes[2].id, target: "merge-1", targetHandle: "in" });
    expect(result.nodes[1].data.mergeOperation).toBe("join");
    expect(() => prepareAssistantProposal(proposal([
      { type: "updateNode", nodeId: "merge-1", settings: { mergeOperation: "concatenate" } },
    ]), [...nodes, merge], [])).toThrow(/mergeOperation setting is not supported/);
  });

  it("uses FastQC output handles rather than the node label for display connections", () => {
    const fastqc: Node<NodeData> = { id: "fastqc-1", type: "process", position: { x: 200, y: 0 },
      data: { label: "fastqc", outputs: [{ name: "html" }, { name: "zip" }, { name: "versions_fastqc" }], inputs: [{ name: "reads" }] } };
    const operations: NonNullable<AssistantResponse["proposal"]>["operations"] = [
      { type: "addNode", ref: "new:html", definitionId: "outputDisplay" },
      { type: "addNode", ref: "new:zip", definitionId: "outputDisplay" },
      { type: "addNode", ref: "new:versions", definitionId: "outputDisplay" },
      { type: "addEdge", source: "fastqc-1", sourceHandle: "html", target: "new:html", targetHandle: "in" },
      { type: "addEdge", source: "fastqc-1", sourceHandle: "zip", target: "new:zip", targetHandle: "in" },
      { type: "addEdge", source: "fastqc-1", sourceHandle: "versions_fastqc", target: "new:versions", targetHandle: "in" },
    ];
    expect(prepareAssistantProposal(proposal(operations), [fastqc], []).edges).toHaveLength(3);
    expect(() => prepareAssistantProposal(proposal([
      ...operations.slice(0, 3),
      { type: "addEdge", source: "fastqc-1", sourceHandle: "fastqc [fastqc-1]", target: "new:html", targetHandle: "in" },
    ]), [fastqc], [])).toThrow(/no output port named/);
  });
});
