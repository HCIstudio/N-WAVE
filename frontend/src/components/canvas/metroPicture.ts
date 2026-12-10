// The metro map as a picture (Export, Diagram): drawn as the canvas draws it
// (drawMetro.ts), from the same layout, with the groups' frames and names, at
// the largest size the map is drawn at, twice the pixels for print.

import { GROW, type MetroLayout } from "../../canvas/metroLayout";
import type { MetroScene, Point } from "../../canvas/metroMap";
import { drawMetro } from "./drawMetro";

export interface PictureFrame {
  title: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Whether its name is drawn: not where it would run over a larger group's (frameTitles.ts). */
  titled: boolean;
}

/** Room around the map (px), and on either side for the names beside the first and last stations. */
const MARGIN = 48;
const NAMES = 260;
/** Larger than this (px a side), the picture is drawn smaller. */
const LARGEST = 16000;
const RATIO = 2;

export const metroPicture = (
  scene: MetroScene,
  layout: MetroLayout,
  frames: PictureFrame[],
  colors: { text: string; halo: string },
): Promise<Blob> => {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  const add = ([x, y]: Point) => {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  };
  for (const station of scene.stations.values()) {
    add([station.x - station.width / 2, station.y - station.height / 2]);
    add([station.x + station.width / 2, station.y + station.height / 2]);
  }
  for (const route of layout.routes.values()) for (const point of route) add(point);
  // A group's name above its frame, as the canvas draws it there (GroupNodes, frameTitles.ts).
  const titleHeight = 36 / layout.reference;
  for (const frame of frames) {
    add([frame.x, frame.y - (frame.titled ? titleHeight : 0)]);
    // Its name, at most as wide as the canvas draws it (titleBox).
    if (frame.titled) add([frame.x + ((frame.title.length + 4) * 10) / layout.reference, frame.y]);
    add([frame.x + frame.width, frame.y + frame.height]);
  }
  if (!Number.isFinite(left)) return Promise.reject(new Error("There is no map to draw: the workflow has no steps."));
  let zoom = layout.reference * GROW;
  const sizeOf = (at: number) => [(right - left) * at + 2 * (MARGIN + NAMES), (bottom - top) * at + 2 * MARGIN];
  const [wide, tall] = sizeOf(zoom);
  if (Math.max(wide, tall) * RATIO > LARGEST) zoom *= LARGEST / (Math.max(wide, tall) * RATIO);
  const [width, height] = sizeOf(zoom).map(Math.ceil);
  const picture = document.createElement("canvas");
  picture.width = width * RATIO;
  picture.height = height * RATIO;
  const paint = picture.getContext("2d");
  if (!paint) return Promise.reject(new Error("The picture couldn't be drawn."));
  paint.setTransform(RATIO, 0, 0, RATIO, 0, 0);
  paint.fillStyle = colors.halo;
  paint.fillRect(0, 0, width, height);
  const x = MARGIN + NAMES - left * zoom;
  const y = MARGIN - top * zoom;
  // The frames: faint, in their group's color, with the group's name above.
  const scale = zoom / layout.reference;
  for (const frame of frames) {
    const box = [frame.x * zoom + x, frame.y * zoom + y, frame.width * zoom, frame.height * zoom] as const;
    paint.globalAlpha = 0.08;
    paint.fillStyle = frame.color;
    paint.beginPath();
    paint.roundRect(...box, 8 * scale);
    paint.fill();
    paint.globalAlpha = 0.45;
    paint.strokeStyle = frame.color;
    paint.lineWidth = 1.5 * scale;
    paint.stroke();
    paint.globalAlpha = 1;
  }
  drawMetro(paint, scene, layout, { x, y, zoom, width, height }, { hovered: null, runs: {}, problems: {}, ...colors, still: true });
  // The groups' names over the lines, as on the canvas.
  paint.font = `600 ${18 * scale}px Inter, system-ui, sans-serif`;
  paint.textBaseline = "middle";
  for (const frame of frames) {
    if (!frame.titled) continue;
    const pad = 6 * scale;
    const tall = 28 * scale;
    const [left, bottom] = [frame.x * zoom + x, frame.y * zoom + y - 4 * scale];
    paint.globalAlpha = 0.85;
    paint.fillStyle = colors.halo;
    paint.beginPath();
    paint.roundRect(left, bottom - tall, paint.measureText(frame.title).width + 2 * pad, tall, 4 * scale);
    paint.fill();
    paint.globalAlpha = 1;
    paint.fillStyle = frame.color;
    paint.fillText(frame.title, left + pad, bottom - tall / 2);
  }
  return new Promise((resolve, reject) =>
    picture.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The picture couldn't be drawn."))), "image/png"),
  );
};
