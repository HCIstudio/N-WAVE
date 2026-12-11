// Draws a metro map (canvas/metroLayout.ts) on a canvas, for a view of it:
// the canvas's (MetroLayer) or a whole picture of it (the Export dialog).

import { FONT, LABEL_HEIGHT, LINE, type MetroLayout, RADIUS, sizeAt } from "../../canvas/metroLayout";
import { type Box, labelSpots, type MetroScene, NO_GROUP_COLOR, type Point } from "../../canvas/metroMap";

export const RUN_COLORS: Record<string, string> = {
  running: "#f59e0b",
  succeeded: "#22c55e",
  cached: "#86efac",
  failed: "#ef4444",
};

/** A map with more lines than this flows only along a selected or hovered station's lines. */
const FLOWING_LINES = 400;

export interface MetroView {
  /** Where the canvas's origin is, and its zoom, as React Flow's transform. */
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;
}

export interface MetroStyle {
  hovered: string | null;
  /** The line pointed at: drawn over all, the others faded. */
  hoveredLine?: string | null;
  /** Lines of shared inputs (MetroLine.broadcast) in full, not as stubs at their ends. */
  fullBroadcasts?: boolean;
  runs: Record<string, { status?: string } | undefined>;
  problems: Record<string, Array<{ level: string }> | undefined>;
  /** The names' color, and the background's (behind names, inside stations). */
  text: string;
  halo: string;
  /** No moving dashes (reduced motion, or a picture). */
  still: boolean;
}

export interface MetroDrawn {
  /** The lines data flows along, drawn again on each frame. */
  flows: Path2D[];
  flowWidth: number;
  /** Where the stations are in the view, to click and point at. */
  hits: Array<{ id: string; x: number; y: number; r: number }>;
  /** The lines as drawn, to point at: the topmost last. */
  lineHits: Array<{ id: string; path: Path2D }>;
}

/** How long a shared input's line is drawn at each end (px, at the map's size): a stub that says where it goes. */
const STUB = 26;
/** Zoomed in this many times the map's own zoom, the names it left out come back where they fit. */
const LABELS_BACK = 1.4;
const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The part of a route from `start` (px along it) to `length - end`; empty if nothing is left. */
export const cutRoute = (points: Point[], start: number, end: number): Point[] => {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point[0] - points[index][0], point[1] - points[index][1]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const from = Math.max(0, start);
  const to = total - Math.max(0, end);
  if (to - from <= 0.5) return [];
  const at = (distance: number): Point => {
    let walked = 0;
    for (const [index, length] of lengths.entries()) {
      if (walked + length >= distance) {
        const t = length ? (distance - walked) / length : 0;
        const [ax, ay] = points[index];
        const [bx, by] = points[index + 1];
        return [ax + (bx - ax) * t, ay + (by - ay) * t];
      }
      walked += length;
    }
    return points[points.length - 1];
  };
  const cut: Point[] = [at(from)];
  let walked = 0;
  for (const [index, length] of lengths.entries()) {
    walked += length;
    if (walked > from && walked < to) cut.push(points[index + 1]);
  }
  cut.push(at(to));
  return cut;
};

/** A color a little lighter or darker, by `key`: lines of one color side by side can be told apart. */
export const shadeOf = (color: string, key: string): string => {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return color;
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  // One of five shades, from darker to lighter.
  const shift = (((hash >>> 0) % 5) - 2) * 0.09;
  const value = Number.parseInt(match[1], 16);
  const channel = (offset: number) => {
    const part = (value >> offset) & 255;
    return Math.round(shift >= 0 ? part + (255 - part) * shift : part * (1 + shift));
  };
  return `#${[16, 8, 0].map((offset) => channel(offset).toString(16).padStart(2, "0")).join("")}`;
};

/** A route through its points, its corners rounded, never more than half its runs allow. */
const pathOf = (points: Point[], round: number): Path2D => {
  const path = new Path2D();
  path.moveTo(points[0][0], points[0][1]);
  for (let index = 1; index < points.length - 1; index += 1) {
    const [px, py] = points[index - 1];
    const [x, y] = points[index];
    const [nx, ny] = points[index + 1];
    const radius = Math.min(round, Math.hypot(x - px, y - py) / 2, Math.hypot(nx - x, ny - y) / 2);
    path.arcTo(x, y, nx, ny, radius);
  }
  path.lineTo(points[points.length - 1][0], points[points.length - 1][1]);
  return path;
};

/** Draws the map as `view` shows it. */
export const drawMetro = (paint: CanvasRenderingContext2D, scene: MetroScene, layout: MetroLayout, view: MetroView, style: MetroStyle): MetroDrawn => {
  const { x: tx, y: ty, zoom, width, height } = view;
  const size = sizeAt(layout, zoom);
  const screen = ([x, y]: Point): Point => [x * zoom + tx, y * zoom + ty];
  const shown = ([x, y]: Point, margin: number) => x > -margin && x < width + margin && y > -margin && y < height + margin;
  const { hovered, runs, problems } = style;
  const path = scene.lines.some((line) => line.dim);
  const large = scene.lines.length > FLOWING_LINES;
  const lineWidth = LINE * size;
  const radius = RADIUS * size;

  // The lines: broadcasts and transfers first, under the groups' own; those of a hovered station or selected path last, over all.
  const pointed = style.hoveredLine ?? null;
  const routes: Array<{ id: string; points: Point[]; path: Path2D; color: string; dim: boolean; code: boolean; faint: number; lit: boolean; stub: boolean; flowing: boolean }> = [];
  for (const line of scene.lines) {
    const points = (layout.routes.get(line.id) ?? []).map(screen);
    if (points.length < 2) continue;
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    if (Math.max(...xs) < -20 || Math.min(...xs) > width + 20 || Math.max(...ys) < -20 || Math.min(...ys) > height + 20) continue;
    const touched = (hovered !== null && (line.from === hovered || line.to === hovered)) || line.id === pointed;
    const lit = touched || (path && !line.dim);
    const running = runs[line.from]?.status === "running" || runs[line.to]?.status === "running";
    // A shared input's line (a genome prepared, read by most steps): a stub at each end, but where it is looked at.
    const stub = line.broadcast && !lit && !style.fullBroadcasts;
    routes.push({
      id: line.id,
      points,
      path: pathOf(points, 10 * size),
      // Lines of one group side by side: each a shade of its color.
      color: line.code ? line.color : shadeOf(line.color, line.id),
      dim: (line.dim && !touched) || (pointed !== null && !touched),
      code: line.code,
      // Lines out of a station feeding many or into one gathering from many: thin and faint, so the
      // lines data flows along from step to step read first. Between groups, far or made in code: thinner.
      faint: lit ? 0 : line.broadcast ? 2 : line.transfer || line.code || line.distant ? 1 : 0,
      lit: touched,
      stub,
      flowing: !style.still && !line.code && !(line.dim && !touched) && (pointed === null || touched) && (lit || running || (!large && !line.transfer && !line.broadcast)),
    });
  }
  paint.lineCap = "round";
  paint.lineJoin = "round";
  const stubLength = STUB * size;
  const lineHits: MetroDrawn["lineHits"] = [];
  for (const route of [...routes].sort((left, right) => right.faint - left.faint || Number(left.lit) - Number(right.lit))) {
    paint.globalAlpha = route.dim ? 0.12 : route.lit ? 1 : route.faint === 2 ? 0.55 : route.faint === 1 ? 0.6 : 0.95;
    paint.strokeStyle = route.color;
    paint.lineWidth = route.lit ? lineWidth * 1.4 : route.code || route.faint ? Math.max(1, lineWidth / 2.5) : lineWidth;
    paint.setLineDash(route.code ? [6 * size, 5 * size] : []);
    if (route.stub) {
      // Off its station, fading out: where it comes from and goes, not across the map.
      const total = route.points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point[0] - route.points[index][0], point[1] - route.points[index][1]), 0);
      const stub = new Path2D();
      for (const part of [cutRoute(route.points, 0, Math.max(0, total - stubLength)), cutRoute(route.points, Math.max(0, total - stubLength), 0)])
        if (part.length > 1) stub.addPath(pathOf(part, 10 * size));
      paint.stroke(stub);
      lineHits.push({ id: route.id, path: stub });
      continue;
    }
    paint.stroke(route.path);
    lineHits.push({ id: route.id, path: route.path });
  }
  paint.setLineDash([]);
  paint.globalAlpha = 1;

  // The stations: as tall as the lanes meeting at them.
  const hits: MetroDrawn["hits"] = [];
  const at = new Map<string, Point>();
  for (const station of scene.stations.values()) {
    const point = screen([station.x, station.y]);
    if (station.kind === "fold" || !shown(point, 20 + radius)) continue;
    at.set(station.id, point);
    const run = runs[station.id]?.status;
    const error = (problems[station.id] ?? []).some((problem) => problem.level === "error");
    const marked = station.selected || station.id === hovered;
    const ring = marked ? "#3b82f6" : error ? "#ef4444" : (station.color ?? NO_GROUP_COLOR);
    const [top, bottom] = (layout.lanes.get(station.id) ?? [0, 0]).map((value) => value * zoom);
    // An interchange is white; a tall station (lines side by side) only outlined, or it would be a bar.
    const fill = (run && RUN_COLORS[run]) || (station.interchange && bottom - top < radius ? "#ffffff" : style.halo);
    const full = station.kind === "code" || station.kind === "branch" ? radius * 0.55 : station.interchange || marked ? radius * 1.25 : radius;
    // Close to another: smaller, to keep clear of it, until zooming in makes room (not under a third of its size).
    const r = Math.min(full, Math.max(full / 3, ((layout.room.get(station.id) ?? Number.POSITIVE_INFINITY) * zoom) / 2 - 1));
    // A branch: a small diamond, faint; what it chooses are its arms' steps.
    paint.globalAlpha = station.dim && !marked ? 0.25 : station.kind === "branch" && !marked ? 0.45 : 1;
    paint.beginPath();
    const [x, y] = point;
    if (station.kind === "branch") {
      paint.moveTo(x, y - r * 1.2);
      paint.lineTo(x + r * 1.2, y);
      paint.lineTo(x, y + r * 1.2);
      paint.lineTo(x - r * 1.2, y);
      paint.closePath();
    } else paint.roundRect(x - r, y + top - r, r * 2, bottom - top + r * 2, station.kind === "input" ? r / 2 : r);
    paint.fillStyle = fill;
    paint.fill();
    paint.lineWidth = (marked || error ? 3 : Math.max(2, r / 2.5)) * Math.min(1, size);
    paint.strokeStyle = station.kind === "branch" && !marked ? "#d946ef" : ring;
    paint.stroke();
    if (run === "running") {
      paint.beginPath();
      paint.arc(x, y, r + 4 * size, 0, Math.PI * 2);
      paint.strokeStyle = RUN_COLORS.running;
      paint.globalAlpha = 0.5;
      paint.lineWidth = 2 * size;
      paint.stroke();
    }
    hits.push({ id: station.id, x, y: y + (top + bottom) / 2, r: r + (bottom - top) / 2 });
  }
  paint.globalAlpha = 1;

  // The names, where the map put them; a hovered station's too, over all.
  paint.font = `600 ${FONT * size}px Inter, system-ui, sans-serif`;
  paint.textBaseline = "top";
  paint.lineWidth = 4 * size;
  paint.strokeStyle = style.halo;
  paint.fillStyle = style.text;
  const written: Box[] = [];
  const spotsOf = (id: string, text: string) => {
    const point = at.get(id);
    if (!point) return [];
    const lanes = (layout.lanes.get(id) ?? [0, 0]).map((value) => value * zoom) as [number, number];
    return labelSpots(point[0], point[1], lanes, paint.measureText(text).width + 4 * size, (RADIUS + 2) * size, LABEL_HEIGHT * size);
  };
  const writeAt = (text: string, box: Box) => {
    paint.strokeText(text, box.x + 2 * size, box.y + size);
    paint.fillText(text, box.x + 2 * size, box.y + size);
    written.push(box);
  };
  const write = (id: string, text: string, spot: number) => {
    const box = spotsOf(id, text)[spot];
    if (box) writeAt(text, box);
  };
  for (const [id, { text, spot }] of layout.labels) {
    paint.globalAlpha = scene.stations.get(id)?.dim && id !== hovered ? 0.35 : 1;
    write(id, text, spot);
  }
  // Zoomed in past the map's own zoom there is room for names it left out: each where it covers no other name or station.
  if (zoom > layout.reference * LABELS_BACK) {
    const clear = (box: Box) =>
      written.every((other) => !overlaps(box, other)) &&
      hits.every((hit) => !overlaps(box, { x: hit.x - hit.r, y: hit.y - hit.r, width: hit.r * 2, height: hit.r * 2 }));
    for (const station of scene.stations.values()) {
      if (!station.label || layout.labels.has(station.id) || !at.has(station.id) || !shown(at.get(station.id) as Point, 0)) continue;
      paint.globalAlpha = station.dim && station.id !== hovered ? 0.35 : 1;
      const box = spotsOf(station.id, station.label).find(clear);
      if (box) writeAt(station.label, box);
    }
  }
  paint.globalAlpha = 1;
  const line = pointed ? scene.lines.find((candidate) => candidate.id === pointed) : undefined;
  for (const id of [hovered, line?.from, line?.to]) {
    const named = id ? scene.stations.get(id) : undefined;
    if (named?.label && !layout.labels.has(named.id)) write(named.id, named.label, 0);
  }
  // Data flows along the lines, not into the stations: each flow stops short of them.
  const clearOf = radius * 1.6 + 2;
  const flows = routes
    .filter((route) => route.flowing && !route.stub)
    .flatMap((route) => {
      const part = cutRoute(route.points, clearOf, clearOf);
      return part.length > 1 ? [pathOf(part, 10 * size)] : [];
    });
  return { flows, flowWidth: Math.max(1.5, lineWidth / 2.5), hits, lineHits };
};
