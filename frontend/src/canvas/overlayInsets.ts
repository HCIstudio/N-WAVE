// What the panels and bars drawn over the canvas (minimap, zoom controls,
// bottom bar, course card, run panel) take from its sides, so fitting the
// view keeps the steps clear of them.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** An overlay covering more than this part of the canvas (a maximized panel) is left out: nothing fits beside it. */
const MOST_OF_THE_CANVAS = 0.6;

/**
 * The room each side of the canvas (`pane`) needs for the overlays. Each
 * overlay docks to the side where keeping clear of it costs the least of the
 * canvas: its distance in from that side times the side's length. A
 * minimap in the bottom left corner takes room on the left, the bottom bar
 * at the bottom, a panel on the right on the right.
 */
export const overlayInsets = (pane: Rect, overlays: Rect[]): Insets => {
  const width = pane.right - pane.left;
  const height = pane.bottom - pane.top;
  if (width <= 0 || height <= 0) return NO_INSETS;
  const insets = { ...NO_INSETS };
  for (const overlay of overlays) {
    const left = Math.max(overlay.left, pane.left);
    const right = Math.min(overlay.right, pane.right);
    const top = Math.max(overlay.top, pane.top);
    const bottom = Math.min(overlay.bottom, pane.bottom);
    // Outside the canvas, or not shown.
    if (right <= left || bottom <= top) continue;
    if ((right - left) * (bottom - top) > MOST_OF_THE_CANVAS * width * height) continue;
    const sides: Array<[keyof Insets, number, number]> = [
      ["top", bottom - pane.top, width],
      ["bottom", pane.bottom - top, width],
      ["left", right - pane.left, height],
      ["right", pane.right - left, height],
    ];
    const [side, inset] = sides.reduce((best, next) => (next[1] * next[2] < best[1] * best[2] ? next : best));
    insets[side] = Math.max(insets[side], inset);
  }
  return insets;
};

const overlaps = (a: Rect, b: Rect): boolean =>
  a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/** The room needed for only the overlays that cover one of `steps` (their places on the screen). */
export const coveringInsets = (pane: Rect, overlays: Rect[], steps: Rect[]): Insets =>
  overlayInsets(
    pane,
    overlays.filter((overlay) => steps.some((step) => overlaps(overlay, step))),
  );

/** The larger room of each side. */
export const widerInsets = (a: Insets, b: Insets): Insets => ({
  top: Math.max(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
  left: Math.max(a.left, b.left),
});
