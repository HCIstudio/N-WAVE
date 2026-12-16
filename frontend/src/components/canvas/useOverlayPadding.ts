import { useCallback } from "react";
import { getViewportForBounds, type Rect as FlowRect, useStoreApi } from "@xyflow/react";
import { coveringInsets, type Insets, NO_INSETS, type Rect, widerInsets } from "../../canvas/overlayInsets";

/**
 * What is drawn over the canvas: elements marked `data-canvas-overlay`
 * (zoom controls, bottom bar, course card, run panel, the canvas's bars)
 * and React Flow's minimap.
 */
export const CANVAS_OVERLAYS = "[data-canvas-overlay], .react-flow__minimap";

const rectOf = (element: Element): Rect => {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  return { left, top, right, bottom };
};

/** A margin on each side, as a part of the canvas's size (React Flow's own padding is 0.1 in all). */
export interface Margin {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** React Flow's own padding (fitView's default): a tenth of the view's size, a twenty-second on each side. */
export const DEFAULT_PADDING = 0.1;
export const DEFAULT_MARGIN: Margin = {
  top: (1 - 1 / (1 + DEFAULT_PADDING)) / 2,
  right: (1 - 1 / (1 + DEFAULT_PADDING)) / 2,
  bottom: (1 - 1 / (1 + DEFAULT_PADDING)) / 2,
  left: (1 - 1 / (1 + DEFAULT_PADDING)) / 2,
};

/**
 * Room is made for the overlays only while the steps stay this large with it:
 * a large workflow keeps the zoom it fits at (its steps are small anyway,
 * and further out the canvas draws them as blocks, FAR_ZOOM).
 */
export const ROOM_ZOOM = 0.5;

/** fitView's padding: `margin` plus the overlays' room, in pixels. */
export const paddingWithOverlays = (insets: Insets, size: { width: number; height: number }, margin: Margin) => ({
  top: `${Math.round(insets.top + margin.top * size.height)}px` as const,
  right: `${Math.round(insets.right + margin.right * size.width)}px` as const,
  bottom: `${Math.round(insets.bottom + margin.bottom * size.height)}px` as const,
  left: `${Math.round(insets.left + margin.left * size.width)}px` as const,
});

/**
 * The padding that fits `ids` (or every shown node) clear of what is drawn
 * over the canvas. The view is planned first; room is made only for the
 * overlays that would cover a step there, and the plan checked once more.
 * A minimap over empty canvas takes no room.
 */
export const useOverlayPadding = () => {
  const store = useStoreApi();
  return useCallback(
    (options: { ids?: string[]; maxZoom?: number; roomZoom?: number } = {}) => {
      const margin = DEFAULT_MARGIN;
      const state = store.getState();
      const { width, height, domNode, nodeLookup } = state;
      const size = { width, height };
      if (!domNode) return DEFAULT_PADDING;
      const wanted = options.ids ? new Set(options.ids) : null;
      const steps: FlowRect[] = [];
      for (const node of nodeLookup.values()) {
        if (node.hidden || (wanted && !wanted.has(node.id))) continue;
        const { x, y } = node.internals.positionAbsolute;
        steps.push({ x, y, width: node.measured.width ?? 0, height: node.measured.height ?? 0 });
      }
      if (steps.length === 0) return DEFAULT_PADDING;
      const bounds = steps.reduce(
        (all, step) => {
          const right = Math.max(all.x + all.width, step.x + step.width);
          const bottom = Math.max(all.y + all.height, step.y + step.height);
          const x = Math.min(all.x, step.x);
          const y = Math.min(all.y, step.y);
          return { x, y, width: right - x, height: bottom - y };
        },
        steps[0],
      );
      const pane = rectOf(domNode);
      const overlays = [...document.querySelectorAll(CANVAS_OVERLAYS)].map(rectOf);
      let insets = NO_INSETS;
      let zoom = 0;
      for (let pass = 0; pass < 3; pass++) {
        const viewport = getViewportForBounds(
          bounds,
          width,
          height,
          state.minZoom,
          options.maxZoom ?? state.maxZoom,
          paddingWithOverlays(insets, size, margin),
        );
        zoom = viewport.zoom;
        const onScreen = steps.map((step) => ({
          left: pane.left + viewport.x + step.x * viewport.zoom,
          top: pane.top + viewport.y + step.y * viewport.zoom,
          right: pane.left + viewport.x + (step.x + step.width) * viewport.zoom,
          bottom: pane.top + viewport.y + (step.y + step.height) * viewport.zoom,
        }));
        const next = widerInsets(insets, coveringInsets(pane, overlays, onScreen));
        if (JSON.stringify(next) === JSON.stringify(insets)) break;
        insets = next;
      }
      // Nothing in the way, or steps too small with room: React Flow's own padding, as without overlays.
      if (Object.values(insets).every((inset) => inset === 0)) return DEFAULT_PADDING;
      const roomy = getViewportForBounds(
        bounds,
        width,
        height,
        state.minZoom,
        options.maxZoom ?? state.maxZoom,
        paddingWithOverlays(insets, size, margin),
      ).zoom;
      if (Math.min(zoom, roomy) < (options.roomZoom ?? ROOM_ZOOM)) return DEFAULT_PADDING;
      return paddingWithOverlays(insets, size, margin);
    },
    [store],
  );
};
