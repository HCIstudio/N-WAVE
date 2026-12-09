// A large workflow zoomed far out, as a metro map (MetroLayer): each step a
// station in its group's color, each connection a line from station to
// station, level, upright or at 45°, the lines meeting at a station side by
// side (bundleLines), and the names of as many stations as fit, the more
// connected ones first, off the stations and the lines. Only what is drawn;
// the steps stay where they are, and zoomed in again they are the nodes as ever.

import { groupColor } from "../groups/groupColors";

export type Point = [number, number];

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

export type Box = { x: number; y: number; width: number; height: number };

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
 * above or left of it, or off a corner, where no other name or station is,
 * and where no line runs (`lines`) if there is such a place. The selected one
 * first, then by how connected they are. A station's `lanes` (bundleLines)
 * make it taller. `measure` gives a text's width.
 */
export const placeLabels = (
  stations: Array<{ id: string; x: number; y: number; label: string; priority: number; lanes?: [number, number] }>,
  measure: (text: string) => number,
  {
    radius = 6,
    lineHeight = 14,
    taken = [] as Box[],
    lines = [] as Box[],
  }: { radius?: number; lineHeight?: number; taken?: Box[]; lines?: Box[] } = {},
): LabelBox[] => {
  const CELL = 64;
  const grid = (boxes: Box[]) => {
    const map = new Map<string, Box[]>();
    const add = (box: Box) => {
      for (const key of cells(box)) {
        const cell = map.get(key);
        if (cell) cell.push(box);
        else map.set(key, [box]);
      }
    };
    const free = (box: Box) =>
      cells(box).every((key) =>
        (map.get(key) ?? []).every(
          (other) => box.x + box.width <= other.x || other.x + other.width <= box.x || box.y + box.height <= other.y || other.y + other.height <= box.y,
        ),
      );
    for (const box of boxes) add(box);
    return { add, free };
  };
  const cells = (box: Box) => {
    const keys: string[] = [];
    for (let cx = Math.floor(box.x / CELL); cx <= Math.floor((box.x + box.width) / CELL); cx += 1)
      for (let cy = Math.floor(box.y / CELL); cy <= Math.floor((box.y + box.height) / CELL); cy += 1) keys.push(`${cx},${cy}`);
    return keys;
  };
  // The stations themselves: a name doesn't cover one.
  const solid = grid([
    ...taken,
    ...stations.map(({ x, y, lanes: [top, bottom] = [0, 0] }) => ({ x: x - radius, y: y + top - radius, width: 2 * radius, height: bottom - top + 2 * radius })),
  ]);
  const runs = grid(lines);
  const placed: LabelBox[] = [];
  const spotsOf = (station: (typeof stations)[number], width: number): Array<[number, number]> => {
    const gap = radius + 3;
    const [top, bottom] = station.lanes ?? [0, 0];
    const { x, y } = station;
    return [
      [x + gap, y - lineHeight / 2],
      [x - width / 2, y + bottom + gap],
      [x - width / 2, y + top - gap - lineHeight],
      [x + gap - 2, y + top - gap - lineHeight + 2],
      [x + gap - 2, y + bottom + gap - 2],
      [x - gap - width, y - lineHeight / 2],
    ];
  };
  for (const station of [...stations].sort((left, right) => right.priority - left.priority)) {
    if (!station.label) continue;
    const text = shortName(station.label);
    const width = measure(text) + 4;
    const spots = spotsOf(station, width).map(([x, y]) => ({ x, y, width, height: lineHeight }));
    const box = spots.find((spot) => solid.free(spot) && runs.free(spot)) ?? spots.find((spot) => solid.free(spot));
    if (!box) continue;
    solid.add(box);
    placed.push({ id: station.id, text, ...box });
  }
  return placed;
};

export interface BundleLine {
  id: string;
  from: string;
  to: string;
  /** Where it leaves its station and reaches the other, on the screen (endOf). */
  start: Point;
  end: Point;
  /** A long line (canvasViews.ts, markDistant): drawn whole only when lit, it takes no lane or track. */
  long?: boolean;
}

export interface Bundled {
  /** Each line's route, on the screen. */
  routes: Map<string, Point[]>;
  /** How far each station's lanes reach above (negative) and below its middle. */
  lanes: Map<string, [number, number]>;
}

/** A station's lanes reach this far at most (px), and not into the next station: beyond, they run closer together. */
const SPREAD = 220;
/** How many tracks either side of a line's own a line may move to, to run clear. */
const TRACKS = 14;

/**
 * The lines as a metro map draws them: the lines into one station side by
 * side, in lanes, ordered by where they come from (and those out of one by
 * where they go), so the lines meeting at a station run together as one
 * bundle and none crosses another there. Each line then runs level on a track
 * of its own: its lane at the station it goes to, or at the one it comes
 * from, or the next track free, so no two lines run over each other and none
 * runs through a station it does not stop at. The short ones choose first.
 * Lines that go more down than across run upright, nested. A `long` line
 * takes no lane or track: it runs from the middle of one station to the other.
 * `spacing` is how far apart lanes and tracks are; `radius` a station's.
 */
export const bundleLines = (stations: Map<string, Point>, lines: BundleLine[], spacing: number, radius: number): Bundled => {
  const into = new Map<string, BundleLine[]>();
  const outOf = new Map<string, BundleLine[]>();
  for (const line of lines) {
    if (line.long) continue;
    into.set(line.to, [...(into.get(line.to) ?? []), line]);
    outOf.set(line.from, [...(outOf.get(line.from) ?? []), line]);
  }
  // Where the stations are, by row, to keep tracks from running through them.
  const ROW = 32;
  const rows = new Map<number, Array<[string, Point]>>();
  const columns = new Map<number, Array<[string, Point]>>();
  for (const [id, point] of stations) {
    for (const [by, key] of [[rows, Math.floor(point[1] / ROW)], [columns, Math.floor(point[0] / ROW)]] as const) {
      const list = by.get(key);
      if (list) list.push([id, point]);
      else by.set(key, [[id, point]]);
    }
  }
  // How far a station's lanes may reach: not into the next station above or below.
  const room = new Map<string, number>();
  for (const [id, [x, y]] of stations) {
    let nearest = Number.POSITIVE_INFINITY;
    for (let key = Math.floor((x - radius * 3) / ROW); key <= Math.floor((x + radius * 3) / ROW); key += 1)
      for (const [other, [ox, oy]] of columns.get(key) ?? []) if (other !== id && Math.abs(ox - x) < radius * 3) nearest = Math.min(nearest, Math.abs(oy - y));
    room.set(id, Math.max(0, Math.min(SPREAD, nearest - 3 * radius)));
  }
  const lanes = new Map<string, [number, number]>();
  const startY = new Map<string, number>();
  const endY = new Map<string, number>();
  const assign = (groups: Map<string, BundleLine[]>, other: (line: BundleLine) => Point, ys: Map<string, number>, at: (line: BundleLine) => Point) => {
    for (const [id, group] of groups) {
      group.sort((left, right) => other(left)[1] - other(right)[1] || other(left)[0] - other(right)[0] || left.id.localeCompare(right.id));
      const step = group.length > 1 ? Math.min(spacing, (room.get(id) ?? SPREAD) / (group.length - 1)) : 0;
      const [top, bottom] = lanes.get(id) ?? [0, 0];
      const first = (-(group.length - 1) * step) / 2 || 0;
      for (const [index, line] of group.entries()) ys.set(line.id, at(line)[1] + first + index * step);
      lanes.set(id, [Math.min(top, first), Math.max(bottom, -first)]);
    }
  };
  assign(into, (line) => line.start, endY, (line) => line.end);
  assign(outOf, (line) => line.end, startY, (line) => line.start);

  const clear = radius + spacing / 2;
  const throughStation = (level: boolean, track: number, low: number, high: number, line: BundleLine) => {
    for (let key = Math.floor((track - clear) / ROW); key <= Math.floor((track + clear) / ROW); key += 1)
      for (const [id, [x, y]] of (level ? rows : columns).get(key) ?? []) {
        const [across, along] = level ? [y, x] : [x, y];
        if (id !== line.from && id !== line.to && Math.abs(across - track) < clear && along > low && along < high) return true;
      }
    return false;
  };
  // The runs taken, level and upright, by track.
  const taken = { level: new Map<number, Array<[number, number]>>(), upright: new Map<number, Array<[number, number]>>() };
  const keyOf = (track: number) => Math.round(track / spacing);
  const free = (level: boolean, track: number, low: number, high: number) => {
    const runs = level ? taken.level : taken.upright;
    for (let key = keyOf(track) - 1; key <= keyOf(track) + 1; key += 1)
      for (const [from, to] of runs.get(key) ?? []) if (from < high + spacing && low - spacing < to) return false;
    return true;
  };
  const take = (level: boolean, track: number, low: number, high: number) => {
    const runs = level ? taken.level : taken.upright;
    const key = keyOf(track);
    runs.set(key, [...(runs.get(key) ?? []), [low, high]]);
  };
  // Nested: of the lines leaving a station upright the same way, the one going farthest turns first.
  const turn = new Map<string, number>();
  for (const group of outOf.values()) {
    const upright = group.filter((line) => Math.abs(line.end[1] - line.start[1]) > Math.abs(line.end[0] - line.start[0]));
    const up = upright.filter((line) => line.end[1] < line.start[1]).sort((left, right) => left.end[1] - right.end[1]);
    const down = upright.filter((line) => line.end[1] >= line.start[1]).sort((left, right) => right.end[1] - left.end[1]);
    for (const list of [up, down]) for (const [index, line] of list.entries()) turn.set(line.id, index);
  }

  const routes = new Map<string, Point[]>();
  const stub = spacing * 2;
  const finish = (line: BundleLine, points: Point[]) =>
    routes.set(
      line.id,
      points.filter((point, index) => index === 0 || point[0] !== points[index - 1][0] || point[1] !== points[index - 1][1]),
    );
  for (const line of [...lines].sort((left, right) => Math.abs(left.end[0] - left.start[0]) - Math.abs(right.end[0] - right.start[0]))) {
    const [sx] = line.start;
    const [tx] = line.end;
    const sy = startY.get(line.id) ?? line.start[1];
    const ty = endY.get(line.id) ?? line.end[1];
    const dir = tx >= sx ? 1 : -1;
    const across = Math.abs(tx - sx);
    const points: Point[] = [[sx, sy]];
    if (across >= Math.abs(ty - sy) + 2 * stub) {
      // Level, on a track: its lane at the end, at the start, or the nearest free.
      const candidates = [ty, sy];
      for (let k = 1; k <= TRACKS; k += 1) candidates.push(ty - k * spacing, ty + k * spacing, sy - k * spacing, sy + k * spacing);
      const fits = (track: number) => Math.abs(sy - track) + Math.abs(track - ty) + 2 * stub <= across;
      const span = (track: number): [number, number] => {
        const a = track === sy ? sx : sx + dir * (stub + Math.abs(sy - track));
        const b = track === ty ? tx : tx - dir * (stub + Math.abs(track - ty));
        return [Math.min(a, b), Math.max(a, b)];
      };
      const track = line.long
        ? ty
        : (candidates
          .filter(fits)
          .sort((left, right) => Math.abs(sy - left) + Math.abs(left - ty) - (Math.abs(sy - right) + Math.abs(right - ty)))
          .find((option) => {
            const [low, high] = span(option);
            return free(true, option, low, high) && !throughStation(true, option, low, high, line);
          }) ?? ty);
      const [low, high] = span(track);
      if (!line.long) take(true, track, low, high);
      if (track !== sy) points.push([sx + dir * stub, sy], [sx + dir * (stub + Math.abs(sy - track)), track]);
      if (track !== ty) points.push([tx - dir * (stub + Math.abs(track - ty)), track], [tx - dir * stub, ty]);
    } else {
      // Upright: out level, down (or up) a track of its own, level in.
      const low = Math.min(sy, ty);
      const high = Math.max(sy, ty);
      const nested = turn.get(line.id) ?? 0;
      const candidates: number[] = [];
      for (let k = 0; k <= TRACKS * 2; k += 1) candidates.push(sx + dir * (stub + (nested + k) * spacing));
      const track = line.long ? candidates[0] : (candidates.find((option) => free(false, option, low, high) && !throughStation(false, option, low, high, line)) ?? candidates[0]);
      if (!line.long) take(false, track, low, high);
      points.push([track, sy], [track, ty]);
    }
    points.push([tx, ty]);
    finish(line, points);
  }

  return { routes, lanes };
};

