import { describe, expect, it } from "vitest";
import { PROJECT_FILES, PROJECT_SCRIPT } from "../courses/courseWorkflows";
import { importNextflowScript } from "../workflows/import/importScript";
import { fileUses, folderOf, isOffCanvas, projectContents } from "./projectContents";

const imported = () => importNextflowScript(PROJECT_SCRIPT, { path: "main.nf" });

describe("projectContents", () => {
  it("lists the parameters, where they are set and which nodes read them", () => {
    const { nodes, edges } = imported();
    const { parameters } = projectContents(nodes, edges);
    expect(parameters).toEqual([
      { name: "greeting", value: "Hello", type: "text", setIn: "n-params", usedBy: ["n-greet", "n-print"] },
      { name: "names", value: '"${projectDir}/assets/names.txt"', type: "code", setIn: "n-script_code", usedBy: ["n-ch_names"] },
      { name: "shout", value: "false", type: "boolean", setIn: "n-params", usedBy: ["n-loud"] },
    ]);
  });

  it("holds the Parameters node and the code outside the flow instead of the canvas, never a step", () => {
    const { nodes, edges } = imported();
    const { offCanvas, code } = projectContents(nodes, edges);
    expect([...offCanvas].sort()).toEqual(["n-end_code", "n-params", "n-print", "n-script_code"]);
    expect(code.map((entry) => [entry.id, entry.label])).toEqual([
      ["n-print", "print"],
      ["n-script_code", "Script code"],
      ["n-end_code", "Code after the workflow"],
    ]);
  });

  it("leaves a node just added where it was put, and data a step reads on the canvas", () => {
    const linked = new Set<string>();
    const node = (type: string, data: Record<string, unknown>) => ({ id: "n", type, data });
    // A new Parameters node, and a new operator with its ports.
    expect(isOffCanvas(node("parameters", { parameters: [] }), linked)).toBe(false);
    expect(isOffCanvas(node("channelOperator", { inputs: [{ name: "left" }], outputs: [{ name: "joined" }] }), linked)).toBe(false);
    // A reference file is data: its Parameters node stays.
    const reference = node("parameters", { parameters: [{ name: "fasta", type: "file", value: "genome.fa" }] });
    expect(isOffCanvas(reference, linked)).toBe(false);
    // Values only: in the panel, unless something connects to it.
    const values = node("parameters", { parameters: [{ name: "aligner", type: "text", value: "star" }] });
    expect(isOffCanvas(values, linked)).toBe(true);
    expect(isOffCanvas(values, new Set(["n"]))).toBe(false);
    // Code without ports in a group or a branch stays with its steps.
    expect(isOffCanvas(node("channelOperator", { inputs: [], outputs: [], group: "G" }), linked)).toBe(false);
  });

  it("leaves a Parameters node a Branch reads on the canvas, with the Branch's line to it", () => {
    const { nodes, edges } = importNextflowScript(`params.fast = true

process A {
    output:
    val 1

    script:
    """
    echo a
    """
}

workflow {
    if (params.fast) {
        A()
    }
}
`);
    const params = nodes.find((node) => node.type === "parameters");
    expect(params).toBeDefined();
    expect(projectContents(nodes, edges).offCanvas.has(params?.id as string)).toBe(false);
  });

  it("finds a parameter set in a params { } block", () => {
    const nodes = [
      { id: "code", type: "channelOperator", data: { placement: "script", inputs: [], outputs: [], channelOperatorCode: "params {\n    depth = 10\n}" } },
      { id: "step", type: "process", data: { customNodeDefinition: { source: "script: \"run --depth ${params.depth}\"" } } },
    ];
    expect(projectContents(nodes, []).parameters).toEqual([{ name: "depth", value: "10", type: "code", setIn: "code", usedBy: ["step"] }]);
  });

  it("finds the nodes that use each project file", () => {
    const { nodes } = imported();
    // Config files are under Configuration: the panel asks for the uses of the others.
    const paths = Object.keys(PROJECT_FILES).filter((path) => !path.endsWith(".config"));
    expect(Object.fromEntries(fileUses(paths, nodes))).toEqual({
      "bin/greet.sh": ["n-greet"],
      "lib/Banner.groovy": ["n-print"],
      "assets/names.txt": ["n-script_code"],
    });
    expect(folderOf("bin/greet.sh")).toBe("bin/");
    expect(folderOf("nextflow_schema.json")).toBe("");
  });
});
