import { useCallback } from "react";
import { type FitViewOptions, useReactFlow, useStoreApi } from "@xyflow/react";
import { FIT_PADDING } from "../../canvas/metroLayout";
import { getMetroMode, showsMap } from "../../canvas/metroView";
import { FAR_ZOOM } from "./zoomLevel";

/** React Flow's own padding, a part of the view's size (fitView's default). */
const PADDING = 0.1;

/**
 * Fits the view to the whole workflow. Where that is far out, the metro map
 * shows (MetroLayer), and the view leaves room at its sides for the names at
 * the map's edges (FIT_PADDING); closer, React Flow's own padding.
 */
export const useFitWhole = () => {
  const { fitView, getNodes, getNodesBounds } = useReactFlow();
  const store = useStoreApi();
  return useCallback(
    (options: Omit<FitViewOptions, "padding" | "nodes"> = {}) => {
      const { width, height } = store.getState();
      const bounds = getNodesBounds(getNodes().filter((node) => !node.hidden));
      const zoom = Math.min(width / Math.max(1, bounds.width), height / Math.max(1, bounds.height)) / (1 + PADDING);
      return fitView({ ...options, padding: showsMap(zoom, getMetroMode(), FAR_ZOOM) ? FIT_PADDING : PADDING });
    },
    [fitView, getNodes, getNodesBounds, store],
  );
};
