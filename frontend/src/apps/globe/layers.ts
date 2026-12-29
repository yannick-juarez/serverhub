import type { GraphLayer } from "../../api/graphs";
import type { Period, TimelineEvent } from "./event-timeline";

/** A Globe layer output, ready to draw. */
export type GlobeLayer = {
  style: GraphLayer["style"];
  grid: GraphLayer["grid"];
  vectors: boolean;
  /** Sorted, in ms; empty for a layer without dates. */
  times: number[];
  /** One per time (or a single one): the values, or u of every cell then v. NaN where there is none. */
  frames: Float32Array[];
};
/** What a layer holds at one instant: a frame, or the values between two. */
export type LayerMoment = { from: Float32Array; to: Float32Array; mix: number };

const MISSING = -32768;
/** Steps drawn between two frames: enough to look continuous, without redrawing on every tick of the clock. */
const STEPS_BETWEEN = 24;
const HOUR = 3_600_000;

function decodeFrame(text: string, scale: number): Float32Array {
  const bytes = atob(text);
  const values = new Float32Array(bytes.length / 2);
  for (let index = 0; index < values.length; index++) {
    const value = (bytes.charCodeAt(index * 2) | bytes.charCodeAt(index * 2 + 1) << 8) << 16 >> 16;
    values[index] = value === MISSING ? NaN : value * scale;
  }
  return values;
}
export const decodeLayer = (layer: GraphLayer): GlobeLayer => ({
  style: layer.style, grid: layer.grid, vectors: layer.vectors,
  times: layer.times.map((time) => Date.parse(time)), frames: layer.frames.map((frame) => decodeFrame(frame, layer.scale)),
});

/** From the first time available to the last, or null without dates. */
export function layerPeriod({ times }: GlobeLayer): Period | null {
  if (!times.length) return null;
  // A single time stands for its hour, like an event without an end.
  return { start: times[0], end: times.length > 1 ? times[times.length - 1] : times[0] + HOUR };
}

/** The only event of a layer on the timeline: the period it covers. */
export function layerEvent(id: string, label: string, layer: GlobeLayer): TimelineEvent | null {
  const period = layerPeriod(layer);
  const { colors } = layer.style;
  return period && { id: `layer:${id}`, label, color: colors[Math.floor(colors.length / 2)], ...period };
}

/** `time` rounded to the nearest step drawn, so it only changes when the picture should. Null outside the period; 0 without dates. */
export function layerStep(layer: GlobeLayer, time: number): number | null {
  const period = layerPeriod(layer);
  if (!period) return 0;
  if (time < period.start || time > period.end) return null;
  const after = layer.times.findIndex((item) => item > time);
  if (after < 1) return layer.times[layer.times.length - 1];
  const from = layer.times[after - 1];
  const step = (layer.times[after] - from) / STEPS_BETWEEN;
  return from + Math.round((time - from) / step) * step;
}

export function layerMoment(layer: GlobeLayer, time: number): LayerMoment {
  const { times, frames } = layer;
  const after = times.findIndex((item) => item > time);
  if (after < 1) { const frame = frames[after === 0 || !times.length ? 0 : frames.length - 1]; return { from: frame, to: frame, mix: 0 }; }
  return { from: frames[after - 1], to: frames[after], mix: (time - times[after - 1]) / (times[after] - times[after - 1]) };
}

const blend = ({ from, to, mix }: LayerMoment, index: number) => mix === 0 ? from[index] : from[index] + (to[index] - from[index]) * mix;

/** The value of a component (0: values or u, 1: v) anywhere, between the four grid points around. NaN off the grid or next to a hole. */
export function sampleLayer({ grid }: GlobeLayer, moment: LayerMoment, component: 0 | 1, longitude: number, latitude: number): number {
  const { west, south, dx, dy, nx, ny, wraps } = grid;
  const y = (latitude - south) / dy;
  let x = (longitude - west) / dx;
  if (wraps) x = (x % nx + nx) % nx;
  if (!(y >= 0 && y <= ny - 1) || !(x >= 0 && (wraps || x <= nx - 1))) return NaN;
  const column = Math.floor(x);
  const row = Math.min(Math.floor(y), ny - 2);
  const next = wraps ? (column + 1) % nx : Math.min(column + 1, nx - 1);
  const fx = x - column;
  const fy = y - row;
  const base = component * nx * ny;
  const low = blend(moment, base + row * nx + column) * (1 - fx) + blend(moment, base + row * nx + next) * fx;
  const high = blend(moment, base + (row + 1) * nx + column) * (1 - fx) + blend(moment, base + (row + 1) * nx + next) * fx;
  return low * (1 - fy) + high * fy;
}

const channels = (color: string) => {
  const hex = color.length === 4 ? [...color.slice(1)].map((digit) => digit + digit).join("") : color.slice(1);
  return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
};
/** On layers that fade, opacity by level: soft edges, but light rain already stands out from the sea. */
const fadeAt = (level: number) => level < 0.04 ? level / 0.04 * 0.5 : Math.min(1, 0.5 + (level - 0.04) / 0.3 * 0.5);

/** 256 RGBA colours, from the lowest value of the scale to the highest. */
export function layerPalette({ colors, fade }: Pick<GraphLayer["style"], "colors" | "fade">): Uint8ClampedArray {
  const stops = colors.map(channels);
  const palette = new Uint8ClampedArray(256 * 4);
  for (let index = 0; index < 256; index++) {
    const place = index / 255 * (stops.length - 1);
    const stop = Math.min(Math.floor(place), stops.length - 2);
    for (let channel = 0; channel < 3; channel++) palette[index * 4 + channel] = stops[stop][channel] + (stops[stop + 1][channel] - stops[stop][channel]) * (place - stop);
    palette[index * 4 + 3] = fade ? 255 * fadeAt(index / 255) : 255;
  }
  return palette;
}
/** Where a value falls on the scale, from 0 to 1. */
export const layerLevel = ({ min, max }: GraphLayer["style"], value: number) => Math.min(Math.max((value - min) / (max - min), 0), 1);

/** Where the picture of a layer goes, in degrees: the whole Earth, or its grid. */
export function layerBounds({ west, south, dx, dy, nx, ny, wraps }: GraphLayer["grid"]) {
  return { west: wraps ? -180 : west, east: wraps ? 180 : west + dx * (nx - 1), south, north: Math.min(south + dy * (ny - 1), 90) };
}

/** Colours every pixel of a picture covering `layerBounds`, north at the top. The values are interpolated, then coloured. */
export function paintLayer(layer: GlobeLayer, moment: LayerMoment, palette: Uint8ClampedArray, width: number, height: number, target: Uint8ClampedArray): void {
  const { style, grid, vectors } = layer;
  const { west, dx, nx, ny, wraps } = grid;
  const bounds = layerBounds(grid);
  const cells = new Float32Array(nx * ny);
  for (let index = 0; index < cells.length; index++) cells[index] = vectors ? Math.hypot(blend(moment, index), blend(moment, cells.length + index)) : blend(moment, index);
  // The columns to mix are the same on every line.
  const lefts = new Int32Array(width);
  const rights = new Int32Array(width);
  const shares = new Float32Array(width);
  for (let column = 0; column < width; column++) {
    let x = (bounds.west + (column + 0.5) / width * (bounds.east - bounds.west) - west) / dx;
    if (wraps) x = (x % nx + nx) % nx;
    const left = Math.min(Math.floor(x), nx - 1);
    lefts[column] = left;
    rights[column] = wraps ? (left + 1) % nx : Math.min(left + 1, nx - 1);
    shares[column] = x - left;
  }
  const scale = 255 / (style.max - style.min);
  target.fill(0);
  for (let line = 0; line < height; line++) {
    const y = (1 - (line + 0.5) / height) * (ny - 1);
    const row = Math.min(Math.floor(y), ny - 2);
    const share = y - row;
    for (let column = 0; column < width; column++) {
      const left = row * nx + lefts[column];
      const right = row * nx + rights[column];
      const fx = shares[column];
      const value = (cells[left] * (1 - fx) + cells[right] * fx) * (1 - share) + (cells[left + nx] * (1 - fx) + cells[right + nx] * fx) * share;
      // Also skips NaN.
      if (!(value >= style.min || !style.fade && value < style.min)) continue;
      const color = Math.min(Math.max(Math.round((value - style.min) * scale), 0), 255) * 4;
      const pixel = (line * width + column) * 4;
      target[pixel] = palette[color];
      target[pixel + 1] = palette[color + 1];
      target[pixel + 2] = palette[color + 2];
      target[pixel + 3] = palette[color + 3];
    }
  }
}

/** Room for one arrow on screen at the normal density, in pixels. */
export const ARROW_SPACING = 34;
/** Degrees between two arrows. Halved from one zoom to the next, so the arrows stay in place while the camera moves. */
export function arrowSpacing(degreesPerArrow: number, density: number): number {
  const level = Math.min(Math.max(Math.floor(Math.log2(90 / degreesPerArrow)), 3), 16);
  // Twice the arrows on a surface: closer by √2 in each direction.
  return 90 / 2 ** level / Math.sqrt(density);
}
/** Size of an arrow in pixels: longer with the speed, a little smaller when they are denser, so they do not overlap. */
export const arrowSize = (level: number, density: number) => (14 + 20 * Math.sqrt(level)) / density ** 0.25;
