// A large workflow zoomed far out, drawn as a metro map (canvas/metroMap.ts):
// one <canvas> under the view's frames, drawn from React Flow's store while
// zoomed out. The map is laid out once (canvas/metroLayout.ts) and zooming
// only makes it larger or smaller: nothing jumps. The steps' boxes aren't
// drawn and take no pointer there (index.css): a station is clicked to select
// it, double-clicked to zoom to it, and the map is panned anywhere. Data flows
// along the lines: dashes moving from each step to the next (not with reduced
// motion; in a very large map, along a selected or hovered station's lines
// only). A run's state colors the stations, as it does the steps. Into and
// out of the map, it fades, as the steps do (index.css).

import { type Edge, useReactFlow, useStore, useStoreApi } from "@xyflow/react";
import type React from "react";
import { useContext, useEffect, useRef } from "react";
import { shownTitlesOf, titleBox, titledFrames } from "../../canvas/frameTitles";
import { FONT, layoutMetro, type MetroLayout, referenceZoom } from "../../canvas/metroLayout";
import { metroScene, type SceneEdge, type SceneNode } from "../../canvas/metroMap";
import { getMetroMode, setMetroExporter, setMetroMode, setMetroReference, setMetroStats, showsMap, useMetroMode } from "../../canvas/metroView";
import { lineTip } from "./metroLineTip";
import MetroLegend from "./MetroLegend";
import { groupColor } from "../../groups/groupColors";
import { NodeProblemsContext } from "../../execution/NodeProblemsContext";
import { RunTasksContext } from "../../execution/RunTasksContext";
import { drawMetro, type MetroDrawn } from "./drawMetro";
import { metroPicture, type PictureFrame } from "./metroPicture";
import { FAR_ZOOM } from "./zoomLevel";

/** Frames a second at most for the flow: it is slow, and a large pipeline has many lines. */
const FPS = 30;
/** How near a station a click or the pointer has to be, beyond its size. */
const REACH = 6;
/** While the view pans, the map is only moved; it is drawn again this long (ms) after. */
const SETTLE = 150;
/** How long the map fades in and out (ms), as the steps do (index.css). */
export const FADE = 250;

type Scene = ReturnType<typeof metroScene>;

interface Drawn extends MetroDrawn {
  key: string;
  /** Where the view was when drawn: while it pans, the image is only moved. */
  at: [number, number];
  /** Lines, stations and names, drawn once for this view. */
  image: HTMLCanvasElement;
}

/**
 * The stations and lines of what the canvas shows: its nodes from React Flow's
 * store, its connections as given (Canvas hands React Flow none while the map
 * is shown: hundreds of hidden edges would be worked out at each step of a pan).
 */
export const sceneOfStore = (state: ReturnType<ReturnType<typeof useStoreApi>["getState"]>, edges: readonly Edge[] = state.edges): Scene => {
  const nodes: SceneNode[] = [];
  for (const node of state.nodeLookup.values()) {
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
  return metroScene(nodes, edges as SceneEdge[]);
};

/** What the map's layout depends on: where the stations are, and which lines run. Not what is selected. */
const shapeOf = (scene: Scene): string => {
  let hash = 0;
  const add = (value: number) => {
    hash = (Math.imul(hash, 31) + Math.round(value)) | 0;
  };
  const index = new Map<string, number>();
  for (const station of scene.stations.values()) {
    index.set(station.id, index.size);
    add(station.x);
    add(station.y);
    add(station.width);
    add(station.height);
    add(station.label.length);
  }
  for (const line of scene.lines) {
    add(index.get(line.from) ?? -1);
    add(index.get(line.to) ?? -1);
  }
  return `${scene.stations.size},${scene.lines.length},${hash}`;
};

/** Where the groups' names are on the map, at the zoom it is laid out for: the stations' names go elsewhere. */
export const groupTitlesAt = (nodes: Parameters<typeof shownTitlesOf>[0], reference: number) => {
  const shown = shownTitlesOf(nodes, reference);
  return titledFrames(nodes.values())
    .filter((frame) => shown.has(frame.id))
    .map((frame) => titleBox(frame, reference, shown.get(frame.id)));
};

/** The map of what the store holds, laid out for `reference` (or the zoom it all fits at). */
export const layoutOfStore = (state: ReturnType<ReturnType<typeof useStoreApi>["getState"]>, scene: Scene, reference?: number): MetroLayout => {
  const zoom = reference ?? referenceZoom(scene, state.width, state.height, FAR_ZOOM * 0.85);
  const measure = document.createElement("canvas").getContext("2d") as CanvasRenderingContext2D;
  measure.font = `600 ${FONT}px Inter, system-ui, sans-serif`;
  return layoutMetro(scene, zoom, (text) => measure.measureText(text).width, groupTitlesAt(state.nodeLookup, zoom));
};

const MetroLayer: React.FC<{ target: React.RefObject<HTMLDivElement | null>; edges: readonly Edge[] }> = ({ target, edges }) => {
  const store = useStoreApi();
  // The canvas's connections, read in the drawing loop: a new list draws the map again.
  const edgesNow = useRef(edges);
  edgesNow.current = edges;
  const { fitView } = useReactFlow();
  const canvas = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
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
    let layout: { shape: string; map: MetroLayout } | null = null;
    let layoutMs = 0;
    let drawn: Drawn | null = null;
    let hovered: string | null = null;
    // The line pointed at, off any station: lit, and what it carries said beside the pointer.
    let hoveredLine: string | null = null;
    let frame = 0;
    let last = 0;
    // When the view went out of the map: it fades, then is cleared.
    let left: number | null = null;
    // Where the last image is moved to while the view pans.
    let shift: [number, number] = [0, 0];
    let panned = 0;

    const sceneOf = (): Scene => {
      const state = store.getState();
      if (scene && nodesSeen === state.nodeLookup && edgesSeen === edgesNow.current) return scene;
      nodesSeen = state.nodeLookup;
      edgesSeen = edgesNow.current;
      scene = sceneOfStore(state, edgesNow.current);
      sceneVersion += 1;
      return scene;
    };
    /** The map: laid out again only when the stations move or the lines change. */
    const mapOf = (current: Scene): MetroLayout => {
      const shape = shapeOf(current);
      if (layout?.shape !== shape) {
        const start = performance.now();
        layout = { shape, map: layoutOfStore(store.getState(), current) };
        layoutMs = performance.now() - start;
        setMetroReference(layout.map.reference);
      }
      return layout.map;
    };
    const isFar = () => showsMap(store.getState().transform[2], getMetroMode(), FAR_ZOOM) && wrapper.dataset.metro !== undefined;

    /** The map for this view, drawn into an image of its own. */
    const draw = (current: Scene, key: string): Drawn => {
      const { transform, width, height } = store.getState();
      const [x, y, zoom] = transform;
      const ratio = window.devicePixelRatio || 1;
      const image = drawn?.image ?? document.createElement("canvas");
      image.width = Math.round(width * ratio);
      image.height = Math.round(height * ratio);
      const paint = image.getContext("2d") as CanvasRenderingContext2D;
      paint.setTransform(ratio, 0, 0, ratio, 0, 0);
      paint.clearRect(0, 0, width, height);
      const { runs, problems } = state.current;
      const map = mapOf(current);
      const start = performance.now();
      const result = drawMetro(paint, current, map, { x, y, zoom, width, height }, { hovered, hoveredLine, runs, problems, text, halo, still });
      setMetroStats({ stations: current.stations.size, lines: current.lines.length, layoutMs, drawMs: performance.now() - start });
      return { ...result, key, at: [x, y], image };
    };

    const tick = (time: number) => {
      frame = requestAnimationFrame(tick);
      if (!isFar()) {
        // Out of the map: it fades out over the steps (index.css), then is cleared.
        if (drawn && left === null) {
          left = time;
          element.style.opacity = "0";
        }
        if (drawn && left !== null && time - left > FADE) {
          context.clearRect(0, 0, element.width, element.height);
          drawn = null;
          shift = [0, 0];
        }
        if (hoveredLine) showLine(null);
        return;
      }
      if (left !== null || element.style.opacity !== "1") {
        left = null;
        element.style.opacity = "1";
      }
      if (document.hidden) return;
      const { transform, width, height } = store.getState();
      const current = sceneOf();
      const [tx, ty, zoom] = transform;
      const key = `${zoom},${width},${height},${sceneVersion},${state.current.version},${hovered},${hoveredLine}`;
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
      // A junction (metroMap.ts) is no step: pointed at, its lines light up; nothing to select.
      if (!id || sceneOf().stations.get(id)?.junction) return;
      event.stopPropagation();
      store.getState().addSelectedNodes([id]);
    };
    const onDoubleClick = (event: MouseEvent) => {
      const id = stationAt(event);
      if (!id || sceneOf().stations.get(id)?.junction) return;
      event.stopPropagation();
      event.preventDefault();
      // To the step itself: on Map, back to Auto, so it is drawn as a step there.
      if (getMetroMode() === "map") setMetroMode("auto");
      void fitView({ nodes: [{ id }], duration: 500, maxZoom: 1 });
    };
    /** The line nearest the pointer, within a few pixels: the topmost drawn. */
    const lineAt = (event: MouseEvent): string | null => {
      if (!isFar() || !drawn) return null;
      const box = element.getBoundingClientRect();
      const x = event.clientX - box.left - shift[0];
      const y = event.clientY - box.top - shift[1];
      const probe = (drawn.image.getContext("2d") as CanvasRenderingContext2D);
      probe.save();
      probe.setTransform(1, 0, 0, 1, 0, 0);
      probe.lineWidth = 9;
      let found: string | null = null;
      for (let index = drawn.lineHits.length - 1; index >= 0 && !found; index -= 1) if (probe.isPointInStroke(drawn.lineHits[index].path, x, y)) found = drawn.lineHits[index].id;
      probe.restore();
      return found;
    };
    const showLine = (id: string | null, event?: MouseEvent) => {
      hoveredLine = id;
      const label = tip.current;
      if (!label) return;
      const line = id ? sceneOf().lines.find((candidate) => candidate.id === id) : undefined;
      if (!line || !event) {
        label.style.display = "none";
        return;
      }
      const stations = sceneOf().stations;
      const box = wrapper.getBoundingClientRect();
      label.replaceChildren(...lineTip(line, stations));
      label.style.display = "block";
      label.style.left = `${Math.min(event.clientX - box.left + 14, box.width - 300)}px`;
      label.style.top = `${event.clientY - box.top + 14}px`;
    };
    const onMove = (event: PointerEvent) => {
      const id = event.buttons === 0 ? stationAt(event) : null;
      const line = event.buttons === 0 && !id ? lineAt(event) : null;
      if (line !== hoveredLine || line) showLine(line, event);
      wrapper.style.cursor = id ? "pointer" : "";
      if (id === hovered) return;
      hovered = id;
    };
    const onLeave = () => {
      hovered = null;
      showLine(null);
    };
    // Export (Diagram): the map as a picture, from this layout.
    setMetroExporter(() => {
      const current = sceneOf();
      const map = mapOf(current);
      const { nodeLookup } = store.getState();
      const titled = shownTitlesOf(nodeLookup, map.reference);
      const frames: PictureFrame[] = titledFrames(nodeLookup.values()).map((frame) => {
        const color = (nodeLookup.get(frame.id)?.data as { color?: unknown } | undefined)?.color;
        return { ...frame, color: typeof color === "number" ? groupColor(color) : "#94a3b8", titled: titled.has(frame.id) };
      });
      return metroPicture(current, map, frames, { text, halo });
    });
    // Before the canvas's own handlers (its double-click zooms in, its click clears the selection).
    wrapper.addEventListener("pointerdown", onDown, true);
    wrapper.addEventListener("click", onClick, true);
    wrapper.addEventListener("dblclick", onDoubleClick, true);
    wrapper.addEventListener("pointermove", onMove);
    wrapper.addEventListener("pointerleave", onLeave);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      wrapper.removeEventListener("pointerdown", onDown, true);
      wrapper.removeEventListener("click", onClick, true);
      wrapper.removeEventListener("dblclick", onDoubleClick, true);
      wrapper.removeEventListener("pointermove", onMove);
      wrapper.removeEventListener("pointerleave", onLeave);
      wrapper.style.cursor = "";
      setMetroReference(0);
      setMetroExporter(null);
      setMetroStats(null);
    };
  }, [store, target, fitView]);
  // A new choice of lines (the legend) draws the map again.

  const mode = useMetroMode();
  const far = useStore((store) => showsMap(store.transform[2], mode, FAR_ZOOM));
  return (
    <>
      <canvas
        ref={canvas}
        aria-hidden
        className="metro-layer pointer-events-none absolute inset-0 z-[1] h-full w-full text-text"
        style={{ opacity: 0, transition: `opacity ${FADE}ms ease` }}
      />
      {/* What this view is: a simplified map, not the steps themselves. */}
      <div
        className="metro-banner pointer-events-none absolute left-1/2 top-14 z-10 -translate-x-1/2 rounded-full border border-panel-border bg-background/90 px-3 py-1 text-xs text-text-light shadow-sm"
        style={{ opacity: far ? 1 : 0, visibility: far ? "visible" : "hidden", transition: `opacity ${FADE}ms ease, visibility 0s ${far ? 0 : FADE}ms` }}
        aria-hidden={!far}
      >
        <span role="status">Metro map: a simplified overview. Point at a line to see what it carries.</span>
        <MetroLegend />
      </div>
      {/* What a pointed-at line carries (lineTip): filled in by the drawing loop, not by React. */}
      <div
        ref={tip}
        role="tooltip"
        className="metro-line-tip pointer-events-none absolute z-30 max-w-[18rem] rounded-md border border-panel-border bg-background/95 px-2.5 py-1.5 text-xs text-text shadow-lg"
        style={{ display: "none" }}
      />
    </>
  );
};

export default MetroLayer;
