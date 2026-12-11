// The canvas's performance view (Global Settings → Verbose mode, off by default):
// a small panel above the minimap with the frame rate, how much of the workflow
// is in the page, and what is simplified to stay fast. A debugging tool, for
// checking how N-WAVE copes with a large workflow on a given computer.

import { Panel } from "@xyflow/react";
import { Gauge } from "lucide-react";
import type React from "react";
import { type RefObject, useEffect, useState } from "react";
import { getMetroStats, type MetroStats } from "../../canvas/metroView";
import { FLOWING_LINES } from "./drawMetro";

/** What the canvas holds and how it draws it now (Canvas.tsx). */
export interface CanvasLoad {
  /** Nodes of the workflow, and how many of them are hidden (channel code, folded groups). */
  nodes: number;
  hidden: number;
  edges: number;
  /** A large workflow: only what is in view is in the page, lines solid (Canvas.tsx, LARGE_WORKFLOW). */
  large: boolean;
  largeFrom: number;
  /** The metro map is drawn instead of the steps. */
  map: boolean;
  minimap: boolean;
}

/** Frames slower than this are counted as slow: a stutter one can see. */
export const SLOW_FRAME = 50;
/** Below this many frames a second, the view says what helps. */
export const SLOW_FPS = 30;
/** The frames looked at: the last few seconds. */
const WINDOW = 5000;

export interface FrameStats {
  fps: number;
  /** The longest time between two frames (ms). */
  worst: number;
  /** How many frames took longer than SLOW_FRAME. */
  slow: number;
}

/** Frame rate, longest frame and slow frames, from when the frames of the last seconds began. */
export const frameStats = (times: readonly number[]): FrameStats | null => {
  if (times.length < 2) return null;
  const gaps = times.slice(1).map((time, index) => time - times[index]);
  const span = (times.at(-1) as number) - times[0];
  return {
    fps: span > 0 ? (gaps.length * 1000) / span : 0,
    worst: Math.max(...gaps),
    slow: gaps.filter((gap) => gap > SLOW_FRAME).length,
  };
};

/** What the canvas leaves out or simplifies now, to stay fast: a short label each, the details on hover. */
export const limitsOf = (load: CanvasLoad, map: MetroStats | null, reducedMotion: boolean): Array<{ label: string; detail: string }> => {
  const limits: Array<{ label: string; detail: string }> = [];
  if (load.large)
    limits.push({
      label: "large",
      detail: `More than ${load.largeFrom} nodes: only what is in view is in the page, and lines are solid, not dashed.`,
    });
  if (load.hidden > 0) limits.push({ label: `${load.hidden} hidden`, detail: "Channel code or folded groups: not drawn." });
  if (load.map) {
    limits.push({ label: "map", detail: "The metro map is drawn instead of the steps' boxes and lines." });
    if (map && map.lines > FLOWING_LINES)
      limits.push({ label: "flow on hover", detail: `More than ${FLOWING_LINES} lines: data flows only along a hovered or selected station's lines.` });
  }
  if (reducedMotion) limits.push({ label: "no motion", detail: "Reduced motion (your system's setting): nothing flows or moves." });
  return limits;
};

/** The one thing that helps most when the canvas is slow, for what it shows now. */
export const hintOf = (load: CanvasLoad): string => {
  if (!load.map) return "Zoom out or choose Map";
  if (load.nodes - load.hidden > 60) return "Hide channel code or fold groups";
  if (load.minimap) return "Switch the minimap off";
  return "Close other tabs";
};

const round = (value: number) => (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10);

/** Updated twice a second: the numbers, not every frame. */
const REFRESH = 500;

interface Sample {
  frames: FrameStats | null;
  inPage: number;
  map: MetroStats | null;
}

const CanvasPerformance: React.FC<{ load: CanvasLoad; target: RefObject<HTMLDivElement | null> }> = ({ load, target }) => {
  const [sample, setSample] = useState<Sample | null>(null);
  const reducedMotion = typeof window !== "undefined" && (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);

  useEffect(() => {
    const times: number[] = [];
    let frame = requestAnimationFrame(function tick(time) {
      times.push(time);
      while (times.length > 0 && time - times[0] > WINDOW) times.shift();
      frame = requestAnimationFrame(tick);
    });
    const timer = window.setInterval(() => {
      setSample({
        frames: frameStats(times),
        inPage: target.current?.querySelectorAll(".react-flow__node").length ?? 0,
        map: getMetroStats(),
      });
    }, REFRESH);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(timer);
    };
  }, [target]);

  const frames = sample?.frames;
  const slow = frames !== null && frames !== undefined && frames.fps < SLOW_FPS;
  const limits = limitsOf(load, load.map ? (sample?.map ?? null) : null, reducedMotion);
  return (
    // Just above the minimap, as wide; at its place when there is none.
    <Panel
      position="bottom-left"
      className={`!left-0 !m-4 !mb-0 ${load.minimap ? "!bottom-[13.75rem] max-[860px]:!bottom-14" : "!bottom-14"}`}
    >
      <section
        aria-label="Canvas performance"
        className="nodrag nopan w-[202px] rounded-md border border-accent bg-background/95 px-2 py-1.5 text-[11px] leading-4 text-text-light"
      >
        <h2 className="flex items-baseline gap-1 text-text">
          <Gauge className="h-3.5 w-3.5 self-center" aria-hidden />
          <span className={`text-sm font-semibold tabular-nums ${slow ? "text-danger" : frames && frames.fps < 50 ? "text-warning" : "text-nextflow-green"}`}>
            {frames ? `${round(frames.fps)} fps` : "…"}
          </span>
          <span className="ml-auto tabular-nums" title={`Slowest frame in the last 5 s; ${frames?.slow ?? 0} over ${SLOW_FRAME} ms`}>
            {frames ? `max ${Math.round(frames.worst)} ms` : ""}
          </span>
        </h2>
        <p className="tabular-nums" title="Nodes in the page now, of the workflow's nodes; and its connections">
          {sample ? sample.inPage : "…"} / {load.nodes} nodes · {load.edges} lines
        </p>
        {load.map && sample?.map && (
          <p className="tabular-nums" title="Metro map: layout and drawing time">
            map {round(sample.map.layoutMs)} + {round(sample.map.drawMs)} ms
          </p>
        )}
        {limits.length > 0 && (
          <ul aria-label="Simplified to stay fast" className="mt-1 flex flex-wrap gap-1">
            {limits.map((limit) => (
              <li key={limit.label} title={limit.detail} className="rounded bg-accent px-1 text-text">
                {limit.label}
              </li>
            ))}
          </ul>
        )}
        {slow && <p className="mt-1 text-danger">Slow: {hintOf(load)}</p>}
      </section>
    </Panel>
  );
};

export default CanvasPerformance;
