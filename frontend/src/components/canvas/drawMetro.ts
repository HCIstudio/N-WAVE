// Draws a metro map (canvas/metroLayout.ts) on a canvas, for a view of it:
// the canvas's (MetroLayer) or a whole picture of it (the Export dialog).

import { FONT, LABEL_HEIGHT, LINE, type MetroLayout, RADIUS, sizeAt } from "../../canvas/metroLayout";
import { labelSpots, type MetroScene, NO_GROUP_COLOR, type Point } from "../../canvas/metroMap";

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
}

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
  const routes: Array<{ path: Path2D; color: string; dim: boolean; code: boolean; faint: number; lit: boolean; flowing: boolean }> = [];
  for (const line of scene.lines) {
    const points = (layout.routes.get(line.id) ?? []).map(screen);
    if (points.length < 2) continue;
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    if (Math.max(...xs) < -20 || Math.min(...xs) > width + 20 || Math.max(...ys) < -20 || Math.min(...ys) > height + 20) continue;
    const touched = hovered !== null && (line.from === hovered || line.to === hovered);
    const lit = touched || (path && !line.dim);
    const running = runs[line.from]?.status === "running" || runs[line.to]?.status === "running";
    routes.push({
      path: pathOf(points, 10 * size),
      color: line.color,
      dim: line.dim && !touched,
      code: line.code,
      // Lines out of a station feeding many or into one gathering from many: thin and faint, so the
      // lines data flows along from step to step read first. Between groups, far or made in code: thinner.
      faint: lit ? 0 : line.broadcast ? 2 : line.transfer || line.code || line.distant ? 1 : 0,
      lit: touched,
      flowing: !style.still && !line.code && !(line.dim && !touched) && (lit || running || (!large && !line.transfer && !line.broadcast)),
    });
  }
  paint.lineCap = "round";
  paint.lineJoin = "round";
  // Many long lines run side by side across a large map: each fainter, so together they stay a haze, not a band.
  const longLines = routes.filter((route) => route.faint === 2).length;
  const longAlpha = Math.max(0.1, Math.min(0.3, 0.3 * Math.sqrt(60 / Math.max(1, longLines))));
  for (const route of [...routes].sort((left, right) => right.faint - left.faint || Number(left.lit) - Number(right.lit))) {
    paint.globalAlpha = route.dim ? 0.1 : route.faint === 2 ? longAlpha : route.faint === 1 ? 0.6 : 0.95;
    paint.strokeStyle = route.color;
    paint.lineWidth = route.code || route.faint ? Math.max(1, lineWidth / 2.5) : lineWidth;
    paint.setLineDash(route.code ? [6 * size, 5 * size] : []);
    paint.stroke(route.path);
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
  const write = (id: string, text: string, spot: number) => {
    const point = at.get(id);
    if (!point) return;
    const lanes = (layout.lanes.get(id) ?? [0, 0]).map((value) => value * zoom) as [number, number];
    const box = labelSpots(point[0], point[1], lanes, paint.measureText(text).width + 4 * size, (RADIUS + 2) * size, LABEL_HEIGHT * size)[spot];
    paint.strokeText(text, box.x + 2 * size, box.y + size);
    paint.fillText(text, box.x + 2 * size, box.y + size);
  };
  for (const [id, { text, spot }] of layout.labels) {
    paint.globalAlpha = scene.stations.get(id)?.dim && id !== hovered ? 0.35 : 1;
    write(id, text, spot);
  }
  paint.globalAlpha = 1;
  const named = hovered ? scene.stations.get(hovered) : undefined;
  if (named?.label && !layout.labels.has(named.id)) write(named.id, named.label, 0);
  return { flows: routes.filter((route) => route.flowing).map((route) => route.path), flowWidth: Math.max(1.5, lineWidth / 2.5), hits };
};
