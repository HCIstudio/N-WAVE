import type { Edge, Node } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { boxesOf, compareDag, readCanvas, readDag } from "./dag";

// As `nextflow run -preview -with-dag dag.mmd` writes it: processes, operators, subworkflows.
const DAG = `flowchart TB
    subgraph " "
    v0["Channel.fromList"]
    end
    subgraph "MAIN:FETCH [FETCH]"
    v1(["IDS"])
    v2(["TO_FTP"])
    subgraph "MAIN:FETCH:SRATOOLS [SRATOOLS]"
    v3(["PREFETCH"])
    v4(["DUMP"])
    end
    v5(["MULTIQC"])
    v6(( ))
    end
    v0 --> v1
    v1 --> v2
    v2 --> v6
    v6 --> v3
    v3 --> v4
    v4 --> v5
    v6 --> v5
`;

const node = (id: string, label: string, data: Record<string, unknown> = {}): Node => ({ id, type: "process", position: { x: 0, y: 0 }, data: { label, ...data } });
const code = (id: string): Node => ({ id, type: "channelOperator", position: { x: 0, y: 0 }, data: { label: id } });
const edge = (source: string, target: string): Edge => ({ id: `${source}-${target}`, source, target });

describe("Nextflow's graph against the canvas", () => {
  it("reads processes and which feeds which, through operators", () => {
    const dag = readDag(DAG);
    expect(dag.processes).toEqual(["IDS", "TO_FTP", "PREFETCH", "DUMP", "MULTIQC"]);
    expect([...dag.connections].sort()).toEqual(["DUMP>MULTIQC", "IDS>TO_FTP", "PREFETCH>DUMP", "TO_FTP>MULTIQC", "TO_FTP>PREFETCH"]);
  });

  it("takes a subworkflow the canvas shows as one step as that step", () => {
    const dag = readDag(DAG, new Set(["SRATOOLS"]));
    expect(dag.processes).toEqual(["IDS", "TO_FTP", "SRATOOLS", "MULTIQC"]);
    expect([...dag.connections].sort()).toEqual(["IDS>TO_FTP", "SRATOOLS>MULTIQC", "TO_FTP>MULTIQC", "TO_FTP>SRATOOLS"]);
  });

  it("finds what the canvas lacks, and doesn't mind what it has more (steps in if blocks the preview skips)", () => {
    const nodes = [node("a", "IDS"), node("b", "TO_FTP"), node("s", "SRATOOLS", { nfcoreSubworkflowComponents: { modules: [] } }), node("m", "MULTIQC"), node("x", "EXTRA_2"), code("c")];
    const edges = [edge("a", "b"), edge("b", "c"), edge("c", "s"), edge("b", "x"), edge("s", "m")];
    const result = compareDag(readDag(DAG, boxesOf(nodes)), readCanvas(nodes, edges));
    expect(result.processes).toEqual([4, 4]);
    expect(result.connections).toEqual([3, 4]);
    expect(result.missingConnections).toEqual(["TO_FTP>MULTIQC"]);
  });

  it("takes a workflow the script includes, kept as one step, as one step", () => {
    const nodes = [node("s", "SRATOOLS", { customNodeDefinition: { kind: "workflow" } }), node("p", "PREFETCH", { customNodeDefinition: { kind: "process" } })];
    expect([...boxesOf(nodes)]).toEqual(["SRATOOLS"]);
  });
});

describe("Nextflow's graph as DOT", () => {
  const DOT = `digraph "x" {
v0 [shape=point,label="",fixedsize=true,width=0.1,xlabel="Channel.fromList"];
v1 [label="MAIN:FETCH:IDS"];
v0 -> v1 [label="ids"];
v2 [label="MAIN:FETCH:SRATOOLS:PREFETCH"];
v3 [shape=circle,label="",fixedsize=true,width=0.1,xlabel="join"];
v1 -> v3;
v1 -> v2;
v4 [label="MAIN:FETCH:SRATOOLS:DUMP"];
v2 -> v4;
v5 [label="MAIN:MULTIQC"];
v3 -> v5;
v4 -> v5 [label="reads"];
}
`;
  it("reads processes by their path, and which feeds which through operators", () => {
    const dag = readDag(DOT);
    expect(dag.processes).toEqual(["IDS", "PREFETCH", "DUMP", "MULTIQC"]);
    expect([...dag.connections].sort()).toEqual(["DUMP>MULTIQC", "IDS>MULTIQC", "IDS>PREFETCH", "PREFETCH>DUMP"]);
  });

  it("takes a subworkflow the canvas shows as one step as that step", () => {
    const dag = readDag(DOT, new Set(["SRATOOLS"]));
    expect(dag.processes).toEqual(["IDS", "SRATOOLS", "MULTIQC"]);
    expect([...dag.connections].sort()).toEqual(["IDS>MULTIQC", "IDS>SRATOOLS", "SRATOOLS>MULTIQC"]);
  });
});
