// Zoomed far out, a group's name is drawn larger than the canvas's scale, on
// one line above its frame (index.css, .group-frame-title). In a workflow with
// many groups, names would run over each other or over steps: only those that
// fit are shown, the larger groups' first, each moved along its frame's top
// where it covers no step if it must. The others show when zoomed in closer.

import { GROW } from "./metroLayout";

/** A frame, in the canvas's coordinates. */
export interface TitledFrame {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** How many steps it holds, written after its name. */
  steps?: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a frame's name is, on the screen's scale at this zoom: above the frame (`shift` along it), on one line with its count of steps. */
export const titleBox = (frame: Pick<TitledFrame, "title" | "x" | "y" | "steps">, zoom: number, shift = 0): Box => ({
  x: frame.x + shift,
  y: frame.y - 34 / zoom,
  // As wide as GroupNodes draws it (measured): its icon, name, count of steps, fold button and
  // room for the badge of problems found on its steps, which the frame doesn't know of.
  width: (frame.title.length * 10.5 + `${frame.steps ?? 10} steps`.length * 9 + 150) / zoom,
  height: 36 / zoom,
});

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The frames whose names are shown at this zoom, and how far along its frame
 * each is moved: the larger frames first, then each that fits, over no other
 * name and no step (`steps`, their middles).
 */
export const shownTitles = (frames: TitledFrame[], zoom: number, steps: Array<[number, number]> = []): Map<string, number> => {
  const shown = new Map<string, number>();
  const kept: Box[] = [];
  const covers = (box: Box) => steps.some(([x, y]) => x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height);
  const order = [...frames].sort((a, b) => b.width * b.height - a.width * a.height || a.y - b.y || a.x - b.x);
  for (const frame of order) {
    const room = frame.width - titleBox(frame, zoom).width;
    const shifts = [0, ...[0.25, 0.5, 0.75, 1].map((part) => part * room).filter((shift) => shift > 0)];
    const shift = shifts.find((option) => {
      const box = titleBox(frame, zoom, option);
      return !kept.some((other) => overlap(box, other)) && !covers(box);
    });
    if (shift === undefined) continue;
    kept.push(titleBox(frame, zoom, shift));
    shown.set(frame.id, shift);
  }
  return shown;
};

interface FrameNode {
  id: string;
  type?: string;
  hidden?: boolean;
  data: unknown;
  internals: { positionAbsolute: { x: number; y: number } };
  measured?: { width?: number; height?: number };
  width?: number;
  height?: number;
}

/** The frames among the canvas's nodes. */
export const titledFrames = (nodes: Iterable<FrameNode>): TitledFrame[] => {
  const frames: TitledFrame[] = [];
  for (const node of nodes) {
    if (node.type !== "groupFrame" || node.hidden) continue;
    frames.push({
      id: node.id,
      title: String((node.data as { title?: unknown }).title ?? ""),
      steps: ((node.data as { steps?: unknown }).steps as unknown[] | undefined)?.length,
      x: node.internals.positionAbsolute.x,
      y: node.internals.positionAbsolute.y,
      width: node.measured?.width ?? node.width ?? 0,
      height: node.measured?.height ?? node.height ?? 0,
    });
  }
  return frames;
};

/** Not steps: what the canvas draws around or behind them. */
const AROUND = new Set(["groupFrame", "groupFold", "branchLane", "note"]);

let seen: { nodes: unknown; zoom: number; shown: Map<string, number> } | null = null;

/** shownTitles for the canvas's nodes, worked out once for all its frames. */
export const shownTitlesOf = (nodes: Map<string, FrameNode>, zoom: number): Map<string, number> => {
  if (seen?.nodes === nodes && seen.zoom === zoom) return seen.shown;
  const steps: Array<[number, number]> = [];
  for (const node of nodes.values())
    if (!node.hidden && !AROUND.has(node.type ?? ""))
      steps.push([
        node.internals.positionAbsolute.x + (node.measured?.width ?? node.width ?? 0) / 2,
        node.internals.positionAbsolute.y + (node.measured?.height ?? node.height ?? 0) / 2,
      ]);
  const shown = shownTitles(titledFrames(nodes.values()), zoom, steps);
  seen = { nodes, zoom, shown };
  return shown;
};

/**
 * The zoom a far group's name is drawn for. On a metro map laid out for
 * `reference` (metroView.ts), the map's own: the names grow and shrink with it,
 * as part of it, and don't move about as it is zoomed. Else the canvas's, rounded.
 */
export const farTitleZoom = (zoom: number, reference: number): number => {
  if (reference > 0) return zoom <= reference * GROW ? reference : zoom / GROW;
  return 1.3 / (Math.round((1.3 / zoom) * 10) / 10);
};

/**
 * The zoom which names are shown, and where along their frames, is worked out
 * for. On a metro map, the one it is laid out for, however it is zoomed: its
 * stations' names were put around these, and a name left out there would cover
 * one if it came back zoomed in.
 */
export const titlePlacementZoom = (zoom: number, reference: number): number => (reference > 0 ? reference : farTitleZoom(zoom, reference));
