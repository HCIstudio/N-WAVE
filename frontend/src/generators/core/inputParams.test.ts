import type { Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import type { NodeData } from "../../components/nodes/BaseNode";
import { fileInputData } from "../../utils/inputFiles";
import { generateNextflowScript } from "./generateNextflowScript";

const files = (...names: string[]) => names.map((name) => ({ name, size: 1, content: "x" })) as NonNullable<NodeData["files"]>;
const node = (id: string, type: string, data: Partial<NodeData>) =>
  ({ id, type, position: { x: 0, y: 0 }, data }) as unknown as Node<NodeData>;
const paramsOf = (...nodes: Node<NodeData>[]) =>
  [...generateNextflowScript(nodes, [], "wf", "results").matchAll(/^params\.(\S+) =/gm)].map((match) => match[1]);

describe("the parameters of input nodes", () => {
  it("doesn't name them after the label the panel writes for the files chosen", () => {
    expect(paramsOf(node("a", "fileInput", fileInputData(files("a.txt"))))).toEqual(["outdir", "inputdir", "files"]);
    const two = fileInputData(files("a.txt", "b.txt"));
    expect(paramsOf(node("a", "fileInput", two), node("b", "fileInput", two))).toEqual(["outdir", "inputdir", "files", "files_2"]);
  });

  it("gives a name of its own to a label that starts with a digit or is taken", () => {
    const input = (label: string) => node("a", "fileInput", { ...fileInputData(files("a.txt")), label });
    expect(paramsOf(input("Raw reads"))).toContain("raw_reads");
    expect(paramsOf(input("10x reads"))).toContain("input_10x_reads");
    expect(paramsOf(input("outdir"))).toEqual(["outdir", "inputdir", "input_outdir"]);
    const parameters = node("p", "parameters", {
      label: "Parameters",
      parameters: [{ id: "1", name: "reads", type: "text", value: "x" }],
    } as unknown as Partial<NodeData>);
    expect(paramsOf(input("Reads"), parameters).filter((name) => name.endsWith("reads")).sort()).toEqual(["input_reads", "reads"]);
  });
});
