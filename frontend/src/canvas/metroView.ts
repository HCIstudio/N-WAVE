// The zoom the canvas's metro map is laid out for (metroLayout.ts), for what
// is drawn with it: the groups' names grow and shrink with the map, as part of it.

import { useSyncExternalStore } from "react";

let reference = 0;
const listeners = new Set<() => void>();

/** Set by the metro map when it is laid out; 0 when there is none. */
export const setMetroReference = (value: number): void => {
  if (value === reference) return;
  reference = value;
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useMetroReference = (): number => useSyncExternalStore(subscribe, () => reference);

/** Draws the metro map as a PNG (metroPicture.ts): set while the canvas has one (MetroLayer), else null. */
export type MetroExporter = () => Promise<Blob>;
let exporter: MetroExporter | null = null;

export const setMetroExporter = (value: MetroExporter | null): void => {
  if (value === exporter) return;
  exporter = value;
  for (const listener of listeners) listener();
};

export const useMetroExporter = (): MetroExporter | null => useSyncExternalStore(subscribe, () => exporter);

/**
 * Which view the canvas shows: "auto" the steps up close and the metro map zoomed far out (below
 * FAR_ZOOM); "map" the metro map at every zoom, to zoom into a part of it; "steps" the steps at
 * every zoom, as blocks far out. Chosen in the canvas's bar, kept in this browser.
 */
export type MetroMode = "auto" | "map" | "steps";
const MODE_KEY = "nwave.metroMode";

const readMode = (): MetroMode => {
  try {
    const stored = localStorage.getItem(MODE_KEY);
    return stored === "map" || stored === "steps" ? stored : "auto";
  } catch {
    return "auto";
  }
};
let mode: MetroMode = readMode();

export const getMetroMode = (): MetroMode => mode;

export const setMetroMode = (value: MetroMode): void => {
  if (value === mode) return;
  mode = value;
  try {
    if (value === "auto") localStorage.removeItem(MODE_KEY);
    else localStorage.setItem(MODE_KEY, value);
  } catch {
    // Not kept: it applies until the page is left.
  }
  for (const listener of listeners) listener();
};

export const useMetroMode = (): MetroMode => useSyncExternalStore(subscribe, () => mode);

/** Whether the metro map shows at `zoom` (FAR_ZOOM: where "auto" changes to the map). */
export const showsMap = (zoom: number, current: MetroMode, farZoom: number): boolean =>
  current === "map" || (current === "auto" && zoom < farZoom);

/** Lines of shared inputs (a prepared genome read by most steps) in full, not as stubs: chosen in the map's legend. */
const FULL_KEY = "nwave.metroFullLines";
let full = (() => {
  try {
    return localStorage.getItem(FULL_KEY) === "1";
  } catch {
    return false;
  }
})();
export const getMetroFullLines = (): boolean => full;
export const setMetroFullLines = (value: boolean): void => {
  if (value === full) return;
  full = value;
  try {
    if (value) localStorage.setItem(FULL_KEY, "1");
    else localStorage.removeItem(FULL_KEY);
  } catch {
    // Not kept.
  }
  for (const listener of listeners) listener();
};
export const useMetroFullLines = (): boolean => useSyncExternalStore(subscribe, () => full);
