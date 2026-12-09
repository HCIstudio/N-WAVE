// A large workflow zoomed far out, as a metro map (MetroLayer): each step a
// station in its group's color, each connection a line from station to
// station, level, with a 45° run between, and the names of as many stations
// as fit, the more connected ones first. Only what is drawn; the steps stay
// where they are, and zoomed in again they are the nodes as ever.

import { groupColor } from "../groups/groupColors";

export type Point = [number, number];

/**
 * From one station to another as a metro line runs: level (or upright, when
 * it goes more down than across), with one run at 45°. In the middle; or
 * `early`, then level into the station, so the lines into one station reached
 * from many meet as one trunk; or `late`, so those out of one that feeds many
 * leave it as one.
 */
export const metroRoute = ([sx, sy]: Point, [tx, ty]: Point, bend: "middle" | "early" | "late" = "middle"): Point[] => {
  const dx = tx - sx;
  const dy = ty - sy;
  const across = Math.abs(dx) >= Math.abs(dy);
  // Along the main direction, how much is level (or upright): the rest is the 45° run.
  const straight = Math.abs(Math.abs(dx) - Math.abs(dy));
  const step = (along: number): Point => (across ? [sx + Math.sign(dx) * along, sy] : [sx, sy + Math.sign(dy) * along]);
  const back = (along: number): Point => (across ? [tx - Math.sign(dx) * along, ty] : [tx, ty - Math.sign(dy) * along]);
  if (bend === "early") return [[sx, sy], back(straight), [tx, ty]];
  if (bend === "late") return [[sx, sy], step(straight), [tx, ty]];
  return [[sx, sy], step(straight / 2), back(straight / 2), [tx, ty]];
};

/** Lines into (or out of) a station from this many meet as one trunk at it. */
export const TRUNK = 4;

export type StationKind = "step" | "input" | "branch" | "code" | "fold";

export interface Station {
  id: string;
  /** Its middle, and its box (a folded group's lines end at its sides), on the canvas. */
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
  kind: StationKind;
  /** Its group's color, or none (the workflow's own steps). */
  color: string | null;
  /** Lines of more than one color meet at it: drawn as an interchange. */
  interchange: boolean;
  /** Connections in and out: the more, the sooner its name is drawn. */
  degree: number;
  selected: boolean;
  /** Off a selected step's path (#317). */
  dim: boolean;
}

export interface MetroLine {
  id: string;
  from: string;
  to: string;
  color: string;
  /** A connection made in code (dashed, amber), or one the user drew. */
  code: boolean;
  /** Between two groups (or a group and the workflow's own steps): a transfer, drawn thin. */
  transfer: boolean;
  /** Between steps far apart (canvasViews.ts, markDistant): drawn thin too. */
  distant: boolean;
  dim: boolean;
}

export interface MetroScene {
  stations: Map<string, Station>;
  lines: MetroLine[];
}

/** The lines of the workflow's own steps (in no group). */
export const NO_GROUP_COLOR = "#94a3b8";
const CODE_COLOR = "#d97706";

const INPUT_TYPES = new Set(["fileInput", "samplesheet", "parameters", "input"]);
const CODE_TYPES = new Set(["channelOperator", "operator"]);
/** Drawn by the canvas around or behind steps: no stations. */
const CONTAINER_TYPES = new Set(["groupFrame", "branchLane", "note"]);

export interface SceneNode {
  id: string;
  type?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  data: Record<string, unknown>;
  selected?: boolean;
  className?: string;
  hidden?: boolean;
}

export interface SceneEdge {
  id: string;
  source: string;
  target: string;
  data?: Record<string, unknown>;
  className?: string;
  hidden?: boolean;
}

const kindOf = (type: string | undefined): StationKind =>
  type === "groupFold" ? "fold" : type === "branch" ? "branch" : INPUT_TYPES.has(type ?? "") ? "input" : CODE_TYPES.has(type ?? "") ? "code" : "step";

/** The stations and lines of what the canvas shows: its nodes (frames give the groups' colors) and connections. */
export const metroScene = (nodes: SceneNode[], edges: SceneEdge[]): MetroScene => {
  // A group's color: its frame's (all its members), a folded group's own.
  const colorOf = new Map<string, string>();
  for (const node of nodes) {
    const data = node.data as { members?: unknown; color?: unknown };
    if ((node.type === "groupFrame" || node.type === "groupFold") && typeof data.color === "number") {
      const color = groupColor(data.color);
      if (node.type === "groupFold") colorOf.set(node.id, color);
      if (Array.isArray(data.members)) for (const member of data.members) if (!colorOf.has(String(member))) colorOf.set(String(member), color);
    }
  }
  const stations = new Map<string, Station>();
  for (const node of nodes) {
    if (node.hidden || CONTAINER_TYPES.has(node.type ?? "")) continue;
    const data = node.data as { label?: unknown; title?: unknown };
    stations.set(node.id, {
      id: node.id,
      x: node.x + node.width / 2,
      y: node.y + node.height / 2,
      width: node.width,
      height: node.height,
      // A branch is drawn as a diamond, its name ("If") no help on a map.
      label: node.type === "branch" ? "" : String(data.title ?? data.label ?? ""),
      kind: kindOf(node.type),
      color: colorOf.get(node.id) ?? null,
      interchange: false,
      degree: 0,
      selected: Boolean(node.selected),
      dim: (node.className ?? "").includes("path-dim"),
    });
  }
  const lines: MetroLine[] = [];
  const colorsAt = new Map<string, Set<string>>();
  for (const edge of edges) {
    const from = stations.get(edge.source);
    const to = stations.get(edge.target);
    if (edge.hidden || !from || !to || from === to) continue;
    const kind = (edge.data as { kind?: unknown } | undefined)?.kind;
    // A branch's lines to its arms' steps and from its parameters: no data runs along them.
    if (kind === "branch" || kind === "branch-params") continue;
    const code = kind === "code";
    const color = code ? CODE_COLOR : (from.color ?? to.color ?? NO_GROUP_COLOR);
    lines.push({ id: edge.id, from: from.id, to: to.id, color, code, transfer: from.color !== to.color, distant: (edge.className ?? "").split(" ").includes("distant"), dim: (edge.className ?? "").includes("path-dim") });
    from.degree += 1;
    to.degree += 1;
    for (const end of [from.id, to.id]) colorsAt.set(end, (colorsAt.get(end) ?? new Set()).add(color));
  }
  for (const [id, colors] of colorsAt) {
    const station = stations.get(id);
    if (station) station.interchange = colors.size > 1;
  }
  return { stations, lines };
};

/** Where a line leaves or reaches a station: its middle; a folded group's side. */
export const endOf = (station: Station, toward: Point): Point =>
  station.kind === "fold"
    ? [station.x + (toward[0] >= station.x ? station.width / 2 : -station.width / 2), station.y]
    : [station.x, station.y];

export interface LabelBox {
  id: string;
  text: string;
  /** Its top left and size, on the screen. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** At most this long: a name longer than a metro station's is cut. */
const LONGEST = 30;

export const shortName = (text: string): string => (text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text);

/**
 * Which stations' names fit, and where: right of the station, else below,
 * above or left of it, where no other name or station is. The selected one
 * first, then by how connected they are. `measure` gives a text's width.
 */
export const placeLabels = (
  stations: Array<{ id: string; x: number; y: number; label: string; priority: number }>,
  measure: (text: string) => number,
  {
    radius = 6,
    lineHeight = 14,
    taken = [] as Array<Omit<LabelBox, "id" | "text">>,
  }: { radius?: number; lineHeight?: number; taken?: Array<Omit<LabelBox, "id" | "text">> } = {},
): LabelBox[] => {
  const CELL = 64;
  const grid = new Map<string, Array<Omit<LabelBox, "id" | "text">>>();
  const cells = (box: Omit<LabelBox, "id" | "text">) => {
    const keys: string[] = [];
    for (let cx = Math.floor(box.x / CELL); cx <= Math.floor((box.x + box.width) / CELL); cx += 1)
      for (let cy = Math.floor(box.y / CELL); cy <= Math.floor((box.y + box.height) / CELL); cy += 1) keys.push(`${cx},${cy}`);
    return keys;
  };
  const add = (box: Omit<LabelBox, "id" | "text">) => {
    for (const key of cells(box)) {
      const cell = grid.get(key);
      if (cell) cell.push(box);
      else grid.set(key, [box]);
    }
  };
  const free = (box: Omit<LabelBox, "id" | "text">) =>
    cells(box).every((key) =>
      (grid.get(key) ?? []).every(
        (other) => box.x + box.width <= other.x || other.x + other.width <= box.x || box.y + box.height <= other.y || other.y + other.height <= box.y,
      ),
    );
  for (const box of taken) add(box);
  // The stations themselves: a name doesn't cover one.
  for (const station of stations) add({ x: station.x - radius, y: station.y - radius, width: 2 * radius, height: 2 * radius });
  const placed: LabelBox[] = [];
  for (const station of [...stations].sort((left, right) => right.priority - left.priority)) {
    if (!station.label) continue;
    const text = shortName(station.label);
    const width = measure(text) + 4;
    const gap = radius + 3;
    const spots: Array<[number, number]> = [
      [station.x + gap, station.y - lineHeight / 2],
      [station.x - width / 2, station.y + gap],
      [station.x - width / 2, station.y - gap - lineHeight],
      [station.x - gap - width, station.y - lineHeight / 2],
    ];
    for (const [x, y] of spots) {
      const box = { x, y, width, height: lineHeight };
      if (!free(box)) continue;
      add(box);
      placed.push({ id: station.id, text, ...box });
      break;
    }
  }
  return placed;
};
