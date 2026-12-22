// Nextflow's own graph of a pipeline (`nextflow run -preview -with-dag dag.dot`)
// compared with the canvas an import makes of it (#408): every process Nextflow
// runs is a step on the canvas, and every connection between two processes
// (through channel operators or not) is a path between those steps.
//
// A preview runs the workflow with one set of parameters: steps in if blocks
// that don't hold aren't in Nextflow's graph. The canvas shows them all, so the
// comparison is one way: what Nextflow has, the canvas has.

import type { Edge, Node } from "@xyflow/react";

/** A step's name for comparing: a second call's `_2` left off, on both sides. */
const comparable = (name: string): string => name.replace(/_\d+$/, "");

export interface Graph {
  /** Process names, one per process (a process called twice is there twice). */
  processes: string[];
  /** `A>B`: data goes from process A to process B. */
  connections: Set<string>;
}

/** A DAG file as read: its processes (name and subworkflow path) and its edges. */
interface DagFile {
  names: Map<string, string>;
  /** Each node's subworkflow path (`NFCORE_X:X:SUB`). */
  paths: Map<string, string>;
  edges: Array<[string, string]>;
}

/**
 * A DOT DAG (`-with-dag dag.dot`): each operator a node of its own, so a connection through
 * operators is one the data takes. A process is a node with no shape, labelled with its path.
 */
const readDot = (dot: string): DagFile => {
  const names = new Map<string, string>();
  const paths = new Map<string, string>();
  for (const match of dot.matchAll(/^\s*(v\d+)\s*\[label="([^"]+)"\];?\s*$/gm)) {
    const segments = match[2].split(":");
    names.set(match[1], comparable(segments.at(-1) as string));
    paths.set(match[1], segments.slice(0, -1).join(":"));
  }
  const edges = [...dot.matchAll(/^\s*(v\d+)\s*->\s*(v\d+)\b/gm)].map((match): [string, string] => [match[1], match[2]]);
  return { names, paths, edges };
};

/**
 * A Mermaid DAG (`-with-dag dag.mmd`). Nextflow draws operators there as shared points, which
 * can join flows that the code keeps apart: DOT is the exact one.
 */
const readMermaid = (mermaid: string): DagFile => {
  const names = new Map<string, string>();
  const paths = new Map<string, string>();
  const open: string[] = [];
  for (const line of mermaid.split("\n")) {
    const subgraph = line.match(/^\s*subgraph\s+"([^"[]*?)\s*(?:\[[^\]]*\])?"\s*$/);
    if (subgraph) {
      open.push(subgraph[1].trim());
      continue;
    }
    if (/^\s*end\s*$/.test(line)) {
      open.pop();
      continue;
    }
    const node = line.match(/^\s*(v\d+)[([]/);
    if (node) paths.set(node[1], open.at(-1) ?? "");
    const process = line.match(/^\s*(v\d+)\(\["([^"]+)"\]\)\s*$/);
    if (process) names.set(process[1], comparable(process[2]));
  }
  const edges = [...mermaid.matchAll(/^\s*(v\d+)\s*-->\s*(?:\|[^|]*\|\s*)?(v\d+)\s*$/gm)].map((match): [string, string] => [match[1], match[2]]);
  return { names, paths, edges };
};

/**
 * The processes of a DAG Nextflow wrote (DOT or Mermaid), and which process feeds which. The
 * processes of a subworkflow the canvas shows as one step (`boxes`) are that step.
 */
export const readDag = (text: string, boxes: Set<string> = new Set()): Graph => {
  const { names, paths, edges } = /^\s*digraph\b/.test(text) ? readDot(text) : readMermaid(text);
  // A process inside a box: the box's step (one per call of the box, by its path).
  const boxIds = new Map<string, string>();
  for (const [id] of names) {
    const segments = (paths.get(id) ?? "").split(":");
    const at = segments.findIndex((segment) => boxes.has(comparable(segment)));
    if (at === -1) continue;
    const box = segments.slice(0, at + 1).join(":");
    if (!boxIds.has(box)) boxIds.set(box, id);
    names.set(id, comparable(segments[at]));
    paths.set(id, box);
  }
  const representative = (id: string) => {
    const box = paths.get(id);
    return box !== undefined && boxIds.has(box) && names.has(id) ? (boxIds.get(box) as string) : id;
  };
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    const [from, to] = [representative(edge[0]), representative(edge[1])];
    if (from !== to) next.set(from, [...(next.get(from) ?? []), to]);
  }
  const processes = [...names.keys()].filter((id) => representative(id) === id);
  const isProcess = new Set(processes);
  return { processes: processes.map((id) => names.get(id) as string), connections: processConnections(processes, (id) => next.get(id) ?? [], (id) => (isProcess.has(id) ? names.get(id) : undefined)) };
};

/** The labels of an imported canvas's steps that stand for several processes (nf-core subworkflows). */
export const boxesOf = (nodes: Node[]): Set<string> => {
  const box = (node: Node) => {
    const data = node.data as { nfcoreSubworkflowComponents?: unknown; customNodeDefinition?: { kind?: string } };
    // An nf-core subworkflow, or a workflow the script includes kept as one step.
    return Boolean(data.nfcoreSubworkflowComponents) || data.customNodeDefinition?.kind === "workflow";
  };
  return new Set(nodes.filter(box).map((node) => comparable(String((node.data as { label?: unknown }).label ?? ""))));
};

/** The steps of an imported canvas (its processes), and which step feeds which. */
export const readCanvas = (nodes: Node[], edges: Edge[]): Graph => {
  const names = new Map<string, string>();
  for (const node of nodes) {
    if (node.type === "process") names.set(node.id, comparable(String((node.data as { label?: unknown }).label ?? node.id)));
  }
  const next = new Map<string, string[]>();
  for (const edge of edges) next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
  return { processes: [...names.values()], connections: processConnections([...names.keys()], (id) => next.get(id) ?? [], (id) => names.get(id)) };
};

/** From each process, the processes its data reaches through other nodes (operators, code) but no process. */
const processConnections = (starts: string[], next: (id: string) => string[], processName: (id: string) => string | undefined): Set<string> => {
  const connections = new Set<string>();
  for (const start of starts) {
    const from = processName(start) as string;
    const seen = new Set<string>([start]);
    const queue = [...next(start)];
    while (queue.length > 0) {
      const id = queue.shift() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      const to = processName(id);
      if (to !== undefined) connections.add(`${from}>${to}`);
      else queue.push(...next(id));
    }
  }
  return connections;
};

export interface DagComparison {
  /** Nextflow's processes that are steps on the canvas, of all of them. */
  processes: [number, number];
  /** Nextflow's connections between processes that the canvas has, of all of them. */
  connections: [number, number];
  /** What the canvas lacks (the first few). */
  missingProcesses: string[];
  missingConnections: string[];
}

export const compareDag = (dag: Graph, canvas: Graph): DagComparison => {
  const left = new Map<string, number>();
  for (const name of canvas.processes) left.set(name, (left.get(name) ?? 0) + 1);
  const missingProcesses: string[] = [];
  for (const name of dag.processes) {
    const count = left.get(name) ?? 0;
    if (count > 0) left.set(name, count - 1);
    else missingProcesses.push(name);
  }
  const missingConnections = [...dag.connections].filter((connection) => !canvas.connections.has(connection));
  return {
    processes: [dag.processes.length - missingProcesses.length, dag.processes.length],
    connections: [dag.connections.size - missingConnections.length, dag.connections.size],
    missingProcesses: missingProcesses.slice(0, 20),
    missingConnections: missingConnections.slice(0, 20),
  };
};
