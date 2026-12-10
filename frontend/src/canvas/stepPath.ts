// A selected step's path (#317): what it depends on (upstream) and what it
// affects (downstream), along the connections the canvas draws. Folded groups
// are on it as their folded node, channel code hidden (#315) as the dotted
// lines through it.

import type { Edge, Node } from "@xyflow/react";

/** Containers drawn around steps: never on a path, never dimmed. */
const isContainer = (node: Pick<Node, "type">): boolean => node.type === "groupFrame" || node.type === "branchLane";

export interface StepPath {
  /** The selected step, what it depends on and what it affects. */
  nodes: Set<string>;
  /** The connections between them that carry its data. */
  edges: Set<string>;
}

/** The path of the one step selected, or null (none, several, or a container). */
export const stepPath = (nodes: Node[], edges: Edge[]): StepPath | null => {
  const selected = nodes.filter((node) => node.selected && !node.hidden);
  if (selected.length !== 1 || isContainer(selected[0])) return null;
  const start = selected[0].id;
  const drawn = edges.filter((edge) => !edge.hidden);
  const onPath = new Set([start]);
  const pathEdges = new Set<string>();
  // Upstream along incoming connections, downstream along outgoing ones.
  for (const [from, to] of [
    ["target", "source"],
    ["source", "target"],
  ] as const) {
    const next = new Map<string, Edge[]>();
    for (const edge of drawn) next.set(edge[from], [...(next.get(edge[from]) ?? []), edge]);
    const queue = [start];
    const seen = new Set(queue);
    while (queue.length > 0) {
      const current = queue.shift() as string;
      for (const edge of next.get(current) ?? []) {
        pathEdges.add(edge.id);
        const other = edge[to];
        onPath.add(other);
        if (!seen.has(other)) {
          seen.add(other);
          queue.push(other);
        }
      }
    }
  }
  return { nodes: onPath, edges: pathEdges };
};

export const PATH_DIM_CLASS = "path-dim";

/** Off the path: dimmed (containers stay as they are). */
export const dimOffPath = <T extends Pick<Node, "id" | "type" | "className">>(node: T, path: StepPath | null): T =>
  !path || path.nodes.has(node.id) || isContainer(node)
    ? node
    : { ...node, className: [node.className, PATH_DIM_CLASS].filter(Boolean).join(" ") };

/** On a selected step's path: drawn in full (a bundle's faint lines too). */
export const PATH_ON_CLASS = "path-on";

export const dimEdgeOffPath = (edge: Edge, path: StepPath | null): Edge =>
  !path
    ? edge
    : { ...edge, className: [edge.className, path.edges.has(edge.id) ? PATH_ON_CLASS : PATH_DIM_CLASS].filter(Boolean).join(" ") };
