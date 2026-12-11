// The canvas's performance view (Global Settings → Features, off by default):
// how smoothly the canvas draws, how much of the workflow is in the page, what
// is left out or simplified to stay fast, and what helps when it is slow. For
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
/** The frames and long tasks looked at: the last few seconds. */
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

/** What the canvas leaves out or simplifies now, to stay fast: each in a sentence. */
export const limitsOf = (load: CanvasLoad, map: MetroStats | null, reducedMotion: boolean): string[] => {
  const limits: string[] = [];
  if (load.large)
    limits.push(
      `A large workflow (${load.nodes} nodes, from ${load.largeFrom} on): only what is in view is in the page, and its lines are solid, not dashed.`,
    );
  if (load.hidden > 0) limits.push(`${load.hidden} nodes hidden (channel code or folded groups): not drawn.`);
  if (load.map) {
    limits.push(
      map
        ? `Metro map: the steps' boxes and lines aren't drawn; the map draws ${map.stations} stations and ${map.lines} lines.`
        : "Metro map: the steps' boxes and lines aren't drawn.",
    );
    if (map && map.lines > FLOWING_LINES)
      limits.push(`More than ${FLOWING_LINES} lines: data flows only along a hovered or selected station's lines and running steps.`);
  }
  if (reducedMotion) limits.push("Reduced motion (your system's setting): nothing flows or moves.");
  return limits;
};

/** What helps when the canvas is slow, for what it holds and shows now. */
export const hintsOf = (load: CanvasLoad): string[] => {
  const hints: string[] = [];
  if (!load.map) hints.push("Zoom out, or choose Map in the bar: the metro map draws much faster than the steps.");
  if (load.nodes - load.hidden > 60) hints.push("Hide channel code, or fold the groups you don't need: fewer steps to draw.");
  if (load.minimap) hints.push("Switch the minimap off (Global Settings → Features).");
  hints.push("Close other tabs; a browser with hardware acceleration on draws faster.");
  return hints;
};

const round = (value: number) => (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10);

/** Updated twice a second: the numbers, not every frame. */
const REFRESH = 500;

interface Sample {
  frames: FrameStats | null;
  longTasks: { count: number; longest: number } | null;
  inPage: { nodes: number; edges: number };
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
    // Long tasks (Chromium): the page busy for 50 ms or more at once.
    const tasks: Array<{ at: number; duration: number }> = [];
    let observer: PerformanceObserver | null = null;
    const supportsLongTasks = typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask");
    if (supportsLongTasks) {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) tasks.push({ at: entry.startTime, duration: entry.duration });
      });
      observer.observe({ type: "longtask" });
    }
    const timer = window.setInterval(() => {
      const now = performance.now();
      while (tasks.length > 0 && now - tasks[0].at > WINDOW) tasks.shift();
      const wrapper = target.current;
      setSample({
        frames: frameStats(times),
        longTasks: supportsLongTasks ? { count: tasks.length, longest: Math.max(0, ...tasks.map((task) => task.duration)) } : null,
        inPage: {
          nodes: wrapper?.querySelectorAll(".react-flow__node").length ?? 0,
          edges: wrapper?.querySelectorAll(".react-flow__edge").length ?? 0,
        },
        map: getMetroStats(),
      });
    }, REFRESH);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(timer);
      observer?.disconnect();
    };
  }, [target]);

  const frames = sample?.frames;
  const slow = frames !== null && frames !== undefined && frames.fps < SLOW_FPS;
  const limits = limitsOf(load, load.map ? (sample?.map ?? null) : null, reducedMotion);
  return (
    <Panel position="top-right" className="!mt-16">
      <section
        aria-label="Canvas performance"
        className="nodrag nopan w-72 rounded-lg border border-panel-border bg-panel-background/95 p-3 text-xs text-text shadow-lg"
      >
        <h2 className="flex items-center gap-1.5 font-semibold">
          <Gauge className="h-4 w-4" aria-hidden />
          Canvas performance
          <span className={`ml-auto text-sm tabular-nums ${slow ? "text-danger" : frames && frames.fps < 50 ? "text-warning" : "text-nextflow-green"}`}>
            {frames ? `${round(frames.fps)} fps` : "…"}
          </span>
        </h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-text-light">
          <dt>Slowest frame</dt>
          <dd className="tabular-nums text-text">
            {frames ? `${Math.round(frames.worst)} ms, ${frames.slow} over ${SLOW_FRAME} ms` : "…"} <span className="text-text-light">(last 5 s)</span>
          </dd>
          {sample?.longTasks && (
            <>
              <dt>Busy at once</dt>
              <dd className="tabular-nums text-text">
                {sample.longTasks.count === 0 ? "never 50 ms or more" : `${sample.longTasks.count}×, up to ${Math.round(sample.longTasks.longest)} ms`}
              </dd>
            </>
          )}
          <dt>Workflow</dt>
          <dd className="tabular-nums text-text">
            {load.nodes} nodes, {load.edges} connections
          </dd>
          <dt>In the page</dt>
          <dd className="tabular-nums text-text">
            {sample ? `${sample.inPage.nodes} nodes, ${sample.inPage.edges} lines` : "…"}
          </dd>
          {load.map && sample?.map && (
            <>
              <dt>Metro map</dt>
              <dd className="tabular-nums text-text">
                laid out in {round(sample.map.layoutMs)} ms, drawn in {round(sample.map.drawMs)} ms
              </dd>
            </>
          )}
        </dl>
        <h3 className="mt-2 font-medium">Left out or simplified to stay fast</h3>
        {limits.length > 0 ? (
          <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-text-light">
            {limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        ) : (
          <p className="mt-0.5 text-text-light">Nothing: the whole workflow is drawn as it is.</p>
        )}
        {slow && (
          <>
            <h3 className="mt-2 font-medium text-danger">Slow here: what helps</h3>
            <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-text-light">
              {hintsOf(load).map((hint) => (
                <li key={hint}>{hint}</li>
              ))}
            </ul>
          </>
        )}
      </section>
    </Panel>
  );
};

export default CanvasPerformance;
