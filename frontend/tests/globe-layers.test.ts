import assert from "node:assert/strict";
import test from "node:test";
import { arrowSize, arrowSpacing, decodeLayer, layerBounds, layerEvent, layerMoment, layerPalette, layerPeriod, layerStep, paintLayer, sampleLayer } from "../src/apps/globe/layers.ts";
import { layerDisplay, readLayerDisplays, saveLayerDisplays } from "../src/apps/globe/layer-display.ts";
import { buildEventTimeline } from "../src/apps/globe/event-timeline.ts";
import type { GraphLayer } from "../src/api/graphs.ts";

const encode = (values: number[]) => Buffer.from(Int16Array.from(values).buffer).toString("base64");
const START = Date.parse("2026-12-23T00:00:00Z");
const HOUR = 3_600_000;
/** Four columns around the Earth, three rows; 10 at (0°, 90° E) then 30 six hours later, with a hole at the south pole. */
const payload = (patch: Partial<GraphLayer> = {}): GraphLayer => ({
  style: { display: "heatmap", colors: ["#000000", "#ffffff"], min: 0, max: 30, unit: "mm/h", opacity: 0.8, fade: true, density: 2 },
  grid: { west: -180, south: -90, dx: 90, dy: 90, nx: 4, ny: 3, wraps: true },
  times: ["2026-12-23T00:00:00Z", "2026-12-23T06:00:00Z"], vectors: false, scale: 0.5,
  frames: [encode([-32768, 0, 0, 0, 0, 0, 0, 20, 0, 0, 0, 0]), encode([-32768, 0, 0, 0, 0, 0, 0, 60, 0, 0, 0, 0])], warnings: [], ...patch,
});

test("a layer decodes, and is one event on the timeline: the period it covers", () => {
  const layer = decodeLayer(payload());
  assert.ok(Number.isNaN(layer.frames[0][0]));
  assert.equal(layer.frames[1][7], 30);
  assert.deepEqual(layerPeriod(layer), { start: START, end: START + 6 * HOUR });
  const timeline = buildEventTimeline({}, [], [layerEvent("g:n", "Rain", layer)!]);
  assert.deepEqual([timeline.total, timeline.boundaries], [1, [START, START + 6 * HOUR]]);
  const still = decodeLayer(payload({ times: [], frames: [payload().frames[0]] }));
  assert.equal(layerEvent("g:n", "Rain", still), null);
  assert.equal(layerStep(still, 12345), 0, "without dates it always shows");
});

test("between two times the values are interpolated; outside the period there is nothing", () => {
  const layer = decodeLayer(payload());
  const at = (time: number) => sampleLayer(layer, layerMoment(layer, time), 0, 90, 0);
  assert.deepEqual([at(START), at(START + 3 * HOUR), at(START + 6 * HOUR)], [10, 20, 30]);
  assert.equal(layerStep(layer, START - 1), null);
  assert.equal(layerStep(layer, START + 6 * HOUR + 1), null);
  assert.equal(layerStep(layer, START + 6 * HOUR), START + 6 * HOUR);
  assert.equal(layerStep(layer, START + HOUR + 60_000), START + HOUR, "steps of a quarter of an hour, not every tick");
});

test("sampling goes around the antimeridian and leaves holes empty", () => {
  const layer = decodeLayer(payload());
  const moment = layerMoment(layer, START);
  assert.equal(sampleLayer(layer, moment, 0, 135, 0), 5, "between the last column and the first");
  assert.equal(sampleLayer(layer, moment, 0, 450, 0), 10);
  assert.ok(Number.isNaN(sampleLayer(layer, moment, 0, -170, -80)));
  const regional = decodeLayer(payload({ grid: { west: 0, south: 40, dx: 2, dy: 2, nx: 4, ny: 3, wraps: false } }));
  assert.ok(Number.isNaN(sampleLayer(regional, layerMoment(regional, START), 0, 7, 42)), "off the grid");
  assert.deepEqual(layerBounds(regional.grid), { west: 0, east: 6, south: 40, north: 44 });
});

test("the picture has north at the top, colours by value and nothing below the scale", () => {
  const layer = decodeLayer(payload({ style: { ...payload().style, min: 1 } }));
  const pixels = new Uint8ClampedArray(8 * 6 * 4);
  paintLayer(layer, layerMoment(layer, START + 6 * HOUR), layerPalette(layer.style), 8, 6, pixels);
  const alpha = (line: number, column: number) => pixels[(line * 8 + column) * 4 + 3];
  assert.ok(alpha(2, 5) > 0 && alpha(2, 6) > 0, "around 90° E on the equator");
  assert.equal(alpha(0, 1), 0, "dry");
  assert.equal(alpha(5, 0), 0, "hole");
  const palette = layerPalette({ colors: ["#000", "#fff"], fade: false });
  assert.deepEqual([...palette.slice(0, 4), ...palette.slice(-4)], [0, 0, 0, 255, 255, 255, 255, 255]);
});

test("density multiplies the arrows on screen, and they stay in place between two zooms", () => {
  const count = (density: number) => (1 / arrowSpacing(1, density)) ** 2;
  assert.ok(Math.abs(count(2) / count(1) - 2) < 1e-9);
  assert.ok(Math.abs(count(4) / count(1) - 4) < 1e-9);
  assert.equal(arrowSpacing(1, 2), arrowSpacing(1.2, 2));
  assert.equal(arrowSpacing(1, 2) / arrowSpacing(0.5, 2), 2);
  assert.ok(arrowSize(1, 4) < arrowSize(1, 2) && arrowSize(1, 2) < arrowSize(1, 1));
});

test("a layer follows its graph until Globe chooses; without directions it stays a heat map", () => {
  const wind = decodeLayer(payload({ vectors: true, style: { ...payload().style, display: "vectors" } }));
  assert.equal(layerDisplay(wind, undefined), "vectors");
  assert.equal(layerDisplay(wind, "both"), "both");
  assert.equal(layerDisplay(decodeLayer(payload()), "both"), "heatmap");
  let stored = "";
  saveLayerDisplays({ setItem: (_, value) => { stored = value; } }, { "g:n": "both" });
  assert.deepEqual(readLayerDisplays({ getItem: () => stored }), { "g:n": "both" });
  assert.deepEqual(readLayerDisplays({ getItem: () => '{"g:n":"other"}' }), {});
  assert.deepEqual(readLayerDisplays({ getItem: () => "broken" }), {});
});
