import { useCallback } from "react";
import { type FitViewOptions, useReactFlow, useStoreApi } from "@xyflow/react";
import { FIT_PADDING } from "../../canvas/metroLayout";
import { getMetroMode, showsMap } from "../../canvas/metroView";
import { DEFAULT_PADDING, useOverlayPadding } from "./useOverlayPadding";
import { FAR_ZOOM } from "./zoomLevel";

/**
 * Fits the view to the whole workflow, with no step under what is drawn
 * over the canvas (minimap, bars, course card, run panel). Where that is far
 * out, the metro map shows (MetroLayer): it is laid out for the zoom the
 * whole canvas fits it at, so the view leaves only room at its sides for the
 * names at the map's edges (FIT_PADDING).
 */
export const useFitWhole = () => {
  const { fitView, getNodes, getNodesBounds } = useReactFlow();
  const store = useStoreApi();
  const overlayPadding = useOverlayPadding();
  return useCallback(
    // roomZoom: how far out the view may go to make room (useOverlayPadding's ROOM_ZOOM).
    ({ roomZoom, ...options }: Omit<FitViewOptions, "padding" | "nodes"> & { roomZoom?: number } = {}) => {
      const { width, height } = store.getState();
      const bounds = getNodesBounds(getNodes().filter((node) => !node.hidden));
      const zoom = Math.min(width / Math.max(1, bounds.width), height / Math.max(1, bounds.height)) / (1 + DEFAULT_PADDING);
      if (showsMap(zoom, getMetroMode(), FAR_ZOOM)) return fitView({ ...options, padding: FIT_PADDING });
      return fitView({ ...options, padding: overlayPadding({ maxZoom: options.maxZoom, roomZoom }) });
    },
    [fitView, getNodes, getNodesBounds, store, overlayPadding],
  );
};

/** Fits the view to some nodes (a step, a group), with none under what is drawn over the canvas. */
export const useFitNodes = () => {
  const { fitView } = useReactFlow();
  const overlayPadding = useOverlayPadding();
  return useCallback(
    (nodes: Array<{ id: string }>, options: Omit<FitViewOptions, "padding" | "nodes"> = {}) =>
      fitView({
        ...options,
        nodes,
        padding: overlayPadding({ ids: nodes.map((node) => node.id), maxZoom: options.maxZoom }),
      }),
    [fitView, overlayPadding],
  );
};
