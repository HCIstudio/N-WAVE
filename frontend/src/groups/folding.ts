// Folding a group (#313): its steps drawn as one node, a stack of cards like
// an nf-core subworkflow's, whose Step in shows the steps themselves. Folding
// changes only what the canvas shows, never the code: the group is folded
// while its steps say `groupFolded` (saved with the workflow, left out of the
// code's signature): `true` for their own group, or the names of the folded
// groups they are in (a group in a group). Folding a group folds the groups
// in it with it.
//
// The folded node takes what comes into the group (one input per channel
// from outside, as the group's `take:`) and gives what leaves it (one output
// per port read outside, as its `emit:`); the connections across it are
// combined to one per input or output.
//
// Stepped into a group, the canvas shows its steps and, faded, the nodes
// they connect to outside it; everything else is hidden until you step out.

import type { Edge, Node } from "@xyflow/react";
import { isBranchNode } from "../branches/branches";
import { groupColor } from "./groupColors";
import { drawnGroupColorsOf, drawnGroupsOf, groupOf, groupParentsOf, groupTitle } from "./groups";
import { ownGroupPath } from "./nesting";

type AnyNode = Pick<Node, "id" | "type" | "data" | "position">;

/** The folded node of a group: `fold:<group>`. */
export const FOLD_PREFIX = "fold:";
export const foldId = (group: string): string => `${FOLD_PREFIX}${group}`;

/** The class of the nodes outside a group that its steps connect to, shown faded while stepped in. */
export const CONTEXT_CLASS = "group-context";

/** Data the canvas shows, not the workflow: left out of the code's signature. */
export const VIEW_ONLY_KEYS = ["groupFolded", "groupColor"] as const;

/** The folded groups a step says it is in. */
const foldedOf = (node: AnyNode): string[] => {
  const group = groupOf(node);
  if (!group) return [];
  const flag = (node.data as { groupFolded?: unknown }).groupFolded;
  if (flag === true) return [group];
  const path = ownGroupPath(node);
  return Array.isArray(flag) ? path.filter((name) => flag.includes(name)) : [];
};

/** The folded groups: those any of whose steps says so. */
export const foldedGroups = (nodes: AnyNode[]): Set<string> => {
  const folded = new Set<string>();
  for (const node of nodes) for (const group of foldedOf(node)) folded.add(group);
  return folded;
};

/** The folded group a group's steps are drawn in, when it or a group around it is folded: the outermost. */
export const foldShowing = (nodes: AnyNode[], group: string, folded: Set<string> = foldedGroups(nodes)): string | null =>
  [...(groupParentsOf(nodes).get(group) ?? []), group].find((name) => folded.has(name)) ?? null;

/**
 * The nodes with these groups folded or unfolded (all groups when unset).
 * Folded steps are no longer selected: what can't be seen isn't deleted.
 */
export const withFolded = <T extends AnyNode & { selected?: boolean }>(
  nodes: T[],
  folded: boolean,
  groups?: string[],
): T[] =>
  nodes.map((node) => {
    const group = groupOf(node);
    if (!group) return node;
    const path = ownGroupPath(node);
    const before = foldedOf(node);
    const changed = path.filter((name) => !groups || groups.includes(name));
    const after = path.filter((name) => (changed.includes(name) ? folded : before.includes(name)));
    if (after.length === before.length && after.every((name) => before.includes(name))) return node;
    const { groupFolded: _folded, ...data } = node.data as Record<string, unknown>;
    const flag = after.length === 0 ? undefined : after.length === 1 && after[0] === group ? true : after;
    return {
      ...node,
      ...(folded && node.selected ? { selected: false } : {}),
      data: flag === undefined ? data : { ...data, groupFolded: flag },
    } as T;
  });

/** One input or output of a folded group. */
export interface FoldPort {
  /** The handle's id: `take:<node>|<port>` or `emit:<node>|<port>`. */
  id: string;
  label: string;
}

/** What a folded group's node shows. */
export interface GroupFoldData extends Record<string, unknown> {
  group: string;
  title: string;
  /** Its steps' ids and labels. */
  members: string[];
  steps: string[];
  color: number;
  takes: FoldPort[];
  emits: FoldPort[];
}

export const FOLD_WIDTH = 240;
const FOLD_HEADER = 52;
const FOLD_ROW = 22;
const FOLD_STEP_IN = 30;
export const foldHeight = (rows: number): number => FOLD_HEADER + Math.max(rows, 1) * FOLD_ROW + FOLD_STEP_IN;

const labelOf = (node: AnyNode | undefined, fallback: string): string =>
  String((node?.data as { label?: unknown } | undefined)?.label || node?.type || fallback);

const portKey = (node: string, handle: string | null | undefined) => `${node}|${handle ?? ""}`;
const portText = (handle: string | null | undefined) =>
  handle && handle !== "out" && handle !== "output" ? handle : "";

/** A group's folded node, at the top left of its steps. */
const foldNode = (
  group: string,
  members: AnyNode[],
  color: number,
  byId: Map<string, AnyNode>,
  edges: Edge[],
): Node<GroupFoldData> => {
  const ids = new Set(members.map((member) => member.id));
  const takes: FoldPort[] = [];
  const emits: Array<FoldPort & { port: string; step: string; written?: string }> = [];
  /** The name the imported code gives an output where it leaves this group (`emitNames`). */
  const writtenName = (node: AnyNode | undefined, handle: string | null | undefined): string | undefined => {
    const names = (node?.data as { emitNames?: Record<string, Record<string, unknown>> } | undefined)?.emitNames?.[group];
    const name = names?.[handle ?? ""];
    return typeof name === "string" && name ? name : undefined;
  };
  for (const edge of edges) {
    // Not drawn (through hidden channel code): the connections drawn instead count.
    if (edge.hidden) continue;
    const inside = ids.has(edge.target);
    const from = ids.has(edge.source);
    if (inside && !from) {
      const id = `take:${portKey(edge.source, edge.sourceHandle)}`;
      if (takes.some((take) => take.id === id)) continue;
      const port = portText(edge.sourceHandle);
      const source = labelOf(byId.get(edge.source), edge.source);
      takes.push({ id, label: port ? `${source} · ${port}` : source });
    } else if (from && !inside) {
      const id = `emit:${portKey(edge.source, edge.sourceHandle)}`;
      if (emits.some((emit) => emit.id === id)) continue;
      const step = labelOf(byId.get(edge.source), edge.source);
      emits.push({ id, label: "", port: portText(edge.sourceHandle), step, written: writtenName(byId.get(edge.source), edge.sourceHandle) });
    }
  }
  // Named as the code names it; else after the port, or its step's too where two steps' ports share a name.
  for (const emit of emits) {
    const shared = emits.some((other) => other !== emit && other.port === emit.port);
    emit.label = emit.written ?? (!emit.port ? emit.step : shared ? `${emit.step} · ${emit.port}` : emit.port);
  }
  const height = foldHeight(Math.max(takes.length, emits.length));
  return {
    id: foldId(group),
    type: "groupFold",
    position: {
      x: Math.min(...members.map((member) => member.position.x)),
      y: Math.min(...members.map((member) => member.position.y)),
    },
    width: FOLD_WIDTH,
    height,
    // Its color as a block, zoomed far out (index.css).
    style: { width: FOLD_WIDTH, height, "--group-color": groupColor(color) } as Node["style"],
    connectable: false,
    deletable: false,
    data: {
      group,
      title: groupTitle(group),
      members: members.map((member) => member.id),
      steps: members.filter((member) => !isBranchNode(member)).map((member) => labelOf(member, member.id)),
      color,
      takes,
      emits: emits.map(({ id, label }) => ({ id, label })),
    },
  };
};

const isConnection = (edge: Edge) => !edge.type || edge.type === "default" || edge.type === "custom";
/** Steps connected through hidden channel code (#315): combined too, still dashed. */
const isThrough = (edge: Edge) => (edge.data as { kind?: unknown } | undefined)?.kind === "through";

/** A connection to or from a folded group, combined: one per input or output. */
const combinedEdge = (
  edge: Edge,
  foldOf: Map<string, string>,
): Edge => {
  const sourceFold = foldOf.get(edge.source);
  const targetFold = foldOf.get(edge.target);
  const key = portKey(edge.source, edge.sourceHandle);
  const source = sourceFold ? foldId(sourceFold) : edge.source;
  const sourceHandle = sourceFold ? `emit:${key}` : edge.sourceHandle;
  const target = targetFold ? foldId(targetFold) : edge.target;
  const targetHandle = targetFold ? `take:${key}` : edge.targetHandle;
  return {
    id: `fold-edge:${source}|${sourceHandle ?? ""}->${target}|${targetHandle ?? ""}`,
    source,
    sourceHandle,
    target,
    targetHandle,
    type: isThrough(edge) ? "derived" : "default",
    style: edge.style,
    deletable: false,
    selectable: false,
    focusable: false,
    data: isThrough(edge) ? edge.data : { combined: true },
  };
};

export interface FoldedView<N extends AnyNode> {
  /** The workflow's nodes as the canvas shows them: hidden where folded or outside. */
  nodes: N[];
  /** The folded groups' nodes. */
  folds: Node<GroupFoldData>[];
  /** Which nodes are hidden. */
  hidden: Set<string>;
  /** The connections, combined across folded groups; those of hidden nodes hidden. */
  edges: Edge[];
}

/**
 * What the canvas shows of the workflow: folded groups as one node, or, stepped
 * into `stepIn`, that group's steps and the nodes they connect to outside it.
 */
export const foldedView = <N extends AnyNode & { hidden?: boolean; className?: string }>(
  nodes: N[],
  edges: Edge[],
  stepIn: string | null = null,
): FoldedView<N> => {
  // A group's Branch nodes fold and step in with it.
  const groups = drawnGroupsOf(nodes);
  const inside = stepIn ? groups.get(stepIn) : undefined;
  if (inside) {
    const members = new Set(inside.map((node) => node.id));
    const context = new Set<string>();
    for (const edge of edges) {
      if (members.has(edge.source) && !members.has(edge.target)) context.add(edge.target);
      if (members.has(edge.target) && !members.has(edge.source)) context.add(edge.source);
    }
    const hidden = new Set(nodes.filter((node) => !members.has(node.id) && !context.has(node.id)).map((node) => node.id));
    return {
      nodes: nodes.map((node) =>
        hidden.has(node.id)
          ? { ...node, hidden: true }
          : context.has(node.id)
            ? { ...node, className: [node.className, CONTEXT_CLASS].filter(Boolean).join(" ") }
            : node,
      ),
      folds: [],
      hidden,
      // Only the group's own connections: two nodes outside it may connect too.
      edges: edges.map((edge) =>
        members.has(edge.source) || members.has(edge.target) ? edge : { ...edge, hidden: true },
      ),
    };
  }
  const folded = foldedGroups(nodes);
  if (folded.size === 0) return { nodes, folds: [], hidden: new Set(), edges };
  const byId = new Map(nodes.map((node) => [node.id, node as AnyNode]));
  const foldOf = new Map<string, string>();
  const folds: Node<GroupFoldData>[] = [];
  const colors = drawnGroupColorsOf(nodes);
  const parents = groupParentsOf(nodes);
  for (const [group, members] of groups) {
    // In a group that is folded too: inside its folded node.
    if (!folded.has(group) || parents.get(group)?.some((outer) => folded.has(outer))) continue;
    for (const member of members) foldOf.set(member.id, group);
    folds.push(foldNode(group, members, colors.get(group) ?? 0, byId, edges));
  }
  const shown: Edge[] = [];
  const combined = new Set<string>();
  for (const edge of edges) {
    const sourceFold = foldOf.get(edge.source);
    const targetFold = foldOf.get(edge.target);
    if (edge.hidden || (!sourceFold && !targetFold)) {
      shown.push(edge);
      continue;
    }
    // Inside a folded group: not shown. Across it: combined, the original hidden.
    if (sourceFold !== targetFold && (isConnection(edge) || isThrough(edge))) {
      const line = combinedEdge(edge, foldOf);
      if (!combined.has(line.id)) {
        combined.add(line.id);
        shown.push(line);
      }
    }
    shown.push({ ...edge, hidden: true });
  }
  return {
    nodes: nodes.map((node) => (foldOf.has(node.id) ? { ...node, hidden: true } : node)),
    folds,
    hidden: new Set(foldOf.keys()),
    edges: shown,
  };
};

/**
 * Moves of a folded node, as moves of its steps: by as much as it moved.
 * The folded node sits at the top left of its steps.
 */
export const foldMoveTargets = (
  nodes: AnyNode[],
  group: string,
  to: { x: number; y: number },
): Array<{ id: string; position: { x: number; y: number } }> => {
  const members = drawnGroupsOf(nodes).get(group) ?? [];
  if (members.length === 0) return [];
  const dx = to.x - Math.min(...members.map((member) => member.position.x));
  const dy = to.y - Math.min(...members.map((member) => member.position.y));
  return members.map((member) => ({ id: member.id, position: { x: member.position.x + dx, y: member.position.y + dy } }));
};
