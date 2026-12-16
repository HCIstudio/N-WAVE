import { useEffect } from "react";
import { useReactFlow, useStoreApi } from "@xyflow/react";
import { useFitWhole } from "./useFitWhole";
import { FAR_ZOOM } from "./zoomLevel";

const overlaps = (a: DOMRect, b: DOMRect): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * When `panel` (a selector) opens over the canvas: a workflow that was in
 * view as a whole, with a step now under the panel, is fitted again, clear
 * of it, and never closer than it was. A view of only a part stays as it is.
 */
export const useKeepWholeInView = (open: boolean, panel: string) => {
  const { getNodes, getNodesBounds, flowToScreenPosition, getZoom } = useReactFlow();
  const store = useStoreApi();
  const fitWhole = useFitWhole();
  useEffect(() => {
    if (!open) return;
    // Once the panel is drawn.
    const timer = window.setTimeout(() => {
      const shown = getNodes().filter((node) => !node.hidden);
      const pane = store.getState().domNode?.getBoundingClientRect();
      const over = document.querySelector(panel)?.getBoundingClientRect();
      if (shown.length === 0 || !pane || !over) return;
      const bounds = getNodesBounds(shown);
      const topLeft = flowToScreenPosition({ x: bounds.x, y: bounds.y });
      const bottomRight = flowToScreenPosition({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
      const whole =
        topLeft.x >= pane.left - 1 && topLeft.y >= pane.top - 1 && bottomRight.x <= pane.right + 1 && bottomRight.y <= pane.bottom + 1;
      if (!whole) return;
      const covered = [...document.querySelectorAll(".react-flow__node")].some((node) =>
        overlaps(node.getBoundingClientRect(), over),
      );
      // Opened to look at the run: steps as small as the canvas still draws them, rather than under it.
      if (covered) void fitWhole({ duration: 300, maxZoom: getZoom(), roomZoom: FAR_ZOOM });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [open, panel, getNodes, getNodesBounds, flowToScreenPosition, getZoom, store, fitWhole]);
};
