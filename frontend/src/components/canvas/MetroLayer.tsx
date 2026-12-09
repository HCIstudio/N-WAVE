// A large workflow zoomed far out, drawn as a metro map (canvas/metroMap.ts):
// one <canvas> under the view's frames, drawn from React Flow's store while
// zoomed out. The steps' boxes aren't drawn and take no pointer there
// (index.css): a station is clicked to select it, double-clicked to zoom to
// it, and the map is panned anywhere. Data flows along the lines: dashes
// moving from each step to the next (not with reduced motion; in a very
// large map, along a selected or hovered station's lines only). A run's
// state colors the stations, as it does the steps.

import { useReactFlow, useStoreApi } from "@xyflow/react";
import type React from "react";
import { useContext, useEffect, useRef } from "react";
import { type Box, type BundleLine, bundleLines, endOf, metroScene, NO_GROUP_COLOR, type Point, placeLabels, type SceneEdge, type SceneNode, type Station } from "../../canvas/metroMap";
import { shownTitlesOf, titleBox, titledFrames } from "../../canvas/frameTitles";
import { NodeProblemsContext } from "../../execution/NodeProblemsContext";
import { RunTasksContext } from "../../execution/RunTasksContext";
import { FAR_ZOOM } from "./zoomLevel";

const RUN_COLORS: Record<string, string> = {
  running: "#f59e0b",
  succeeded: "#22c55e",
  cached: "#86efac",
  failed: "#ef4444",
};

/** Frames a second at most for the flow: it is slow, and a large pipeline has many lines. */
const FPS = 30;
/** A map with more lines than this flows only along a selected or hovered station's lines. */
const FLOWING_LINES = 400;
/** How near a station a click or the pointer has to be, beyond its size. */
const REACH = 6;
/** While the view pans, the map is only moved; it is drawn again this long (ms) after. */
const SETTLE = 150;
/** How much of the long lines is drawn at each end, unless lit (px). */
const STUB = 36;
/** A stub has a stripe for each color of its long lines, this many at most. */
const STRIPES = 6;

type Scene = ReturnType<typeof metroScene>;

interface Drawn {
  key: string;
  /** Where the view was when drawn: while it pans, the image is only moved. */
  at: [number, number];
  /** Lines, stations and names, drawn once for this view. */
  image: HTMLCanvasElement;
  /** The lines data flows along, drawn on each frame. */
  flows: Path2D[];
  flowWidth: number;
  /** Where the stations are on the screen, to click and point at. */
  hits: Array<{ id: string; x: number; y: number; r: number }>;
}

const MetroLayer: React.FC<{ target: React.RefObject<HTMLDivElement | null> }> = ({ target }) => {
  const store = useStoreApi();
  const { fitView } = useReactFlow();
  const canvas = useRef<HTMLCanvasElement>(null);
  const runs = useContext(RunTasksContext).nodeRuns;
  const problems = useContext(NodeProblemsContext);
  // Read in the drawing loop: no new loop when a run's state changes; a new version redraws.
  const state = useRef({ runs, problems, version: 0 });
  if (state.current.runs !== runs || state.current.problems !== problems) state.current = { runs, problems, version: state.current.version + 1 };

  useEffect(() => {
    const element = canvas.current;
    const wrapper = target.current;
    const context = element?.getContext("2d");
    if (!element || !wrapper || !context) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const text = getComputedStyle(element).color || "#e5e7eb";
    const halo = getComputedStyle(element.parentElement ?? element).backgroundColor || "#111827";
    let scene: Scene | null = null;
    let sceneVersion = 0;
    let nodesSeen: unknown = null;
    let edgesSeen: unknown = null;
    let drawn: Drawn | null = null;
    let hovered: string | null = null;
    let frame = 0;
    let last = 0;
    let cleared = true;
    // Where the last image is moved to while the view pans.
    let shift: [number, number] = [0, 0];
    let panned = 0;

    const sceneOf = (): Scene => {
      const { nodeLookup, edges } = store.getState();
      if (scene && nodesSeen === nodeLookup && edgesSeen === edges) return scene;
      nodesSeen = nodeLookup;
      edgesSeen = edges;
      const nodes: SceneNode[] = [];
      for (const node of nodeLookup.values()) {
        nodes.push({
          id: node.id,
          type: node.type,
          x: node.internals.positionAbsolute.x,
          y: node.internals.positionAbsolute.y,
          width: node.measured?.width ?? node.width ?? 0,
          height: node.measured?.height ?? node.height ?? 0,
          data: node.data as Record<string, unknown>,
          selected: node.selected,
          className: node.className,
          hidden: node.hidden,
        });
      }
      scene = metroScene(nodes, edges as SceneEdge[]);
      sceneVersion += 1;
      return scene;
    };
    const isFar = () => store.getState().transform[2] < FAR_ZOOM && wrapper.dataset.metro !== undefined;

    /** The map for this view, drawn into an image of its own. */
    const draw = (current: Scene, key: string): Drawn => {
      const { transform, width, height } = store.getState();
      const [tx, ty, zoom] = transform;
      const ratio = window.devicePixelRatio || 1;
      const image = drawn?.image ?? document.createElement("canvas");
      image.width = Math.round(width * ratio);
      image.height = Math.round(height * ratio);
      const paint = image.getContext("2d") as CanvasRenderingContext2D;
      paint.setTransform(ratio, 0, 0, ratio, 0, 0);
      paint.clearRect(0, 0, width, height);
      const screen = ([x, y]: Point): Point => [x * zoom + tx, y * zoom + ty];
      const shown = (point: Point, margin: number) => point[0] > -margin && point[0] < width + margin && point[1] > -margin && point[1] < height + margin;
      const { runs: nodeRuns, problems: found } = state.current;

      // The lines.
      const lineWidth = Math.max(2.5, Math.min(6, zoom * 18));
      const path = current.lines.some((line) => line.dim);
      const large = current.lines.length > FLOWING_LINES;
      const radius = Math.max(4, Math.min(9, zoom * 26));
      // Side by side where they meet, each on a track of its own between.
      const spacing = lineWidth + 2;
      const points = new Map<string, Point>();
      for (const station of current.stations.values()) points.set(station.id, screen([station.x, station.y]));
      const litOf = (line: (typeof current.lines)[number]) => (hovered !== null && (line.from === hovered || line.to === hovered)) || (path && !line.dim);
      const ends: BundleLine[] = current.lines.map((line) => {
        const from = current.stations.get(line.from) as Station;
        const to = current.stations.get(line.to) as Station;
        return { id: line.id, from: line.from, to: line.to, start: screen(endOf(from, [to.x, to.y])), end: screen(endOf(to, [from.x, from.y])), long: line.distant && !litOf(line) };
      });
      const { routes: bundled, lanes } = bundleLines(points, ends, spacing, radius);
      const routes: Array<{ path: Path2D; points: Point[]; color: string; dim: boolean; code: boolean; thin: boolean; flowing: boolean }> = [];
      // A long line, unless lit, only where it leaves and where it arrives: the long lines at one end of a station as one stub, a stripe for each color.
      const stubs = new Map<string, { at: Point; dir: number; colors: Set<string>; dim: boolean }>();
      const stubAt = (id: string, at: Point, dir: number, color: string, dim: boolean) => {
        const key = `${id}:${dir}`;
        const stub = stubs.get(key) ?? { at, dir, colors: new Set<string>(), dim: true };
        stub.colors.add(color);
        stub.dim &&= dim;
        stubs.set(key, stub);
      };
      for (const [index, line] of current.lines.entries()) {
        const touched = hovered !== null && (line.from === hovered || line.to === hovered);
        const lit = litOf(line);
        if (line.distant && !lit) {
          const { start, end } = ends[index];
          const dir = end[0] >= start[0] ? 1 : -1;
          stubAt(line.from, start, dir, line.color, line.dim);
          stubAt(line.to, end, -dir, line.color, line.dim);
          continue;
        }
        const points = bundled.get(line.id) as Point[];
        const xs = points.map((point) => point[0]);
        const ys = points.map((point) => point[1]);
        if (Math.max(...xs) < -20 || Math.min(...xs) > width + 20 || Math.max(...ys) < -20 || Math.min(...ys) > height + 20) continue;
        const running = nodeRuns[line.from]?.status === "running" || nodeRuns[line.to]?.status === "running";
        const route = new Path2D();
        route.moveTo(points[0][0], points[0][1]);
        for (let at = 1; at < points.length - 1; at += 1) route.arcTo(points[at][0], points[at][1], points[at + 1][0], points[at + 1][1], 10);
        route.lineTo(points[points.length - 1][0], points[points.length - 1][1]);
        routes.push({
          path: route,
          points,
          color: line.color,
          dim: line.dim && !touched,
          code: line.code,
          thin: line.transfer && !lit,
          flowing: !still && !line.code && !(line.dim && !touched) && (lit || running || (!large && !line.transfer && !line.distant)),
        });
      }
      paint.lineCap = "round";
      paint.lineJoin = "round";
      // Transfers first, under the groups' own lines; faint, so a group's own line reads first.
      for (const route of [...routes].sort((left, right) => Number(right.thin) - Number(left.thin))) {
        paint.globalAlpha = route.dim ? 0.1 : route.thin ? 0.22 : 0.95;
        paint.strokeStyle = route.color;
        paint.lineWidth = route.code || route.thin ? Math.max(1.5, lineWidth / 3) : lineWidth;
        paint.setLineDash(route.code ? [6, 5] : []);
        paint.stroke(route.path);
      }
      paint.setLineDash([]);
      // The stubs: level, fading out, as if the lines went on.
      const stripe = Math.max(1.5, lineWidth / 2.5);
      const stubBoxes: Box[] = [];
      paint.lineCap = "butt";
      for (const { at, dir, colors, dim } of stubs.values()) {
        if (!shown(at, STUB)) continue;
        const list = [...colors].sort().slice(0, STRIPES);
        const first = at[1] - ((list.length - 1) * (stripe + 1)) / 2;
        const tip = at[0] + dir * STUB;
        paint.globalAlpha = dim ? 0.15 : 0.75;
        paint.lineWidth = stripe;
        for (const [index, color] of list.entries()) {
          const y = first + index * (stripe + 1);
          const fade = paint.createLinearGradient(at[0], y, tip, y);
          fade.addColorStop(0, color);
          fade.addColorStop(1, `${color}00`);
          paint.strokeStyle = fade;
          paint.beginPath();
          paint.moveTo(at[0], y);
          paint.lineTo(tip, y);
          paint.stroke();
        }
        if (!dim) stubBoxes.push({ x: Math.min(at[0], tip), y: first - stripe, width: STUB, height: list.length * (stripe + 1) + stripe });
      }
      paint.lineCap = "round";
      paint.globalAlpha = 1;

      // The stations: as tall as the lanes meeting at them.
      const visible: Array<{ station: Station; at: Point }> = [];
      for (const station of current.stations.values()) {
        const at = screen([station.x, station.y]);
        if (station.kind !== "fold" && shown(at, 20)) visible.push({ station, at });
      }
      const hits: Drawn["hits"] = [];
      for (const { station, at } of visible) {
        const run = nodeRuns[station.id]?.status;
        const error = (found[station.id] ?? []).some((problem) => problem.level === "error");
        const marked = station.selected || station.id === hovered;
        const ring = marked ? "#3b82f6" : error ? "#ef4444" : (station.color ?? NO_GROUP_COLOR);
        const [top, bottom] = lanes.get(station.id) ?? [0, 0];
        // An interchange is white; a tall station (lines side by side) only outlined, or it would be a bar.
        const fill = (run && RUN_COLORS[run]) || (station.interchange && bottom - top < radius ? "#ffffff" : halo);
        const size = station.kind === "code" || station.kind === "branch" ? radius * 0.55 : station.interchange || marked ? radius * 1.25 : radius;
        // A branch: a small diamond, faint; what it chooses are its arms' steps.
        paint.globalAlpha = station.dim && !marked ? 0.25 : station.kind === "branch" && !marked ? 0.45 : 1;
        paint.beginPath();
        if (station.kind === "branch") {
          paint.moveTo(at[0], at[1] - size * 1.2);
          paint.lineTo(at[0] + size * 1.2, at[1]);
          paint.lineTo(at[0], at[1] + size * 1.2);
          paint.lineTo(at[0] - size * 1.2, at[1]);
          paint.closePath();
        } else {
          // Lines meeting side by side: a station as tall as their lanes, as a metro map's interchange.
          paint.roundRect(at[0] - size, at[1] + top - size, size * 2, bottom - top + size * 2, station.kind === "input" ? size / 2 : size);
        }
        paint.fillStyle = fill;
        paint.fill();
        paint.lineWidth = marked || error ? 3 : Math.max(2, size / 2.5);
        paint.strokeStyle = station.kind === "branch" && !marked ? "#d946ef" : ring;
        paint.stroke();
        if (run === "running") {
          paint.beginPath();
          paint.arc(at[0], at[1], size + 4, 0, Math.PI * 2);
          paint.strokeStyle = RUN_COLORS.running;
          paint.globalAlpha = 0.5;
          paint.lineWidth = 2;
          paint.stroke();
        }
        hits.push({ id: station.id, x: at[0], y: at[1] + (top + bottom) / 2, r: size + (bottom - top) / 2 });
      }
      paint.globalAlpha = 1;

      // The names of as many stations as fit; not of channel code.
      paint.font = "600 12px Inter, system-ui, sans-serif";
      const labels = placeLabels(
        visible
          .filter(({ station }) => station.kind !== "code")
          .map(({ station, at }) => ({
            id: station.id,
            x: at[0],
            y: at[1],
            label: station.label,
            lanes: lanes.get(station.id),
            priority:
              (station.selected || station.id === hovered ? 1000 : 0) + (nodeRuns[station.id] ? 100 : 0) + (station.dim ? -500 : 0) + station.degree + (station.interchange ? 5 : 0),
          })),
        (label) => paint.measureText(label).width,
        { radius: radius + 2, lineHeight: 15, taken: groupTitles(store.getState().nodeLookup, zoom, screen), lines: [...lineBoxes(routes, width, height, lineWidth), ...stubBoxes] },
      );
      paint.textBaseline = "top";
      paint.lineWidth = 4;
      paint.strokeStyle = halo;
      paint.fillStyle = text;
      for (const label of labels) {
        paint.globalAlpha = current.stations.get(label.id)?.dim && label.id !== hovered ? 0.35 : 1;
        paint.strokeText(label.text, label.x + 2, label.y + 1);
        paint.fillText(label.text, label.x + 2, label.y + 1);
      }
      paint.globalAlpha = 1;
      return { key, at: [tx, ty], image, flows: routes.filter((route) => route.flowing).map((route) => route.path), flowWidth: Math.max(1.5, lineWidth / 2.5), hits };
    };

    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      if (!isFar()) {
        if (!cleared) {
          context.clearRect(0, 0, element.width, element.height);
          cleared = true;
          drawn = null;
          shift = [0, 0];
        }
        return;
      }
      if (document.hidden) return;
      const { transform, width, height } = store.getState();
      const current = sceneOf();
      const [tx, ty, zoom] = transform;
      const key = `${zoom},${width},${height},${sceneVersion},${state.current.version},${hovered}`;
      const moved = drawn !== null && (drawn.at[0] + shift[0] !== tx || drawn.at[1] + shift[1] !== ty);
      if (moved) panned = time;
      // Only panned: the image is moved now and drawn again once the view stays.
      const panning = drawn?.key === key && time - panned < SETTLE;
      const changed = drawn?.key !== key || (!panning && (shift[0] !== 0 || shift[1] !== 0));
      if (!changed && !moved && (drawn?.flows.length === 0 || time - last < 1000 / FPS)) return;
      last = time;
      if (changed) drawn = draw(current, key);
      shift = [tx - (drawn as Drawn).at[0], ty - (drawn as Drawn).at[1]];
      const ratio = window.devicePixelRatio || 1;
      if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
        element.width = Math.round(width * ratio);
        element.height = Math.round(height * ratio);
      }
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, element.width, element.height);
      context.drawImage((drawn as Drawn).image, shift[0] * ratio, shift[1] * ratio);
      cleared = false;
      // Data flowing: dashes moving along the lines, from each step to the next.
      const { flows, flowWidth } = drawn as Drawn;
      if (flows.length === 0) return;
      context.setTransform(ratio, 0, 0, ratio, shift[0] * ratio, shift[1] * ratio);
      context.setLineDash([2, 16]);
      context.lineDashOffset = -(time / 40) % 18;
      context.lineCap = "round";
      context.lineWidth = flowWidth;
      context.strokeStyle = "#ffffff";
      context.globalAlpha = 0.75;
      for (const flow of flows) context.stroke(flow);
      context.globalAlpha = 1;
      context.setLineDash([]);
    };

    // Clicked, pointed at and double-clicked: the station nearest, if near enough.
    const stationAt = (event: MouseEvent): string | null => {
      if (!isFar() || !drawn) return null;
      const box = element.getBoundingClientRect();
      const x = event.clientX - box.left - shift[0];
      const y = event.clientY - box.top - shift[1];
      let best: { id: string; distance: number } | null = null;
      for (const hit of drawn.hits) {
        const distance = Math.hypot(hit.x - x, hit.y - y);
        if (distance <= hit.r + REACH && (!best || distance < best.distance)) best = { id: hit.id, distance };
      }
      return best?.id ?? null;
    };
    let down: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => {
      down = { x: event.clientX, y: event.clientY };
    };
    const onClick = (event: MouseEvent) => {
      const moved = down ? Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4 : false;
      const id = moved ? null : stationAt(event);
      if (!id) return;
      event.stopPropagation();
      store.getState().addSelectedNodes([id]);
    };
    const onDoubleClick = (event: MouseEvent) => {
      const id = stationAt(event);
      if (!id) return;
      event.stopPropagation();
      event.preventDefault();
      void fitView({ nodes: [{ id }], duration: 500, maxZoom: 1 });
    };
    const onMove = (event: PointerEvent) => {
      const id = event.buttons === 0 ? stationAt(event) : null;
      if (id === hovered) return;
      hovered = id;
      wrapper.style.cursor = id ? "pointer" : "";
    };
    // Before the canvas's own handlers (its double-click zooms in, its click clears the selection).
    wrapper.addEventListener("pointerdown", onDown, true);
    wrapper.addEventListener("click", onClick, true);
    wrapper.addEventListener("dblclick", onDoubleClick, true);
    wrapper.addEventListener("pointermove", onMove);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      wrapper.removeEventListener("pointerdown", onDown, true);
      wrapper.removeEventListener("click", onClick, true);
      wrapper.removeEventListener("dblclick", onDoubleClick, true);
      wrapper.removeEventListener("pointermove", onMove);
      wrapper.style.cursor = "";
    };
  }, [store, target, fitView]);

  return <canvas ref={canvas} aria-hidden className="metro-layer pointer-events-none absolute inset-0 z-[1] h-full w-full text-text" />;
};

/** Where the lines run on the screen, in small boxes: the stations' names go elsewhere if they can. */
const lineBoxes = (routes: Array<{ points: Point[]; dim: boolean }>, width: number, height: number, lineWidth: number): Box[] => {
  const boxes: Box[] = [];
  const STEP = 12;
  // Faint lines may be written over.
  for (const { points } of routes.filter((route) => !route.dim))
    for (let index = 1; index < points.length; index += 1) {
      const [ax, ay] = points[index - 1];
      const [bx, by] = points[index];
      if (ay === by || ax === bx) {
        // Level or upright: one box, cut to the screen.
        const x = Math.max(-STEP, Math.min(ax, bx));
        const y = Math.max(-STEP, Math.min(ay, by));
        const right = Math.min(width + STEP, Math.max(ax, bx));
        const bottom = Math.min(height + STEP, Math.max(ay, by));
        if (right >= x && bottom >= y) boxes.push({ x: x - lineWidth / 2, y: y - lineWidth / 2, width: right - x + lineWidth, height: bottom - y + lineWidth });
        continue;
      }
      const length = Math.hypot(bx - ax, by - ay);
      for (let along = 0; along <= length; along += STEP) {
        const x = ax + ((bx - ax) * along) / length;
        const y = ay + ((by - ay) * along) / length;
        if (x > -STEP && x < width + STEP && y > -STEP && y < height + STEP) boxes.push({ x: x - STEP / 2, y: y - STEP / 2, width: STEP, height: STEP });
      }
    }
  return boxes;
};

/** Where the group names shown are, on the screen: the stations' names go elsewhere. */
const groupTitles = (nodes: Parameters<typeof shownTitlesOf>[0], zoom: number, screen: (point: Point) => Point) => {
  const rounded = 1.3 / (Math.round((1.3 / zoom) * 10) / 10);
  const shown = shownTitlesOf(nodes, rounded);
  return titledFrames(nodes.values())
    .filter((frame) => shown.has(frame.id))
    .map((frame) => {
      const box = titleBox(frame, rounded, shown.get(frame.id));
      const [x, y] = screen([box.x, box.y]);
      return { x, y, width: box.width * zoom, height: box.height * zoom };
    });
};

export default MetroLayer;
