import { describe, expect, it } from "vitest";
import type { Node } from "@xyflow/react";
import type { NodeData } from "../components/nodes/BaseNode";
import { projectAssistantWorkflow, proposalGraphKey } from "./context";

describe("assistant workflow projection", () => {
  const nodes: Node<NodeData>[] = [
    { id: "reads", type: "fileInput", position: { x: 0, y: 0 }, data: { label: "Reads",
      outputs: [{ name: "ch_files_out" }], files: [
        { name: "reads.fastq", size: 12, content: "ACGT\n", fileType: "fastq" },
        { name: "reads.fastq.gz", size: 30, content: "QUJD", encoding: "base64" },
      ] } },
    { id: "sheet", type: "samplesheet", position: { x: 0, y: 0 }, data: {
      samplesheet: "sample,fastq_1\ns1,reads.fastq", label: "Samplesheet" } },
  ];

  it("sends metadata and structure without file bytes by default", () => {
    const projected = projectAssistantWorkflow(nodes, [], { filePreviews: false });
    expect(projected.nodes[0].files).toEqual([
      { name: "reads.fastq", size: 12, fileType: "fastq" },
      { name: "reads.fastq.gz", size: 30 },
    ]);
    expect(JSON.stringify(projected)).not.toContain("ACGT");
    expect(projected.nodes[1].settings).toMatchObject({ samplesheetColumns: "sample,fastq_1", samplesheetRows: 1 });
    expect(projected.availableNodes.find((item) => item.id === "fileInput")?.outputs).toEqual([{ name: "ch_files_out" }]);
  });

  it("includes short text previews on opt-in but never binary content", () => {
    const projected = projectAssistantWorkflow(nodes, [], { filePreviews: true });
    expect(projected.nodes[0].files?.[0].preview).toBe("ACGT\n");
    expect(projected.nodes[0].files?.[1].preview).toBeUndefined();
    expect(projected.nodes[1].settings.samplesheetPreview).toBe("sample,fastq_1\ns1,reads.fastq");
  });

  it("omits legacy ports without names before the backend validates the request", () => {
    const malformed = [{ ...nodes[0], data: { ...nodes[0].data,
      outputs: [{ label: "unnamed" } as unknown as NonNullable<NodeData["outputs"]>[number]],
    } }];
    expect(projectAssistantWorkflow(malformed, [], { filePreviews: false }).nodes[0].outputs).toEqual([]);
  });

  it("keeps proposals valid across display updates while detecting edits", () => {
    const original = proposalGraphKey(nodes, []);
    expect(proposalGraphKey([{ ...nodes[0], data: { ...nodes[0].data, isHighlight: true } }, nodes[1]], [])).toBe(original);
    expect(proposalGraphKey([{ ...nodes[0], data: { ...nodes[0].data, label: "Other reads" } }, nodes[1]], [])).not.toBe(original);
    expect(proposalGraphKey(nodes, [{ id: "link", source: "reads", target: "sheet" }])).not.toBe(original);
  });
});
