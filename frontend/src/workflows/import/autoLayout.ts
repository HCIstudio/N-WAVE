// Positions for nodes a script doesn't place: columns by how many steps come
// before (left to right), each column's nodes in the order of what feeds
// them. A group's steps are placed together, as one block in the columns
// around them, so its frame holds only its own steps. A column much taller
// than the others goes on in the next one, and a long pipeline's columns go
// on in bands, one below the other (as many as make the layout closest to a
// screen's shape). An input goes in the column before the step that reads it,
// a step on the longest chain lines up with the one before it, and then each
// node moves left as far as what feeds it allows, so a column's narrow nodes
// don't keep the width of its widest one. Nodes that already have a
// place keep it, and the others fill in by depth; notes go above.

import type { Edge, Node } from "@xyflow/react";
import { branchChain, branchConditions } from "../../branches/branches";
import { isChannelCode, LARGE_WORKFLOW_STEPS } from "../../canvas/canvasViews";
import { groupOf as groupOfStep, isGroupable } from "../../groups/groups";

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

/**
 * A node's size before it is drawn: as BaseNode sizes it from its ports and
 * text. Its lines of text don't wrap, so the longest sets the width: the label
 * (12px), the subtitle (10px, an operator's chain) and the note (8px).
 */
export const estimatedSize = (node: Node): { width: number; height: number } => {
  // A Branch (BranchNode) is 256 wide, with a line per arm that wraps its condition.
  if (node.type === "branch") {
    const lines = [...branchConditions(node), ""].map((condition) => Math.max(1, Math.ceil(condition.length / 26)));
    return { width: 256, height: 80 + lines.reduce((sum, count) => sum + count * 17 + 10, 0) };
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
  for (const box of boxes) depth(box.id, new Set());
  // What nothing feeds (a channel factory, the parameters) goes just before the first step that reads it,
  // not at the start: its connections stay short.
  const outgoing = new Map<string, string[]>();
  for (const [from, to] of links) {
    if (from === to || !ids.has(from) || !ids.has(to)) continue;
    outgoing.set(from, [...(outgoing.get(from) ?? []), to]);
  }
  for (const box of boxes) {
    const readers = outgoing.get(box.id) ?? [];
    if ((incoming.get(box.id) ?? []).length > 0 || readers.length === 0) continue;
    rank.set(box.id, Math.max(0, Math.min(...readers.map((reader) => rank.get(reader) ?? 0)) - 1));
  }
  const columns: Box[][] = [];
  for (const box of boxes) {
    const at = rank.get(box.id) ?? 0;
    columns[at] = [...(columns[at] ?? []), box];
  }

  // The main path: the longest chain of boxes, from its end back; it runs in one line, at the top.
  const main = new Set<string>();
  let end = boxes.reduce<Box | null>((best, box) => (!best || (rank.get(box.id) ?? 0) > (rank.get(best.id) ?? 0) ? box : best), null)?.id;
  while (end !== undefined) {
    main.add(end);
    const before = (rank.get(end) ?? 0) - 1;
    end = (incoming.get(end) ?? []).find((source) => rank.get(source) === before && !main.has(source));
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
      // On the main path: in line with the step before it on the path.
      const previous = main.has(box.id) ? (incoming.get(box.id) ?? []).find((source) => main.has(source)) : undefined;
      const along = previous !== undefined ? centre.get(previous) : undefined;
      if (along !== undefined) return along;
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
  if (!bands || drawn.length < 2) {
    compact(boxes, placed, incoming);
    return placed;
  }

  // Much wider than tall: the columns go on in bands, one below the other, about as a screen is
  // shaped. Of a few counts of bands, the one that takes the least room.
  const width = x - GAP_X;
  const height = Math.max(...drawn.map((column) => column.height));
  const guess = Math.round(Math.sqrt(width / (ASPECT * height)));
  const unbanded = new Map(placed);
  let best: { area: number; placed: Map<string, { x: number; y: number }> } | null = null;
  for (let count = Math.max(1, guess - 1); count <= guess + 2; count += 1) {
    const banded = inBands(boxes, drawn, unbanded, incoming, width / count);
    const right = Math.max(...boxes.map((box) => (banded.get(box.id) as { x: number }).x + box.width));
    const bottom = Math.max(...boxes.map((box) => (banded.get(box.id) as { y: number }).y + box.height));
    const shape = right / bottom;
    const area = right * bottom * (shape > 3.5 || shape < 0.8 ? 4 : 1);
    if (!best || area < best.area) best = { area, placed: banded };
  }
  return (best as { placed: Map<string, { x: number; y: number }> }).placed;
};

/** The columns in bands about `target` wide, one below the other, each band packed on its own. */
const inBands = (
  boxes: Box[],
  drawn: Array<{ x: number; width: number; height: number; ids: string[] }>,
  unbanded: Map<string, { x: number; y: number }>,
  incoming: Map<string, string[]>,
  target: number,
): Map<string, { x: number; y: number }> => {
  const placed = new Map(unbanded);
  const bandOf = new Map<string, number>();
  let band = 0;
  let bandStart = 0;
  let bandTop = 0;
  let bandHeight = 0;
  for (const column of drawn) {
    if (column.x > bandStart && column.x + column.width - bandStart > target * 1.05) {
      bandTop += bandHeight + BAND_GAP;
      bandStart = column.x;
      bandHeight = 0;
      band += 1;
    }
    bandHeight = Math.max(bandHeight, column.height);
    for (const id of column.ids) {
      const at = placed.get(id) as { x: number; y: number };
      placed.set(id, { x: at.x - bandStart, y: at.y + bandTop });
      bandOf.set(id, band);
    }
  }
  // What feeds a box from an earlier band doesn't hold it back.
  for (let each = 0; each <= band; each += 1) {
    const inBand = boxes.filter((box) => bandOf.get(box.id) === each);
    const ids = new Set(inBand.map((box) => box.id));
    const fed = new Map([...incoming].map(([id, sources]) => [id, sources.filter((source) => ids.has(source))]));
    compact(inBand, placed, fed);
  }
  return placed;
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

/** Step to step through channel code: a link from each step to each step its data reaches through it. */
const throughCode = (nodes: Node[], edges: Edge[]): Edge[] => {
  const code = new Set(nodes.filter(isChannelCode).map((node) => node.id));
  const next = new Map<string, string[]>();
  for (const edge of edges) next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
  const links: Edge[] = [];
  for (const start of nodes) {
    if (code.has(start.id)) continue;
    const seen = new Set<string>();
    const queue = (next.get(start.id) ?? []).filter((id) => code.has(id));
    while (queue.length > 0) {
      const current = queue.shift() as string;
      if (seen.has(current)) continue;
      seen.add(current);
      for (const target of next.get(current) ?? []) {
        if (code.has(target)) queue.push(target);
        else if (target !== start.id) links.push({ id: `through:${start.id}->${target}`, source: start.id, target });
      }
    }
  }
  return links;
};

/**
 * Channel code under the steps: each group's (and the workflow's own) as one
 * block, as near as it can be below the group's steps, its nodes in rows in
 * the order of the steps they lead to (else come from).
 */
const placeCodeBelow = (code: Node[], steps: Node[], edges: Edge[], groupOf: (node: Node) => string | null): void => {
  if (code.length === 0) return;
  const at = new Map(steps.map((node) => [node.id, node.position]));
  const sizes = new Map(code.map((node) => [node.id, estimatedSize(node)]));
  const next = new Map<string, string[]>();
  const previous = new Map<string, string[]>();
  for (const edge of edges) {
    next.set(edge.source, [...(next.get(edge.source) ?? []), edge.target]);
    previous.set(edge.target, [...(previous.get(edge.target) ?? []), edge.source]);
  }
  // The first step along: what it feeds, else what feeds it.
  const nearest = (id: string, links: Map<string, string[]>) => {
    const seen = new Set([id]);
    const queue = [...(links.get(id) ?? [])];
    while (queue.length > 0) {
      const current = queue.shift() as string;
      if (seen.has(current)) continue;
      seen.add(current);
      const step = at.get(current);
      if (step) return step.x;
      queue.push(...(links.get(current) ?? []));
    }
    return undefined;
  };
  const wanted = new Map(code.map((node) => [node.id, nearest(node.id, next) ?? nearest(node.id, previous) ?? 0]));
  const blocks = new Map<string, Node[]>();
  for (const node of code) {
    const key = groupOf(node) ?? "";
    blocks.set(key, [...(blocks.get(key) ?? []), node]);
  }
  // Below everything, a skyline: each block goes where it is wanted, below what is there already.
  const top = Math.max(0, ...steps.map((node) => node.position.y + estimatedSize(node).height)) + BAND_GAP;
  const stepsRight = Math.max(0, ...steps.map((node) => node.position.x + estimatedSize(node).width));
  const placedBlocks: Array<{ x: number; y: number; width: number; height: number }> = [];
  const below = (x: number, width: number) =>
    Math.max(top, ...placedBlocks.filter((other) => other.x < x + width + GAP_X && x < other.x + other.width + GAP_X).map((other) => other.y + other.height + BAND_GAP / 2));
  const order = [...blocks].map(([key, members]) => {
    const xs = steps.filter((node) => (groupOf(node) ?? "") === key).map((node) => node.position.x);
    return { members, x: xs.length > 0 ? Math.min(...xs) : Math.min(...members.map((node) => wanted.get(node.id) as number)) };
  });
  for (const { members, x } of order.sort((left, right) => left.x - right.x)) {
    // In rows about as wide as the block's nodes need to be not too tall.
    const area = members.reduce((sum, node) => sum + ((sizes.get(node.id)?.width ?? 0) + GAP_X / 2) * ((sizes.get(node.id)?.height ?? 0) + GAP_Y), 0);
    const width = Math.max(600, Math.sqrt(area * 3));
    const rows: Array<{ end: number; height: number }> = [];
    const inside = new Map<string, { x: number; row: number }>();
    for (const node of [...members].sort((left, right) => (wanted.get(left.id) as number) - (wanted.get(right.id) as number))) {
      const size = sizes.get(node.id) as { width: number; height: number };
      let row = rows.findIndex((candidate) => candidate.end + size.width <= width);
      if (row < 0) {
        rows.push({ end: 0, height: 0 });
        row = rows.length - 1;
      }
      inside.set(node.id, { x: rows[row].end, row });
      rows[row].end += size.width + GAP_X / 2;
      rows[row].height = Math.max(rows[row].height, size.height);
    }
    const blockWidth = Math.max(...rows.map((row) => row.end));
    const rowTops: number[] = [];
    for (let index = 0; index < rows.length; index += 1) rowTops.push(index === 0 ? 0 : rowTops[index - 1] + rows[index - 1].height + GAP_Y);
    const blockHeight = rowTops[rows.length - 1] + rows[rows.length - 1].height;
    // Where it is wanted, else beside a block already there where that is much less deep.
    const right = Math.max(stepsRight, x + blockWidth);
    const spots = [x, 0, ...placedBlocks.flatMap((other) => [other.x + FRAME.side, other.x + other.width + GAP_X + FRAME.side])].filter(
      (candidate) => candidate >= 0 && candidate + blockWidth <= right,
    );
    const best = spots.reduce((chosen, candidate) =>
      below(candidate, blockWidth) + Math.abs(candidate - x) * 0.5 < below(chosen, blockWidth) + Math.abs(chosen - x) * 0.5 ? candidate : chosen,
    );
    // Room for its frame's title (groupFrames), and between frames.
    const y = below(best, blockWidth) + FRAME.top;
    for (const node of members) {
      const spot = inside.get(node.id) as { x: number; row: number };
      node.position = { x: best + spot.x, y: y + rowTops[spot.row] };
    }
    placedBlocks.push({ x: best - FRAME.side, y: y - FRAME.top, width: blockWidth + 2 * FRAME.side, height: blockHeight + FRAME.top + FRAME.side });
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
  const all = nodes.filter((node) => !placed.has(node.id) && node.type !== "note");
  // A large workflow opens with its channel code hidden (useCanvasView): its steps laid out
  // together, connected through the code between them; the code below them, under what reads it.
  const apart = all.filter(isGroupable).length > LARGE_WORKFLOW_STEPS && all.some(isChannelCode);
  const free = apart ? all.filter((node) => !isChannelCode(node)) : all;
  if (apart) edges = [...edges, ...throughCode(all, edges)];
  const order = new Map(nodes.map((node, index) => [node.id, index]));
  const sizes = new Map(free.map((node) => [node.id, estimatedSize(node)]));
  const links = edges.map((edge): [string, string] => [edge.source, edge.target]);
  const box = (node: Node): Box => ({ id: node.id, ...(sizes.get(node.id) as { width: number; height: number }), order: order.get(node.id) ?? 0, arm: armOf(node) });

  // A column about as tall as the whole layout would be wide.
  const area = [...sizes.values()].reduce((sum, size) => sum + (size.width + GAP_X) * (size.height + GAP_Y), 0);
  const tallest = Math.max(800, Math.sqrt(area) * 0.4);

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
  if (apart) placeCodeBelow(all.filter(isChannelCode), free, edges, groupOf);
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
