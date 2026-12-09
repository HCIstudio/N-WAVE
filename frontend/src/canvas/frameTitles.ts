// Zoomed far out, a group's name is drawn larger than the canvas's scale, on
// one line above its frame (index.css, .group-frame-title). In a workflow with
// many groups, names would run over each other: only those that fit are shown,
// the larger groups' first. The others show when zoomed in closer.

/** A frame, in the canvas's coordinates. */
export interface TitledFrame {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a frame's name is, on the screen's scale at this zoom: above the frame, on one line with its count of steps. */
export const titleBox = (frame: Pick<TitledFrame, "title" | "x" | "y">, zoom: number): Box => ({
  x: frame.x,
  y: frame.y - 34 / zoom,
  width: ((frame.title.length + 10) * 10 + 30) / zoom,
  height: 36 / zoom,
});

const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The frames whose names are shown at this zoom: the larger frames first, then each that fits. */
export const shownTitles = (frames: TitledFrame[], zoom: number): Set<string> => {
  const shown = new Set<string>();
  const kept: Box[] = [];
  const order = [...frames].sort((a, b) => b.width * b.height - a.width * a.height || a.y - b.y || a.x - b.x);
  for (const frame of order) {
    const box = titleBox(frame, zoom);
    if (kept.some((other) => overlap(box, other))) continue;
    kept.push(box);
    shown.add(frame.id);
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
      x: node.internals.positionAbsolute.x,
      y: node.internals.positionAbsolute.y,
      width: node.measured?.width ?? node.width ?? 0,
      height: node.measured?.height ?? node.height ?? 0,
    });
  }
  return frames;
};

let seen: { nodes: unknown; zoom: number; shown: Set<string> } | null = null;

/** shownTitles for the canvas's nodes, worked out once for all its frames. */
export const shownTitlesOf = (nodes: Map<string, FrameNode>, zoom: number): Set<string> => {
  if (seen?.nodes === nodes && seen.zoom === zoom) return seen.shown;
  const shown = shownTitles(titledFrames(nodes.values()), zoom);
  seen = { nodes, zoom, shown };
  return shown;
};
