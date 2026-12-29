import { memo, useEffect, useMemo } from "react";
import { useCesium } from "resium";
import { Math as CesiumMath, ImageryLayer, Rectangle, SingleTileImageryProvider } from "cesium";
import type { Row } from "../../../api/graphs";

/** Screen pixels per density cell: the GPU smooths the grid back up when drawing it. */
const CELL_PIXELS = 3;
/** Reach of one point, in cells: points closer than this on screen add up into one hot spot. */
const RADIUS_CELLS = 8;
/** Palette level any point reaches at least, so small groups keep a light tint next to a huge one. */
const MIN_LEVEL = 0.12;
/** Under this peak nothing overlaps: there is no hot spot, only lone points at the minimum tint. */
const MIN_GROUP_PEAK = 1.5;
/** Largest grid side, whatever the screen. */
const MAX_CELLS = 1024;
const LAYER_ALPHA = 0.8;
const REDRAW_DELAY_MS = 120;

/** Quartic kernel, precomputed once: smooth hot spots with a finite reach. */
const KERNEL = (() => {
  const size = RADIUS_CELLS * 2 + 1;
  const weights = new Float32Array(size * size);
  for (let y = -RADIUS_CELLS; y <= RADIUS_CELLS; y++) for (let x = -RADIUS_CELLS; x <= RADIUS_CELLS; x++) {
    const share = 1 - (x * x + y * y) / (RADIUS_CELLS * RADIUS_CELLS);
    weights[(y + RADIUS_CELLS) * size + x + RADIUS_CELLS] = share > 0 ? share * share : 0;
  }
  return weights;
})();

/** Density → colour: cold blue for small groups up to red for the largest. */
let palette: Uint8ClampedArray | null = null;
function heatPalette(): Uint8ClampedArray {
  if (palette) return palette;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) return palette = new Uint8ClampedArray(256 * 4);
  const gradient = context.createLinearGradient(0, 0, 256, 0);
  gradient.addColorStop(0, "rgba(37, 99, 235, 0)");
  gradient.addColorStop(0.15, "rgba(37, 99, 235, 0.55)");
  gradient.addColorStop(0.35, "rgba(6, 182, 212, 0.75)");
  gradient.addColorStop(0.55, "rgba(132, 204, 22, 0.85)");
  gradient.addColorStop(0.75, "rgba(250, 204, 21, 0.92)");
  gradient.addColorStop(1, "rgba(239, 68, 68, 1)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 1);
  return palette = context.getImageData(0, 0, 256, 1).data;
}

type Point = { longitude: number; latitude: number };

/** The part of the globe in view, padded so points just off screen still warm its edges. */
function viewArea(rectangle: Rectangle | undefined): Rectangle {
  if (!rectangle) return Rectangle.clone(Rectangle.MAX_VALUE);
  const width = Rectangle.computeWidth(rectangle);
  const height = rectangle.north - rectangle.south;
  const padX = width * 0.1;
  const padY = height * 0.1;
  const south = Math.max(-CesiumMath.PI_OVER_TWO, rectangle.south - padY);
  const north = Math.min(CesiumMath.PI_OVER_TWO, rectangle.north + padY);
  if (width + padX * 2 >= CesiumMath.TWO_PI) return new Rectangle(-Math.PI, south, Math.PI, north);
  return new Rectangle(CesiumMath.negativePiToPi(rectangle.west - padX), south, CesiumMath.negativePiToPi(rectangle.east + padX), north);
}

/** Paints the density of the points over an area, or `null` when there are none in it. */
function renderHeatmap(points: Point[], area: Rectangle, columns: number, rows: number): string | null {
  const width = Rectangle.computeWidth(area);
  const height = area.north - area.south;
  if (!points.length || width <= 0 || height <= 0) return null;
  const density = new Float32Array(columns * rows);
  const size = RADIUS_CELLS * 2 + 1;
  let peak = 0;
  for (const point of points) {
    let longitude = CesiumMath.toRadians(point.longitude) - area.west;
    if (longitude < 0) longitude += CesiumMath.TWO_PI;
    const cx = Math.round(longitude / width * columns);
    const cy = Math.round((area.north - CesiumMath.toRadians(point.latitude)) / height * rows);
    if (cx < -RADIUS_CELLS || cx > columns + RADIUS_CELLS || cy < -RADIUS_CELLS || cy > rows + RADIUS_CELLS) continue;
    for (let ky = 0; ky < size; ky++) {
      const y = cy + ky - RADIUS_CELLS;
      if (y < 0 || y >= rows) continue;
      for (let kx = 0; kx < size; kx++) {
        const x = cx + kx - RADIUS_CELLS;
        if (x < 0 || x >= columns) continue;
        const weight = KERNEL[ky * size + kx];
        if (!weight) continue;
        const value = density[y * columns + x] += weight;
        if (value > peak) peak = value;
      }
    }
  }
  if (!peak) return null;
  const colors = heatPalette();
  const canvas = document.createElement("canvas");
  canvas.width = columns;
  canvas.height = rows;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(columns, rows);
  for (let index = 0; index < density.length; index++) {
    const value = density[index];
    if (!value) continue;
    const heat = peak < MIN_GROUP_PEAK ? 0 : Math.sqrt(value / peak);
    // The minimum fades with the point's own reach, so a lone spot keeps soft edges.
    const level = Math.max(heat, MIN_LEVEL * Math.min(1, value));
    const color = Math.min(255, Math.round(level * 255)) * 4;
    image.data.set(colors.subarray(color, color + 4), index * 4);
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/**
 * Shows where the points crowd as a heat map over the globe, redrawn for the view after each
 * camera move so hot spots keep their sharpness at every zoom.
 */
export default memo(function LocationHeatmap({ locations, visibleSources }: {
  locations: Record<string, Row[]>;
  visibleSources: string[];
}) {
  const { viewer } = useCesium();
  const points = useMemo(() => Object.entries(locations)
    .filter(([source]) => visibleSources.includes(source))
    .flatMap(([, rows]) => rows)
    .filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude))
    .map((row) => ({ latitude: row.latitude as number, longitude: row.longitude as number })), [locations, visibleSources]);

  useEffect(() => {
    if (!viewer) return;
    let layer: ImageryLayer | null = null;
    let timer = 0;
    const removeLayer = () => {
      if (layer && !viewer.isDestroyed()) viewer.imageryLayers.remove(layer, true);
      layer = null;
    };
    const draw = () => {
      timer = 0;
      if (viewer.isDestroyed()) return;
      const canvas = viewer.scene.canvas;
      const columns = Math.max(16, Math.min(MAX_CELLS, Math.round(canvas.clientWidth / CELL_PIXELS)));
      const rows = Math.max(16, Math.min(MAX_CELLS, Math.round(canvas.clientHeight / CELL_PIXELS)));
      const area = viewArea(viewer.camera.computeViewRectangle());
      const url = renderHeatmap(points, area, columns, rows);
      const next = url ? new ImageryLayer(new SingleTileImageryProvider({ url, rectangle: area, tileWidth: columns, tileHeight: rows }), { alpha: LAYER_ALPHA }) : null;
      // Add the new picture before removing the old one, so the heat map never blinks.
      if (next) viewer.imageryLayers.add(next);
      removeLayer();
      layer = next;
      viewer.scene.requestRender();
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(draw, REDRAW_DELAY_MS);
    };
    schedule();
    const stop = viewer.camera.moveEnd.addEventListener(schedule);
    return () => {
      window.clearTimeout(timer);
      stop();
      removeLayer();
    };
  }, [viewer, points]);

  return null;
});
