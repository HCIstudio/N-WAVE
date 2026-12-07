// Positions for nodes a script doesn't place: columns by how many steps come
// before (left to right), each column's nodes in the order of what feeds
// them. A group's steps are placed together, as one block in the columns
// around them, so its frame holds only its own steps. A column much taller
// than the others goes on in the next one, and a long pipeline's columns go
// on in bands, one below the other. Nodes that already have a
// place keep it, and the others fill in by depth; notes go above.

import type { Edge, Node } from "@xyflow/react";
import { branchChain } from "../../branches/branches";
import { groupOf as groupOfStep } from "../../groups/groups";

const GAP_X = 100;
const GAP_Y = 40;
/** More room between a branch's arms, for their lanes. */
const ARM_GAP = 50;
/** Room around a group's steps for its frame (canvasViews.ts groupFrames: 20 around, 30 for the title). */
const FRAME = { side: 20, top: 50 };
/** Room around a branch arm's steps for its lane (canvasViews.ts branchLanes: 14 around, 20 for the title). */
const LANE = { side: 16, top: 24 };
const NOTE_ROW = -225;
/** The shape a layout of bands aims for: as wide as a screen to its height. */
const ASPECT = 1.8;
const BAND_GAP = 200;
const NOTE_COLUMN = 280;

interface Box {
  id: string;
  width: number;
  height: number;
  /** Where it comes in the code. */
  order: number;
  /** The branch arm it is in, if any. */
  arm: string;
}

/** A node's size before it is drawn: as BaseNode sizes it from its ports and label. */
export const estimatedSize = (node: Node): { width: number; height: number } => {
  const data = node.data as { inputs?: unknown[]; outputs?: unknown[]; label?: unknown };
  const ports = Math.max(data.inputs?.length ?? 0, data.outputs?.length ?? 0);
  const label = String(data.label ?? "").length;
  return {
    width: Math.min(340, Math.max(170, label * 8 + 60)),
    height: Math.max(100, 56 + ports * 32) + 30,
  };
};

const armOf = (node: Node): string => {
  const branch = node.data.branch as { id?: string; arm?: string } | undefined;
  return branch?.id ? `${branch.id}:${branch.arm ?? ""}` : "";
};

/**
 * Places boxes in columns by the longest way to them, each column in the
 * order of what feeds it, wrapping a column taller than `tallest`.
 * Returns each box's top left corner, from (0, 0).
 */
const placeBoxes = (
  boxes: Box[],
  links: Array<[string, string]>,
  tallest: number,
  bands = false,
): Map<string, { x: number; y: number }> => {
  const ids = new Set(boxes.map((box) => box.id));
  const incoming = new Map<string, string[]>();
  for (const [from, to] of links) {
    if (from === to || !ids.has(from) || !ids.has(to)) continue;
    incoming.set(to, [...(incoming.get(to) ?? []), from]);
  }
  const rank = new Map<string, number>();
  const depth = (id: string, seen: Set<string>): number => {
    const known = rank.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const value = Math.max(0, ...(incoming.get(id) ?? []).map((source) => depth(source, seen) + 1));
    seen.delete(id);
    rank.set(id, value);
    return value;
  };
  const columns: Box[][] = [];
  for (const box of boxes) {
    const at = depth(box.id, new Set());
    columns[at] = [...(columns[at] ?? []), box];
  }

  const placed = new Map<string, { x: number; y: number }>();
  const centre = new Map<string, number>();
  // Each column as drawn (a wrapped one is several): where it starts, how wide and tall it is.
  const drawn: Array<{ x: number; width: number; height: number; ids: string[] }> = [];
  let x = 0;
  for (const column of columns) {
    if (!column) continue;
    // Next to what feeds it: by the middle of its inputs, in code order where nothing does.
    const key = (box: Box) => {
      const fed = (incoming.get(box.id) ?? []).map((source) => centre.get(source)).filter((value): value is number => value !== undefined);
      return fed.length ? fed.reduce((sum, value) => sum + value, 0) / fed.length : Number.POSITIVE_INFINITY;
    };
    const keys = new Map(column.map((box) => [box.id, key(box)]));
    const sorted = [...column].sort(
      (left, right) => (keys.get(left.id) as number) - (keys.get(right.id) as number) || left.order - right.order,
    );
    let current = { x, width: 0, height: 0, ids: [] as string[] };
    drawn.push(current);
    let previous: Box | null = null;
    for (const box of sorted) {
      const gap = previous ? GAP_Y + (previous.arm !== box.arm ? ARM_GAP : 0) : 0;
      if (previous && current.height + gap + box.height > tallest) {
        x += current.width + GAP_X;
        current = { x, width: 0, height: 0, ids: [] };
        drawn.push(current);
      } else current.height += gap;
      placed.set(box.id, { x, y: current.height });
      centre.set(box.id, current.height + box.height / 2);
      current.height += box.height;
      current.width = Math.max(current.width, box.width);
      current.ids.push(box.id);
      previous = box;
    }
    x += current.width + GAP_X;
  }
  if (!bands || drawn.length < 2) return placed;

  // Much wider than tall: the columns go on in bands, one below the other, about as a screen is shaped.
  const width = x - GAP_X;
  const height = Math.max(...drawn.map((column) => column.height));
  const count = Math.round(Math.sqrt(width / (ASPECT * height)));
  if (count < 2) return placed;
  const target = width / count;
  let bandStart = 0;
  let bandTop = 0;
  let bandHeight = 0;
  for (const column of drawn) {
    if (column.x > bandStart && column.x + column.width - bandStart > target * 1.05) {
      bandTop += bandHeight + BAND_GAP;
      bandStart = column.x;
      bandHeight = 0;
    }
    bandHeight = Math.max(bandHeight, column.height);
    for (const id of column.ids) {
      const at = placed.get(id) as { x: number; y: number };
      placed.set(id, { x: at.x - bandStart, y: at.y + bandTop });
    }
  }
  return placed;
};

/** Fills in nodes among ones that have their place: by depth in 280px columns, in the next free 150px row. */
const fillIn = (nodes: Node[], edges: Edge[], placed: Set<string>): void => {
  const COLUMN = 280;
  const ROW = 150;
  const column = new Map<string, number>();
  const incoming = new Map<string, string[]>();
  for (const edge of edges) incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
  const depth = (id: string, seen: Set<string>): number => {
    const known = column.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const value = Math.max(0, ...(incoming.get(id) ?? []).map((source) => depth(source, seen) + 1));
    column.set(id, value);
    return value;
  };
  const rows = new Map<number, number>();
  const taken = new Set(nodes.filter((node) => placed.has(node.id)).map((node) => `${node.position.x},${node.position.y}`));
  let notes = 0;
  for (const node of nodes) {
    if (placed.has(node.id)) continue;
    if (node.type === "note") {
      node.position = { x: notes * NOTE_COLUMN, y: NOTE_ROW };
      notes += 1;
      continue;
    }
    const x = depth(node.id, new Set());
    let y = rows.get(x) ?? 0;
    while (taken.has(`${x * COLUMN},${y * ROW}`)) y += 1;
    rows.set(x, y + 1);
    node.position = { x: x * COLUMN, y: y * ROW };
  }
};

export interface LayoutOptions {
  /** Each group's steps together, in a box for its frame (default). Off: as one flat workflow. */
  groups?: boolean;
}

export const autoLayout = (
  nodes: Node[],
  edges: Edge[],
  placed: Set<string> = new Set(),
  { groups = true }: LayoutOptions = {},
): void => {
  const groupOf = groups ? groupOfStep : () => null;
  if (nodes.some((node) => placed.has(node.id) && node.type !== "note")) {
    fillIn(nodes, edges, placed);
    return;
  }
  const free = nodes.filter((node) => !placed.has(node.id) && node.type !== "note");
  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const sizes = new Map(free.map((node) => [node.id, estimatedSize(node)]));
  const links = edges.map((edge): [string, string] => [edge.source, edge.target]);
  const box = (node: Node): Box => ({ id: node.id, ...(sizes.get(node.id) as { width: number; height: number }), order: order.get(node.id) ?? 0, arm: armOf(node) });

  // A column about as tall as the whole layout would be wide.
  const area = [...sizes.values()].reduce((sum, size) => sum + (size.width + GAP_X) * (size.height + GAP_Y), 0);
  const tallest = Math.max(1400, Math.sqrt(area) * 0.8);

  // What each node is inside, outermost first: its group, then the branch arms it is in.
  const chains = new Map(free.map((node) => [node.id, branchChain(node, nodes)]));
  // A branch (not a step of a group itself) goes with the steps of its arms.
  const groupOfBranch = new Map<string, string>();
  for (const node of free) {
    const group = groupOf(node);
    if (group) for (const link of chains.get(node.id) ?? []) if (!groupOfBranch.has(link.id)) groupOfBranch.set(link.id, group);
  }
  const path = new Map(
    free.map((node) => {
      const chain = chains.get(node.id) ?? [];
      const group = groupOf(node) ?? groupOfBranch.get(node.type === "branch" ? node.id : (chain[chain.length - 1]?.id ?? ""));
      return [node.id, [...(group ? [`group:${group}`] : []), ...[...chain].reverse().map((link) => `arm:${link.id}:${link.arm}`)]];
    }),
  );

  // Each group and arm as one box in the columns around it: what is inside it placed first.
  const offsets = new Map<string, { x: number; y: number }>();
  const block = (members: Node[], level: number): { width: number; height: number } => {
    const inner = new Map<string, Node[]>();
    for (const node of members) {
      const key = path.get(node.id)?.[level];
      if (key) inner.set(key, [...(inner.get(key) ?? []), node]);
    }
    const itemOf = (id: string) => path.get(id)?.[level] ?? id;
    const boxes: Box[] = members.filter((node) => !path.get(node.id)?.[level]).map(box);
    const pads = new Map<string, { side: number; top: number }>();
    for (const [key, inside] of inner) {
      const pad = key.startsWith("group:") ? FRAME : LANE;
      const size = block(inside, level + 1);
      pads.set(key, pad);
      boxes.push({
        id: key,
        width: size.width + 2 * pad.side,
        height: size.height + pad.top + pad.side,
        order: Math.min(...inside.map((node) => order.get(node.id) ?? 0)),
        arm: key.startsWith("arm:") ? key : "",
      });
    }
    const at = placeBoxes(
      boxes,
      links.map(([from, to]) => [itemOf(from), itemOf(to)]),
      tallest,
      level === 0,
    );
    let width = 0;
    let height = 0;
    for (const item of boxes) {
      const corner = at.get(item.id) as { x: number; y: number };
      width = Math.max(width, corner.x + item.width);
      height = Math.max(height, corner.y + item.height);
    }
    // Everything inside a box moves with it.
    for (const node of members) {
      const key = itemOf(node.id);
      const corner = at.get(key) as { x: number; y: number };
      const pad = pads.get(key) ?? { side: 0, top: 0 };
      const offset = offsets.get(node.id) ?? { x: 0, y: 0 };
      offsets.set(node.id, { x: corner.x + pad.side + offset.x, y: corner.y + pad.top + offset.y });
    }
    return { width, height };
  };
  block(free, 0);
  for (const node of free) node.position = offsets.get(node.id) as { x: number; y: number };
  let notes = 0;
  for (const node of nodes) {
    if (placed.has(node.id) || node.type !== "note") continue;
    node.position = { x: notes * NOTE_COLUMN, y: NOTE_ROW };
    notes += 1;
  }
};

/**
 * The layout, with each branch (if / else) in a column of its own between
 * what its arms read and its arms; its arms' steps come one arm after another.
 */
export const autoLayoutBranches = (
  nodes: Node[],
  edges: Edge[],
  placed: Set<string> = new Set(),
  options: LayoutOptions = {},
): void => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const branchOf = (id: string) => (byId.get(id)?.data.branch as { id?: string } | undefined)?.id;
  const through = edges.flatMap((edge) => {
    const branch = branchOf(edge.target);
    if (!branch || branchOf(edge.source) === branch) return [];
    return [
      { ...edge, id: `${edge.id}:branch`, target: branch },
      { ...edge, id: `${edge.id}:arm`, source: branch },
    ];
  });
  const arms = nodes.flatMap((node) => {
    const branch = branchOf(node.id);
    return branch ? [{ id: `${branch}:${node.id}`, source: branch, target: node.id }] : [];
  });
  autoLayout(nodes, [...edges, ...through, ...arms], placed, options);
};
