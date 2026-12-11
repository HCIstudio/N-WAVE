// A large workflow zoomed far out, as a metro map (MetroLayer): each step a
// station in its group's color, each connection a line from station to
// station, level, upright or at 45°, the lines meeting at a station side by
// side (bundleLines), and the names of as many stations as fit, the more
// connected ones first, off the stations and the lines. Only what is drawn;
// the steps stay where they are, and zoomed in again they are the nodes as ever.

import { groupColor } from "../groups/groupColors";
import { runsNoTasks } from "../registry/nfcore/runsNoTasks";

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
  /** Where lines through hidden channel code meet (junctionsOf): no step of its own, so not to select. */
  junction?: boolean;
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
  /** Between steps far apart (canvasViews.ts, markDistant). */
  distant: boolean;
  /**
   * Out of a station that feeds many, or into one that gathers from many (a
   * prepared reference read by most steps, reports into MultiQC): drawn faint,
   * so the lines data flows along from step to step read first.
   */
  broadcast: boolean;
  dim: boolean;
  /**
   * What runs along it: each channel between its two stations, as the output it leaves by and
   * the input it reaches, and the channel code it goes through (hidden, or a junction's).
   */
  carries: Carried[];
}

export interface Carried {
  out: string | null;
  in: string | null;
  via: string[];
  /** The channel's name in the script, when it has one. */
  channel?: string;
}

export interface MetroScene {
  stations: Map<string, Station>;
  lines: MetroLine[];
}

/** A station with lines to (or from) more stations than this broadcasts (MetroLine.broadcast). */
const BROADCAST = 4;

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
  sourceHandle?: string | null;
  targetHandle?: string | null;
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
      // A subworkflow that runs no tasks (it only sets up or reports on the run): drawn as code is.
      kind: runsNoTasks(node.data.nfcoreSubworkflowComponents) ? "code" : kindOf(node.type),
      color: colorOf.get(node.id) ?? null,
      interchange: false,
      degree: 0,
      selected: Boolean(node.selected),
      dim: (node.className ?? "").includes("path-dim"),
    });
  }
  const shown = edges.filter((edge) => {
    const kind = (edge.data as { kind?: unknown } | undefined)?.kind;
    // A branch's lines to its arms' steps and from its parameters: no data runs along them.
    return !edge.hidden && edge.source !== edge.target && stations.has(edge.source) && stations.has(edge.target) && kind !== "branch" && kind !== "branch-params";
  });
  const junctions = junctionsOf(stations, shown);
  for (const junction of junctions.stations) stations.set(junction.id, junction);
  // One line between two stations, however many channels run between them, as on a map.
  const byPair = new Map<string, MetroLine>();
  const colorsAt = new Map<string, Set<string>>();
  const add = (id: string, from: Station, to: Station, code: boolean, distant: boolean, dim: boolean, carried: Carried) => {
    const pair = `${from.id}>${to.id}>${code}`;
    const known = byPair.get(pair);
    if (known) {
      known.distant &&= distant;
      known.dim &&= dim;
      if (!known.carries.some((other) => other.out === carried.out && other.in === carried.in && other.via.join() === carried.via.join() && other.channel === carried.channel)) known.carries.push(carried);
      return;
    }
    const color = code ? CODE_COLOR : (from.color ?? to.color ?? NO_GROUP_COLOR);
    // Through a junction, a connection through code: thin, as between groups.
    const transfer = from.color !== to.color || Boolean(from.junction || to.junction);
    byPair.set(pair, { id, from: from.id, to: to.id, color, code, transfer, distant, dim, broadcast: false, carries: [carried] });
    from.degree += 1;
    to.degree += 1;
    for (const end of [from.id, to.id]) colorsAt.set(end, (colorsAt.get(end) ?? new Set()).add(color));
  };
  for (const edge of shown) {
    const from = stations.get(edge.source) as Station;
    const to = stations.get(edge.target) as Station;
    const code = (edge.data as { kind?: unknown } | undefined)?.kind === "code";
    const distant = (edge.className ?? "").split(" ").includes("distant");
    const dim = (edge.className ?? "").includes("path-dim");
    const junction = stations.get(junctions.through.get(edge.id) ?? "");
    const rawVia = (edge.data as { via?: unknown } | undefined)?.via;
    // A through edge's via lists the code nodes it skips; an imported edge's via names its channel.
    const via = Array.isArray(rawVia) ? rawVia.map((code) => String((code as { label?: unknown })?.label ?? code)) : [];
    const channel = typeof rawVia === "string" && rawVia ? rawVia : undefined;
    const carried: Carried = { out: edge.sourceHandle ?? null, in: edge.targetHandle ?? null, via, ...(channel ? { channel } : {}) };
    if (!junction) {
      add(edge.id, from, to, code, distant, dim, carried);
      continue;
    }
    // Into the junction, and out of it: the code they go through.
    add(`${edge.id}|in`, from, junction, code, distant, dim, { ...carried, in: null });
    add(`${edge.id}|out`, junction, to, code, distant, dim, { ...carried, out: null });
  }
  const lines = [...byPair.values()];
  const outs = new Map<string, number>();
  const ins = new Map<string, number>();
  for (const line of lines) {
    outs.set(line.from, (outs.get(line.from) ?? 0) + 1);
    ins.set(line.to, (ins.get(line.to) ?? 0) + 1);
  }
  // A group's own line, step to step, is never faded: only between groups (or through code) or far.
  for (const line of lines) line.broadcast = (line.transfer || line.distant) && ((outs.get(line.from) ?? 0) > BROADCAST || (ins.get(line.to) ?? 0) > BROADCAST);
  for (const junction of junctions.stations) junction.dim = lines.every((line) => (line.from !== junction.id && line.to !== junction.id) || line.dim);
  for (const [id, colors] of colorsAt) {
    const station = stations.get(id);
    if (station) station.interchange = colors.size > 1;
  }
  return { stations, lines };
};

/** How far right of the steps it reads a junction is drawn (canvas px), and how far apart it is kept from a station. */
const JUNCTION_GAP = 160;
const JUNCTION_SIZE = 40;

/**
 * With channel code hidden, a step's data reaching other steps through code
 * is a line from each step to each (canvasViews.ts, throughChannelCode): n
 * steps through one piece of code to m steps are n × m lines, as when a
 * pipeline's prepared references go to every step that uses one. Where that
 * is more than n + m, the lines meet at a junction for that code instead, a
 * small station without a name (hover it to see the code's): n lines into it,
 * m out of it. Each connection is still there, as on a metro map: change at
 * the junction. Of the code a line goes through, the junction saving the most
 * lines is taken. It is drawn just right of the steps it reads, level with them,
 * but not past the middle of the steps it feeds.
 */
export const junctionsOf = (stations: Map<string, Station>, edges: SceneEdge[]): { stations: Station[]; through: Map<string, string> } => {
  const via = new Map<string, Array<{ id: string; label: string }>>();
  for (const edge of edges) {
    const data = edge.data as { kind?: unknown; via?: unknown } | undefined;
    if (data?.kind === "through" && Array.isArray(data.via)) via.set(edge.id, data.via as Array<{ id: string; label: string }>);
  }
  const ends = new Map<string, { label: string; from: Set<string>; to: Set<string> }>();
  for (const edge of edges)
    for (const code of via.get(edge.id) ?? []) {
      const known = ends.get(code.id) ?? { label: code.label, from: new Set<string>(), to: new Set<string>() };
      known.from.add(edge.source);
      known.to.add(edge.target);
      ends.set(code.id, known);
    }
  const saving = (id: string) => {
    const known = ends.get(id);
    return known ? known.from.size * known.to.size - known.from.size - known.to.size : 0;
  };
  const through = new Map<string, string>();
  const used = new Map<string, Set<string>>();
  const reached = new Map<string, Set<string>>();
  for (const edge of edges) {
    const best = (via.get(edge.id) ?? []).reduce<string | null>((most, code) => (saving(code.id) > (most ? saving(most) : 0) ? code.id : most), null);
    if (!best) continue;
    through.set(edge.id, `junction:${best}`);
    used.set(best, (used.get(best) ?? new Set()).add(edge.source));
    reached.set(best, (reached.get(best) ?? new Set()).add(edge.target));
  }
  const junctions: Station[] = [];
  const boxes = [...stations.values()];
  const clear = (x: number, y: number) =>
    boxes.every((box) => Math.abs(box.x - x) > box.width / 2 + JUNCTION_GAP / 2 || Math.abs(box.y - y) > box.height / 2 + JUNCTION_GAP / 2);
  for (const [code, sources] of used) {
    const from = [...sources].map((id) => stations.get(id)).filter((station): station is Station => Boolean(station));
    if (from.length === 0) continue;
    // Right of the steps it reads, but not past the middle of those it feeds: a step read late
    // (a result gathered with the inputs) would otherwise take it, and every line, far right and back.
    const lefts = [...(reached.get(code) ?? [])].map((id) => stations.get(id)).flatMap((station) => (station ? [station.x - station.width / 2] : [])).sort((a, b) => a - b);
    const feeds = lefts.length ? lefts[Math.floor((lefts.length - 1) / 2)] - JUNCTION_GAP : Number.POSITIVE_INFINITY;
    const x = Math.min(Math.max(...from.map((station) => station.x + station.width / 2)) + JUNCTION_GAP, feeds);
    const middle = from.reduce((sum, station) => sum + station.y, 0) / from.length;
    // Off any station: a little lower or higher, as near as it can be.
    const offsets = Array.from({ length: 41 }, (_, index) => (index % 2 ? 1 : -1) * Math.ceil(index / 2) * (JUNCTION_SIZE + 20));
    const y = middle + (offsets.find((offset) => clear(x, middle + offset)) ?? 0);
    const counts = new Map<string, number>();
    for (const station of from) if (station.color) counts.set(station.color, (counts.get(station.color) ?? 0) + 1);
    const color = [...counts].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;
    const junction: Station = {
      id: `junction:${code}`,
      x,
      y,
      width: JUNCTION_SIZE,
      height: JUNCTION_SIZE,
      label: ends.get(code)?.label ?? "",
      kind: "code",
      color,
      interchange: false,
      degree: 0,
      selected: false,
      dim: false,
      junction: true,
    };
    junctions.push(junction);
    boxes.push(junction);
  }
  return { stations: junctions, through };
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
  /** Which of its station's places (labelSpots) it is in. */
  spot: number;
  /** Its top left and size, on the screen. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** At most this long: a name longer than a metro station's is cut. */
const LONGEST = 30;

export const shortName = (text: string): string => (text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text);

/** Where a station's name may go, in order: right of it, below, above, off its corners, left. */
export const labelSpots = (x: number, y: number, [top, bottom]: [number, number], width: number, radius: number, lineHeight: number): Box[] => {
  const gap = radius + 3;
  return (
    [
      [x + gap, y - lineHeight / 2],
      [x - width / 2, y + bottom + gap],
      [x - width / 2, y + top - gap - lineHeight],
      [x + gap - 2, y + top - gap - lineHeight + 2],
      [x + gap - 2, y + bottom + gap - 2],
      [x - gap - width, y - lineHeight / 2],
    ] as Array<[number, number]>
  ).map(([left, upper]) => ({ x: left, y: upper, width, height: lineHeight }));
};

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
  // Zoomed in, stations move apart faster than their names grow (metroLayout.ts, GROW): two names
  // clear of each other stay so only where each is on its own station's side of the other.
  const named: Array<Box & { at: Point }> = [];
  const keepsApart = (box: Box, [x, y]: Point) =>
    named.every((other) => {
      const [ox, oy] = other.at;
      const left = box.x + box.width <= other.x && x <= ox + 1;
      const right = other.x + other.width <= box.x && ox <= x + 1;
      const above = box.y + box.height <= other.y && y <= oy + 1;
      const below = other.y + other.height <= box.y && oy <= y + 1;
      const near = box.x < other.x + other.width + box.width && other.x < box.x + box.width * 2 && box.y < other.y + other.height * 3 && other.y < box.y + box.height * 3;
      return !near || left || right || above || below;
    });
  const placed: LabelBox[] = [];
  for (const station of [...stations].sort((left, right) => right.priority - left.priority)) {
    if (!station.label) continue;
    const text = shortName(station.label);
    const width = measure(text) + 4;
    const spots = labelSpots(station.x, station.y, station.lanes ?? [0, 0], width, radius, lineHeight);
    const fits = (box: Box) => solid.free(box) && keepsApart(box, [station.x, station.y]);
    const spot = spots.findIndex((box) => fits(box) && runs.free(box));
    const chosen = spot >= 0 ? spot : spots.findIndex(fits);
    if (chosen < 0) continue;
    solid.add(spots[chosen]);
    named.push({ ...spots[chosen], at: [station.x, station.y] });
    placed.push({ id: station.id, text, spot: chosen, ...spots[chosen] });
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
 * Lines that go more down than across run upright, nested. Where no track
 * keeps a line clear of every station, the one through the fewest is taken.
 * `spacing` is how far apart lanes and tracks are; `radius` a station's.
 */
export const bundleLines = (
  stations: Map<string, Point>,
  lines: BundleLine[],
  spacing: number,
  radius: number,
  /** Stations the lines meet at in one point, no lanes: junctions (junctionsOf). */
  points: ReadonlySet<string> = new Set(),
): Bundled => {
  const into = new Map<string, BundleLine[]>();
  const outOf = new Map<string, BundleLine[]>();
  for (const line of lines) {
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
      if (points.has(id)) {
        for (const line of group) ys.set(line.id, at(line)[1]);
        continue;
      }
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
  // How many stations a route runs through that it doesn't stop at.
  const through = (points: Point[], line: BundleLine) => {
    let count = 0;
    for (let index = 1; index < points.length; index += 1) {
      const [ax, ay] = points[index - 1];
      const [bx, by] = points[index];
      const length = Math.hypot(bx - ax, by - ay) || 1;
      for (let key = Math.floor((Math.min(ay, by) - clear) / ROW); key <= Math.floor((Math.max(ay, by) + clear) / ROW); key += 1)
        for (const [id, [x, y]] of rows.get(key) ?? []) {
          if (id === line.from || id === line.to || x < Math.min(ax, bx) - clear || x > Math.max(ax, bx) + clear) continue;
          // How far from the run: along it, then off it.
          const along = Math.max(0, Math.min(length, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length));
          if (Math.hypot(ax + ((bx - ax) * along) / length - x, ay + ((by - ay) * along) / length - y) < clear) count += 1;
        }
    }
    return count;
  };
  // The runs taken, level and upright, by track, and the junction whose lines took each: those share it.
  type Run = [number, number, string | null];
  const taken = { level: new Map<number, Run[]>(), upright: new Map<number, Run[]>() };
  const keyOf = (track: number) => Math.round(track / spacing);
  const free = (level: boolean, track: number, low: number, high: number, trunk: string | null) => {
    const runs = level ? taken.level : taken.upright;
    for (let key = keyOf(track) - 1; key <= keyOf(track) + 1; key += 1)
      for (const [from, to, owner] of runs.get(key) ?? []) if (from < high + spacing && low - spacing < to && !(trunk && owner === trunk && keyOf(track) === key)) return false;
    return true;
  };
  const take = (level: boolean, track: number, low: number, high: number, trunk: string | null) => {
    const runs = level ? taken.level : taken.upright;
    const key = keyOf(track);
    runs.set(key, [...(runs.get(key) ?? []), [low, high, trunk]]);
  };
  /** The junction a line leaves (or reaches): its lines out (or in) run on one track, a trunk, as far as they go together. */
  const trunks = new Map<string, number[]>();
  const trunkOf = (line: BundleLine) => (points.has(line.from) ? `${line.from}|out` : points.has(line.to) ? `${line.to}|in` : null);
  // Nested: of the lines leaving a station upright the same way, the one going farthest turns first.
  const turn = new Map<string, number>();
  for (const group of outOf.values()) {
    const upright = group.filter((line) => Math.abs(line.end[1] - line.start[1]) > Math.abs(line.end[0] - line.start[0]));
    const up = upright.filter((line) => line.end[1] < line.start[1]).sort((left, right) => left.end[1] - right.end[1]);
    const down = upright.filter((line) => line.end[1] >= line.start[1]).sort((left, right) => right.end[1] - left.end[1]);
    for (const list of [up, down]) for (const [index, line] of list.entries()) turn.set(line.id, index);
  }

  const routes = new Map<string, Point[]>();
  const clean = (points: Point[]) => points.filter((point, index) => index === 0 || point[0] !== points[index - 1][0] || point[1] !== points[index - 1][1]);
  /** Slanted runs up and straight down again (or down and up): a spike, not a track. */
  const spikes = (points: Point[]) => {
    let count = 0;
    for (let index = 2; index < points.length; index += 1) {
      const [ax, ay] = points[index - 2];
      const [bx, by] = points[index - 1];
      const [cx, cy] = points[index];
      if (ay !== by && by !== cy && ax !== bx && bx !== cx && Math.sign(by - ay) !== Math.sign(cy - by)) count += 1;
    }
    return count;
  };
  /**
   * Of the options, the cheapest: running through a station it doesn't stop at costs most (it would
   * look as if the line stopped there), then over another line's track, then going out of its way
   * (a detour above or below both its stations), then a spike (up and straight down again, with no
   * level run between). Ties go to the earlier option.
   */
  const choose = <T>(options: T[], route: (option: T) => Point[], isFree: (option: T) => boolean, line: BundleLine, extra: (option: T) => number): T => {
    let best: { option: T; cost: number } | null = null;
    for (const option of options) {
      const points = route(option);
      const cost = through(points, line) * 40 + (isFree(option) ? 0 : 12) + extra(option) + spikes(points) * 70;
      if (!best || cost < best.cost) best = { option, cost };
      if (cost === 0) break;
    }
    return (best as { option: T }).option;
  };
  /** How far a route goes above or below both its ends, in tracks. */
  const outOfWay = (points: Point[]) => {
    const ys = points.map((point) => point[1]);
    const low = Math.min(points[0][1], points[points.length - 1][1]);
    const high = Math.max(points[0][1], points[points.length - 1][1]);
    return (Math.max(0, low - Math.min(...ys)) + Math.max(0, Math.max(...ys) - high)) / spacing;
  };
  for (const line of [...lines].sort((left, right) => Math.abs(left.end[0] - left.start[0]) - Math.abs(right.end[0] - right.start[0]))) {
    const [sx] = line.start;
    const [tx] = line.end;
    const sy = startY.get(line.id) ?? line.start[1];
    const ty = endY.get(line.id) ?? line.end[1];
    const dir = tx >= sx ? 1 : -1;
    const across = Math.abs(tx - sx);
    if (across >= Math.abs(ty - sy) + 2 * spacing) {
      // Level, on a track: its lane at the end, at the start, or the nearest free; out of and into its stations level, at 45° between.
      // A junction's lines: on a track one of its lines took first, so they run as one trunk and branch off near their steps.
      const trunk = trunkOf(line);
      const candidates = [...(trunk ? (trunks.get(trunk) ?? []) : []), ty, sy];
      for (let k = 1; k <= TRACKS; k += 1) candidates.push(ty - k * spacing, ty + k * spacing, sy - k * spacing, sy + k * spacing);
      const turns = (track: number) => Math.abs(sy - track) + Math.abs(track - ty);
      const stubOf = (track: number) => Math.min(spacing * 2, (across - turns(track)) / 2);
      const route = (track: number): Point[] => {
        const stub = stubOf(track);
        return clean([
          [sx, sy],
          [sx + dir * stub, sy],
          [sx + dir * (stub + Math.abs(sy - track)), track],
          [tx - dir * (stub + Math.abs(track - ty)), track],
          [tx - dir * stub, ty],
          [tx, ty],
        ]);
      };
      const span = (track: number): [number, number] => {
        const stub = stubOf(track);
        const a = sx + dir * (stub + Math.abs(sy - track));
        const b = tx - dir * (stub + Math.abs(track - ty));
        return [Math.min(a, b), Math.max(a, b)];
      };
      // A trunk of its junction's first, then level with the junction, then the track with the fewest turns.
      const shared = new Set(trunk ? (trunks.get(trunk) ?? []) : []);
      // Level with the junction, the trunk runs between its steps' rows.
      const level = trunk ? (points.has(line.from) ? sy : ty) : null;
      const rank = (track: number) => (shared.has(track) ? 0 : track === level ? 1 : 2);
      const options = candidates.filter((track) => turns(track) <= across).sort((left, right) => rank(left) - rank(right) || turns(left) - turns(right));
      const track = choose(options, route, (option) => free(true, option, ...span(option), trunk), line, (option) => outOfWay(route(option)) * 5 + rank(option));
      take(true, track, ...span(track), trunk);
      if (trunk && !shared.has(track)) trunks.set(trunk, [...(trunks.get(trunk) ?? []), track]);
      routes.set(line.id, route(track));
    } else {
      // Upright: out level, down (or up) a track of its own between its stations, level in.
      const low = Math.min(sy, ty);
      const high = Math.max(sy, ty);
      const nested = turn.get(line.id) ?? 0;
      const stub = Math.min(spacing * 2, across / 3);
      const candidates: number[] = [];
      for (let k = 0; k <= TRACKS * 2; k += 1) {
        const track = sx + dir * (stub + (nested + k) * spacing);
        if (dir * (tx - track) < stub) break;
        candidates.push(track);
      }
      // No room between: straight there, or beside them, to keep clear of the stations between.
      if (candidates.length === 0) {
        candidates.push((sx + tx) / 2);
        for (let k = 1; k <= TRACKS; k += 1) candidates.push(Math.max(sx, tx) + stub + k * spacing, Math.min(sx, tx) - stub - k * spacing);
      }
      const route = (track: number): Point[] => clean([[sx, sy], [track, sy], [track, ty], [tx, ty]]);
      // Beside both stations, not between them: out of its way.
      const beside = (option: number) => (option < Math.min(sx, tx) || option > Math.max(sx, tx) ? Math.min(Math.abs(option - sx), Math.abs(option - tx)) / spacing : 0);
      const track = choose(candidates, route, (option) => free(false, option, low, high, null), line, (option) => beside(option) * 3);
      take(false, track, low, high, null);
      routes.set(line.id, route(track));
    }
  }

  return { routes, lanes };
};

