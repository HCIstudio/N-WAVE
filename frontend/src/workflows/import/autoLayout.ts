// Positions for nodes a script doesn't place: columns by how many steps come
// before (left to right), each column's nodes in the order of what feeds
// them. A workflow reads in one line, left to right, however long: inputs on
// the left, outputs on the right, no column wrapped and no line of steps
// continued below, so data never runs back. Each node is level with what
// feeds it where there is room, so a chain of steps is a straight line.
// A group's steps are placed together, as one block in the columns
// around them, so its frame holds only its own steps. An input goes in the column before the step that reads it,
// a step on the longest chain lines up with the one before it, and then each
// node moves left as far as what feeds it allows, so a column's narrow nodes
// don't keep the width of its widest one. Nodes that already have a
// place keep it, and the others fill in by depth; notes go above.

import type { Edge, Node } from "@xyflow/react";
import { branchChain, branchConditions, paramsRead } from "../../branches/branches";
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
const NOTE_COLUMN = 280;

interface Box {
  id: string;
  width: number;
  height: number;
  /** Where it comes in the code. */
  order: number;
  /** The branch arm it is in, if any. */
  arm: string;
  /** Where its data comes in the whole workflow (its steps' middle column): data that goes round goes on from here. */
  flow: number;
}

/**
 * A node's size before it is drawn: as BaseNode sizes it from its ports and
 * text. Its lines of text don't wrap, so the longest sets the width: the label
 * (12px), the subtitle (10px, an operator's chain) and the note (8px).
 */
export const estimatedSize = (node: Node): { width: number; height: number } => {
  // A Branch (BranchNode) is 256 wide, with a line per arm that wraps its condition,
  // under the parameters it is chosen by (10px, wrapping too: many in a long if / else if chain).
  if (node.type === "branch") {
    const conditions = branchConditions(node);
    const lines = [...conditions, ""].map((condition) => Math.max(1, Math.ceil(condition.length / 26)));
    const params = [...new Set(conditions.flatMap(paramsRead))];
    const chosenBy = `Chosen by the parameters ${params.join(", ")}`;
    const chosenByLines = Math.max(1, Math.ceil(chosenBy.length / 44));
    return { width: 256, height: 80 + (chosenByLines - 1) * 15 + lines.reduce((sum, count) => sum + count * 17 + 10, 0) };
  }
  const data = node.data as {
    inputs?: unknown[];
    outputs?: unknown[];
    label?: unknown;
    subtitle?: unknown;
    note?: unknown;
  };
  const ports = Math.max(data.inputs?.length ?? 0, data.outputs?.length ?? 0);
  const length = (text: unknown) => (typeof text === "string" ? text.length : 0);
  const text = Math.max(
    length(data.label) * 8 + 60,
    length(data.subtitle) * 5.2 + 30,
    length(data.note) * 4.2 + 30,
  );
  return {
    width: Math.min(1200, Math.max(170, Math.ceil(text))),
    height: Math.max(100, 56 + ports * 32) + 30,
  };
};

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return sorted.length === 0 ? 0 : sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
};

const armOf = (node: Node): string => {
  const branch = node.data.branch as { id?: string; arm?: string } | undefined;
  return branch?.id ? `${branch.id}:${branch.arm ?? ""}` : "";
};

/**
 * Columns by the longest way to each of `ids`, along `links`. Data that goes
 * round (out of a group and back in) has a link that closes the loop: going
 * through them in the order of `priority` (where the data is first), that
 * link is left out, so what comes first stays first.
 */
const layers = (
  ids: string[],
  links: Array<[string, string]>,
  priority: Map<string, number>,
): { incoming: Map<string, string[]>; outgoing: Map<string, string[]>; rank: Map<string, number> } => {
  const known = new Set(ids);
  const all = new Map<string, string[]>();
  for (const [from, to] of links) {
    if (from === to || !known.has(from) || !known.has(to)) continue;
    const targets = all.get(from) ?? [];
    if (!targets.includes(to)) all.set(from, [...targets, to]);
  }
  const first = (left: string, right: string) => (priority.get(left) ?? 0) - (priority.get(right) ?? 0);
  const back = new Set<string>();
  const state = new Map<string, "open" | "done">();
  for (const start of [...ids].sort(first)) {
    if (state.has(start)) continue;
    const stack: Array<{ id: string; next: string[] }> = [{ id: start, next: [...(all.get(start) ?? [])].sort(first) }];
    state.set(start, "open");
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const to = top.next.shift();
      if (to === undefined) {
        state.set(top.id, "done");
        stack.pop();
      } else if (state.get(to) === "open") back.add(`${top.id}>${to}`);
      else if (!state.has(to)) {
        state.set(to, "open");
        stack.push({ id: to, next: [...(all.get(to) ?? [])].sort(first) });
      }
    }
  }
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const [from, targets] of all) {
    for (const to of targets) {
      if (back.has(`${from}>${to}`)) continue;
      incoming.set(to, [...(incoming.get(to) ?? []), from]);
      outgoing.set(from, [...(outgoing.get(from) ?? []), to]);
    }
  }
  const rank = new Map<string, number>();
  const waiting = new Map(ids.map((id) => [id, (incoming.get(id) ?? []).length]));
  const ready = ids.filter((id) => waiting.get(id) === 0);
  while (ready.length > 0) {
    const id = ready.pop() as string;
    rank.set(id, Math.max(0, ...(incoming.get(id) ?? []).map((source) => (rank.get(source) ?? 0) + 1)));
    for (const to of outgoing.get(id) ?? []) {
      const left = (waiting.get(to) ?? 0) - 1;
      waiting.set(to, left);
      if (left === 0) ready.push(to);
    }
  }
  return { incoming, outgoing, rank };
};

/**
 * Places boxes in columns by the longest way to them, left to right in one
 * line: each box level with what feeds it where there is room, else below.
 * Returns each box's top left corner, from (0, 0).
 */
const placeBoxes = (boxes: Box[], links: Array<[string, string]>): Map<string, { x: number; y: number }> => {
  const { incoming, outgoing, rank } = layers(
    boxes.map((box) => box.id),
    links,
    new Map(boxes.map((box) => [box.id, box.flow])),
  );
  // What nothing feeds (a channel factory, the parameters) goes just before the first step that reads it,
  // not at the start: its connections stay short.
  for (const box of boxes) {
    const readers = outgoing.get(box.id) ?? [];
    if ((incoming.get(box.id) ?? []).length > 0 || readers.length === 0) continue;
    rank.set(box.id, Math.max(0, Math.min(...readers.map((reader) => rank.get(reader) ?? 0)) - 1));
  }
  // Nodes nothing connects (code run for its effects, notes in code): not part of the line; in rows below it.
  const connected = boxes.filter((box) => incoming.has(box.id) || outgoing.has(box.id));
  const loose = connected.length > 0 ? boxes.filter((box) => !incoming.has(box.id) && !outgoing.has(box.id)) : [];
  const lined = loose.length > 0 ? connected : boxes;
  const columns: Box[][] = [];
  for (const box of lined) {
    const at = rank.get(box.id) ?? 0;
    columns[at] = [...(columns[at] ?? []), box];
  }

  // The main path: the longest chain of boxes, from its end back; it runs in one line, at the top.
  const main = new Set<string>();
  let end = lined.reduce<Box | null>((best, box) => (!best || (rank.get(box.id) ?? 0) > (rank.get(best.id) ?? 0) ? box : best), null)?.id;
  while (end !== undefined) {
    main.add(end);
    const before = (rank.get(end) ?? 0) - 1;
    // Back along steps that something feeds, not an input of its own.
    const sources = (incoming.get(end) ?? []).filter((source) => rank.get(source) === before && !main.has(source));
    end = sources.find((source) => (incoming.get(source) ?? []).length > 0) ?? sources[0];
  }
  const placed = new Map<string, { x: number; y: number }>();
  const centre = new Map<string, number>();
  let x = 0;
  const stacks: Box[][] = [];
  for (const column of columns) {
    if (!column) continue;
    // Level with what feeds it: the middle of its inputs, in code order where nothing does.
    const key = (box: Box) => {
      // On the main path: in line with the step before it on the path.
      const previous = main.has(box.id) ? (incoming.get(box.id) ?? []).find((source) => main.has(source)) : undefined;
      const along = previous !== undefined ? centre.get(previous) : undefined;
      if (along !== undefined) return along;
      // Level with the steps before it; its own inputs (nothing feeds them) go where it is.
      const sources = incoming.get(box.id) ?? [];
      const steps = sources.filter((source) => (incoming.get(source) ?? []).length > 0);
      const fed = (steps.length > 0 ? steps : sources).map((source) => centre.get(source)).filter((value): value is number => value !== undefined);
      return fed.length ? fed.reduce((sum, value) => sum + value, 0) / fed.length : Number.POSITIVE_INFINITY;
    };
    const keys = new Map(column.map((box) => [box.id, key(box)]));
    const sorted = [...column].sort(
      (left, right) => (keys.get(left.id) as number) - (keys.get(right.id) as number) || left.order - right.order,
    );
    let bottom = 0;
    let width = 0;
    let previous: Box | null = null;
    for (const box of sorted) {
      const gap = previous ? GAP_Y + (previous.arm !== box.arm ? ARM_GAP : 0) : 0;
      // Its middle level with what feeds it, unless the box above is in the way: then just below it.
      const wanted = keys.get(box.id) as number;
      const y = Math.max(bottom + gap, Number.isFinite(wanted) ? Math.round(wanted - box.height / 2) : 0);
      placed.set(box.id, { x, y });
      centre.set(box.id, y + box.height / 2);
      bottom = y + box.height;
      width = Math.max(width, box.width);
      previous = box;
    }
    stacks.push(sorted);
    x += width + GAP_X;
  }
  straighten(stacks, placed, incoming, outgoing, main);
  compact(lined, placed, incoming);
  if (loose.length > 0) {
    const right = Math.max(...lined.map((box) => (placed.get(box.id) as { x: number }).x + box.width));
    let y = Math.max(...lined.map((box) => (placed.get(box.id) as { y: number }).y + box.height)) + 3 * GAP_Y;
    let x = 0;
    let row = 0;
    for (const box of [...loose].sort((left, right) => left.order - right.order)) {
      if (x > 0 && x + box.width > Math.max(right, 1600)) {
        x = 0;
        y += row + GAP_Y;
        row = 0;
      }
      placed.set(box.id, { x, y });
      x += box.width + GAP_X;
      row = Math.max(row, box.height);
    }
  }
  return placed;
};

/**
 * Moves the boxes of each column up or down, in their order, so their lines
 * run as level as they can: each box toward the middle of what it connects to
 * (forward, what feeds it; back, what it feeds), the column's boxes moved as
 * little as their order and the room between them allow. The main path counts
 * most, so it stays one straight line.
 */
const straighten = (
  stacks: Box[][],
  placed: Map<string, { x: number; y: number }>,
  incoming: Map<string, string[]>,
  outgoing: Map<string, string[]>,
  main: Set<string>,
): void => {
  const height = new Map(stacks.flat().map((box) => [box.id, box.height]));
  const middle = (id: string) => (placed.get(id) as { y: number }).y + (height.get(id) as number) / 2;
  const settle = (stack: Box[], links: Map<string, string[]>) => {
    // Where each box would be, its top, less the room the boxes above it take: these must not decrease.
    let room = 0;
    const blocks: Array<{ sum: number; weight: number; count: number }> = [];
    const offsets: number[] = [];
    for (const [index, box] of stack.entries()) {
      if (index > 0) room += stack[index - 1].height + GAP_Y + (stack[index - 1].arm !== box.arm ? ARM_GAP : 0);
      offsets.push(room);
      const linked = (links.get(box.id) ?? []).filter((id) => placed.has(id) && height.has(id));
      // Forward, the steps before it count, not an input of its own (that comes to it).
      const steps = links === incoming ? linked.filter((id) => (incoming.get(id) ?? []).length > 0) : linked;
      const near = steps.length > 0 ? steps : linked;
      const want = near.length > 0 ? median(near.map(middle)) - box.height / 2 : (placed.get(box.id) as { y: number }).y;
      // The main path holds; an input (nothing feeds it) gives way to the steps.
      const weight = main.has(box.id) ? 1000 : near.length === 0 ? 0.2 : (incoming.get(box.id) ?? []).length === 0 ? 0.3 : 1;
      blocks.push({ sum: (want - room) * weight, weight, count: 1 });
      // Pool adjacent violators: the smallest moves that keep the order.
      while (blocks.length > 1) {
        const last = blocks[blocks.length - 1];
        const before = blocks[blocks.length - 2];
        if (before.sum / before.weight <= last.sum / last.weight) break;
        blocks.splice(-2, 2, { sum: before.sum + last.sum, weight: before.weight + last.weight, count: before.count + last.count });
      }
    }
    let index = 0;
    for (const block of blocks) {
      const level = block.sum / block.weight;
      for (let each = 0; each < block.count; each += 1, index += 1) {
        const box = stack[index];
        placed.set(box.id, { x: (placed.get(box.id) as { x: number }).x, y: Math.round(level + offsets[index]) });
      }
    }
  };
  for (let round = 0; round < 4; round += 1) {
    for (const stack of stacks) settle(stack, incoming);
    for (const stack of [...stacks].reverse()) settle(stack, outgoing);
  }
  // From the top, without empty bands across (parts that don't connect drift apart): each closed up.
  let reach = Number.NEGATIVE_INFINITY;
  let shift = 0;
  for (const box of stacks.flat().sort((left, right) => (placed.get(left.id) as { y: number }).y - (placed.get(right.id) as { y: number }).y)) {
    const at = placed.get(box.id) as { x: number; y: number };
    if (reach === Number.NEGATIVE_INFINITY) shift = at.y;
    else if (at.y - shift > reach + 2 * GAP_Y) shift = at.y - (reach + 2 * GAP_Y);
    placed.set(box.id, { x: at.x, y: at.y - shift });
    reach = Math.max(reach, at.y - shift + box.height);
  }
};

/**
 * Moves each box left to the first free place after what feeds it, so a
 * column's narrow boxes don't keep the width of its widest one. A box nothing
 * feeds (an input) goes no further left than the other boxes feeding the same
 * step, so it stays just before that step.
 */
const compact = (
  boxes: Box[],
  placed: Map<string, { x: number; y: number }>,
  incoming: Map<string, string[]>,
): void => {
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const readers = new Map<string, string[]>();
  for (const [to, sources] of incoming) for (const from of sources) readers.set(from, [...(readers.get(from) ?? []), to]);
  const sorted = [...boxes].sort((left, right) => {
    const a = placed.get(left.id) as { x: number; y: number };
    const b = placed.get(right.id) as { x: number; y: number };
    return a.x - b.x || a.y - b.y;
  });
  const moved = new Set<string>();
  const done: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const box of sorted) {
    const at = placed.get(box.id) as { x: number; y: number };
    let left = 0;
    for (const source of incoming.get(box.id) ?? []) {
      const from = placed.get(source);
      const size = byId.get(source);
      if (from && size && from.x < at.x) left = Math.max(left, from.x + size.width + GAP_X);
    }
    if ((incoming.get(box.id) ?? []).length === 0) {
      for (const reader of readers.get(box.id) ?? []) {
        for (const other of incoming.get(reader) ?? []) {
          if (other !== box.id && moved.has(other)) left = Math.max(left, (placed.get(other) as { x: number }).x);
        }
      }
      left = Math.min(left, at.x);
    }
    // Beside it: the boxes it would run into, with room between.
    const beside = done.filter((other) => other.y < at.y + box.height + GAP_Y && at.y < other.y + other.height + GAP_Y);
    const free = (x: number) => beside.every((other) => x + box.width + GAP_X <= other.x || other.x + other.width + GAP_X <= x);
    const candidates = [left, ...beside.map((other) => other.x + other.width + GAP_X)]
      .filter((x) => x >= left && x < at.x)
      .sort((a, b) => a - b);
    const x = candidates.find(free) ?? at.x;
    placed.set(box.id, { x, y: at.y });
    moved.add(box.id);
    done.push({ x, y: at.y, width: box.width, height: box.height });
  }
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
  // Where each node's data comes in the whole workflow, its groups aside.
  const flat = layers(
    free.map((node) => node.id),
    links,
    order,
  ).rank;
  const box = (node: Node): Box => ({
    id: node.id,
    ...(sizes.get(node.id) as { width: number; height: number }),
    order: order.get(node.id) ?? 0,
    arm: armOf(node),
    flow: flat.get(node.id) ?? 0,
  });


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
        flow: median(inside.map((node) => flat.get(node.id) ?? 0)),
      });
    }
    const at = placeBoxes(
      boxes,
      links.map(([from, to]) => [itemOf(from), itemOf(to)]),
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
