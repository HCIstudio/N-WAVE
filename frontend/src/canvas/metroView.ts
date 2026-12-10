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
