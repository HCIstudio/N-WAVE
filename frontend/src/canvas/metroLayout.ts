// The metro map as one view (MetroLayer): its lines, lanes and station names
// are laid out once, for the zoom the whole workflow fits at, and zooming in
// or out only makes all of it larger or smaller, as a map does. Nothing moves
// to make use of the room a zoom gives: lines and names stay where they are.

import { type Box, bundleLines, type BundleLine, endOf, type MetroScene, type Point, placeLabels } from "./metroMap";

/** Sizes on the map (px) at the zoom it is laid out for. */
export const LINE = 4;
export const RADIUS = 6;
/** How far apart lines run side by side. */
export const SPACING = LINE + 2;
export const LABEL_HEIGHT = 15;
export const FONT = 12;
/**
 * Zoomed in beyond the zoom it is laid out for, the map grows, but its lines,
 * stations and names grow only this much: they keep to their places, with
 * more room between them.
 */
export const GROW = 1.6;

export interface MetroLayout {
  /** The zoom it is laid out for. */
  reference: number;
  /** Each line's route, on the canvas. */
  routes: Map<string, Point[]>;
  /** How far each station's lanes reach above (negative) and below its middle, on the canvas. */
  lanes: Map<string, [number, number]>;
  /** The stations named, and where their names go (labelSpots). */
  labels: Map<string, { text: string; spot: number }>;
  /** How far each station is from the nearest other, past their lanes, on the canvas (stationRoom). */
  room: Map<string, number>;
}

/** How large lines, stations and names are drawn at a zoom: as the map until GROW times its size. */
export const sizeAt = (layout: Pick<MetroLayout, "reference">, zoom: number): number => Math.min(zoom / layout.reference, GROW);

/**
 * The room a view fitted to the whole workflow leaves around it, as a part of its width and
 * height: on the map, the names of the stations at its edges are beside them, and names and
 * group names run to the right, so more on the right.
 */
export const FIT_LEFT = 0.1;
export const FIT_RIGHT = 0.16;
export const FIT_ENDS = 0.05;
/** As React Flow's fitView takes it. */
export const FIT_PADDING = { left: `${FIT_LEFT * 100}%`, right: `${FIT_RIGHT * 100}%`, y: `${FIT_ENDS * 100}%` } as const;

/** The zoom a map of the scene is laid out for: the one the whole workflow fits a view of this size at (FIT_PADDING). */
export const referenceZoom = (scene: MetroScene, width: number, height: number, most: number): number => {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const station of scene.stations.values()) {
    left = Math.min(left, station.x - station.width / 2);
    right = Math.max(right, station.x + station.width / 2);
    top = Math.min(top, station.y - station.height / 2);
    bottom = Math.max(bottom, station.y + station.height / 2);
  }
  if (!Number.isFinite(left) || width <= 0 || height <= 0) return most;
  const fit = Math.min((width * (1 - FIT_LEFT - FIT_RIGHT)) / Math.max(1, right - left), (height * (1 - 2 * FIT_ENDS)) / Math.max(1, bottom - top));
  return Math.max(0.002, Math.min(most, fit));
};

/**
 * How far each station is from its nearest neighbor, on the canvas: across, or up or down past
 * both their lanes, whichever is more. Where steps sit close on the canvas, their stations are
 * drawn smaller at the zoom the whole map fits (drawMetro), so they don't cover each other.
 */
export const stationRoom = (scene: MetroScene, lanes: Map<string, [number, number]>): Map<string, number> => {
  const stations = [...scene.stations.values()].filter((station) => station.kind !== "fold");
  const room = new Map<string, number>();
  // By column, to look only at the stations near each.
  const CELL = 400;
  const columns = new Map<number, typeof stations>();
  for (const station of stations) {
    const key = Math.floor(station.x / CELL);
    columns.set(key, [...(columns.get(key) ?? []), station]);
  }
  for (const station of stations) {
    const [top, bottom] = lanes.get(station.id) ?? [0, 0];
    let nearest = Number.POSITIVE_INFINITY;
    const key = Math.floor(station.x / CELL);
    for (let column = key - 1; column <= key + 1; column += 1)
      for (const other of columns.get(column) ?? []) {
        if (other === station) continue;
        const [otherTop, otherBottom] = lanes.get(other.id) ?? [0, 0];
        const down = other.y > station.y ? other.y + otherTop - (station.y + bottom) : station.y + top - (other.y + otherBottom);
        nearest = Math.min(nearest, Math.max(Math.abs(other.x - station.x), down));
      }
    room.set(station.id, nearest);
  }
  return room;
};

/** Where the lines run, in small boxes: the stations' names go elsewhere if they can. */
export const lineBoxes = (routes: Iterable<Point[]>, width: number): Box[] => {
  const boxes: Box[] = [];
  const STEP = 12;
  for (const points of routes)
    for (let index = 1; index < points.length; index += 1) {
      const [ax, ay] = points[index - 1];
      const [bx, by] = points[index];
      if (ay === by || ax === bx) {
        boxes.push({ x: Math.min(ax, bx) - width / 2, y: Math.min(ay, by) - width / 2, width: Math.abs(bx - ax) + width, height: Math.abs(by - ay) + width });
        continue;
      }
      const length = Math.hypot(bx - ax, by - ay);
      for (let along = 0; along <= length; along += STEP)
        boxes.push({ x: ax + ((bx - ax) * along) / length - STEP / 2, y: ay + ((by - ay) * along) / length - STEP / 2, width: STEP, height: STEP });
    }
  return boxes;
};

/**
 * The map of a scene, laid out for the zoom `reference`: the lines side by
 * side where they meet (bundleLines), and the names of as many stations as
 * fit, the more connected ones first, off the stations, off the lines where
 * there is room and off what is `taken` (the groups' names, on the canvas).
 * `measure` gives a name's width (px).
 */
export const layoutMetro = (scene: MetroScene, reference: number, measure: (text: string) => number, taken: Box[] = []): MetroLayout => {
  const onMap = ([x, y]: Point): Point => [x * reference, y * reference];
  const points = new Map<string, Point>();
  for (const station of scene.stations.values()) points.set(station.id, onMap([station.x, station.y]));
  const ends: BundleLine[] = scene.lines.map((line) => {
    const from = scene.stations.get(line.from);
    const to = scene.stations.get(line.to);
    if (!from || !to) throw new Error(`No station for ${line.id}`);
    return { id: line.id, from: line.from, to: line.to, start: onMap(endOf(from, [to.x, to.y])), end: onMap(endOf(to, [from.x, from.y])) };
  });
  const junctions = new Set([...scene.stations.values()].filter((station) => station.junction).map((station) => station.id));
  const { routes, lanes } = bundleLines(points, ends, SPACING, RADIUS, junctions);
  const labels = placeLabels(
    [...scene.stations.values()]
      .filter((station) => station.kind !== "code" && station.kind !== "fold")
      .map((station) => {
        const [x, y] = points.get(station.id) as Point;
        return { id: station.id, x, y, label: station.label, lanes: lanes.get(station.id), priority: station.degree + (station.interchange ? 5 : 0) };
      }),
    measure,
    {
      radius: RADIUS + 2,
      lineHeight: LABEL_HEIGHT,
      taken: taken.map((box) => ({ x: box.x * reference, y: box.y * reference, width: box.width * reference, height: box.height * reference })),
      lines: lineBoxes(routes.values(), LINE),
    },
  );
  const toCanvas = (value: number) => value / reference;
  const onCanvas = new Map([...lanes].map(([id, [top, bottom]]) => [id, [toCanvas(top), toCanvas(bottom)] as [number, number]]));
  return {
    reference,
    routes: new Map([...routes].map(([id, route]) => [id, route.map(([x, y]) => [toCanvas(x), toCanvas(y)] as Point)])),
    lanes: onCanvas,
    labels: new Map(labels.map((label) => [label.id, { text: label.text, spot: label.spot }])),
    room: stationRoom(scene, onCanvas),
  };
};
