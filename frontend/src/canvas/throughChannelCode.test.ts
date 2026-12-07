import type { Edge, Node } from "@xyflow/react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { codeSignature } from "../analysis/analysis";
import type { NodeData } from "../components/nodes/BaseNode";
import { generateNextflowScript } from "../generators/core/generateNextflowScript";
import { importNextflowScript } from "../workflows/import/importScript";
import { isChannelCode, throughChannelCode } from "./canvasViews";
import { useCanvasView } from "./useCanvasView";

// Two steps, the second reading the first's output mixed with the reads: channel code between them.
const script = `
process TRIM {
  input:
  path reads
  output:
  path "trimmed.txt", emit: trimmed
  script:
  """
  cat $reads > trimmed.txt
  """
}

process ALIGN {
  input:
  path reads
  output:
  path "aligned.txt"
  script:
  """
  cat $reads > aligned.txt
  """
}

workflow {
  ch_reads = Channel.fromPath(params.reads)
  TRIM(ch_reads)
  ch_trimmed = TRIM.out.trimmed.mix(ch_reads).map { it }
  ALIGN(ch_trimmed)
}
`;

describe("hiding channel code (#315)", () => {
  const { nodes, edges } = importNextflowScript(script) as { nodes: Node<NodeData>[]; edges: Edge[] };
  const id = (label: string) => nodes.find((node) => node.data.label === label)?.id;

  it("hides the channel code and connects the steps straight through it", () => {
    const code = nodes.filter(isChannelCode);
    expect(code.length).toBeGreaterThan(0);
    const through = throughChannelCode(nodes, edges);
    expect([...through.hidden].sort()).toEqual(code.map((node) => node.id).sort());
    const trimToAlign = through.edges.filter((edge) => edge.source === id("TRIM") && edge.target === id("ALIGN"));
    expect(trimToAlign).toHaveLength(1);
    const [line] = trimToAlign;
    expect(line.type).toBe("derived");
    expect(line.deletable).toBe(false);
    expect(line.data?.kind).toBe("through");
    // It lists the channel code it goes through, in order.
    expect(line.data?.via).toEqual([{ id: id("ch_trimmed"), label: "ch_trimmed" }]);
    // No connection ends at hidden channel code.
    expect(through.edges.every((edge) => !through.hidden.has(edge.source) && !through.hidden.has(edge.target))).toBe(true);
  });

  it("draws nothing extra with no channel code", () => {
    const steps = nodes.filter((node) => !isChannelCode(node));
    const kept = edges.filter((edge) => steps.some((n) => n.id === edge.source) && steps.some((n) => n.id === edge.target));
    expect(throughChannelCode(steps, kept)).toEqual({ hidden: new Set(), edges: [] });
  });

  it("leaves the script as it is: hiding is only what the canvas draws", () => {
    const before = generateNextflowScript(nodes, edges, "wf", "results");
    const signature = codeSignature(nodes, edges);
    throughChannelCode(nodes, edges);
    expect(generateNextflowScript(nodes, edges, "wf", "results")).toBe(before);
    expect(codeSignature(nodes, edges)).toBe(signature);
  });

  it("is what the canvas draws when hidden", () => {
    const { result } = renderHook(() => useCanvasView(nodes, edges, "wf", { hideChannelCode: true }));
    const shown = result.current.nodes.filter((node) => !node.hidden).map((node) => node.data.label);
    expect(shown.sort()).toEqual(["ALIGN", "TRIM"]);
    const lines = result.current.edges.filter((edge) => !edge.hidden);
    expect(lines.map((edge) => [edge.source, edge.target])).toEqual([[id("TRIM"), id("ALIGN")]]);
  });
});
