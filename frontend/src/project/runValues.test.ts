import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../components/nodes/BaseNode";
import { runValuesOf, withRunValues } from "./runValues";

const params = (id: string, parameters: Array<{ name: string; type: string; value: string }>) =>
  ({ id, type: "parameters", position: { x: 0, y: 0 }, data: { label: "Parameters", parameters } }) as unknown as Node<NodeData>;
const step = { id: "s", type: "process", position: { x: 0, y: 0 }, data: { label: "S" } } as Node<NodeData>;

describe("values from the project's config in runs", () => {
  it("takes plain values, not code, not N-WAVE's own names", () => {
    const entries = [
      { name: "input", value: "'samples.csv'", file: "nextflow.config" },
      { name: "outdir", value: "'out'", file: "nextflow.config" },
      { name: "max_reads", value: "10", file: "nextflow.config" },
      { name: "skip_qc", value: "false", file: "nextflow.config" },
      { name: "genome_dir", value: "params.igenomes_base + '/x'", file: "nextflow.config" },
      { name: "multiqc_title", value: "null", file: "nextflow.config" },
      { name: "adapters", value: "\"${projectDir}/assets/a.fa\"", file: "nextflow.config" },
    ];
    const lookup = (name: string) => (name === "igenomes_base" ? "'s3://ngi'" : undefined);
    expect(runValuesOf(entries, lookup)).toEqual({
      values: [
        { name: "input", type: "text", value: "samples.csv" },
        { name: "max_reads", type: "number", value: "10" },
        { name: "skip_qc", type: "boolean", value: "false" },
        { name: "genome_dir", type: "text", value: "s3://ngi/x" },
      ],
      code: ["adapters"],
    });
  });

  it("puts them in the Parameters node that sets them, else the first, replacing what it has", () => {
    const nodes = [step, params("p1", [{ name: "a", type: "text", value: "old" }]), params("p2", [{ name: "b", type: "number", value: "1" }])];
    const result = withRunValues(
      nodes,
      [
        { name: "a", type: "text", value: "new" },
        { name: "b", type: "number", value: "1" },
        { name: "c", type: "boolean", value: "true" },
      ],
      () => {
        throw new Error("not needed");
      },
    );
    expect(result).toMatchObject({ nodeId: "p1", added: 1, changed: 1 });
    expect((result.nodes[1].data as { parameters: unknown[] }).parameters).toEqual([
      { name: "a", type: "text", value: "new" },
      { name: "c", type: "boolean", value: "true" },
    ]);
    expect(result.nodes[2]).toBe(nodes[2]);
    expect(result.nodes[0]).toBe(step);
  });

  it("makes a Parameters node when the workflow has none", () => {
    const result = withRunValues([step], [{ name: "input", type: "text", value: "a.csv" }], () => params("new", []));
    expect(result.nodes.map((node) => node.id)).toEqual(["s", "new"]);
    expect(result).toMatchObject({ nodeId: "new", added: 1, changed: 0 });
    expect(result.nodes[1].data.subtitle).toBeTruthy();
  });
});
