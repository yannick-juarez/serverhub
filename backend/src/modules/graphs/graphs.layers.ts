/**
 * Globe layers: values on a regular latitude / longitude grid, over time (rain, temperature, wind…). Unlike locations,
 * their points are nothing by themselves: Globe draws the grid as a whole, as a heat map or as arrows, at the time of its timeline.
 */
import { asText, NodeError, runGraph, type Row, type RunContext } from './graphs.engine';
import { configValue } from './graphs.catalog';
import { parseUtc } from './graphs.orbits';
import { getGraph, GraphError, type GraphNode } from './graphs.store';

export const LAYER_COLUMNS = ['time', 'latitude', 'longitude', 'value', 'u', 'v'];

/** Largest layer sent to Globe, in numbers (cells × times, twice for arrows). */
const MAX_NUMBERS = 8_000_000;
const MAX_CELLS = 1_000_000;
/** How far a point may be from its place on the grid, as a share of a cell. */
const GRID_TOLERANCE = 0.05;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

function numberOf(value: unknown): number {
  if (typeof value === 'number') return value;
  const text = asText(value).trim().replace(',', '.');
  return text ? Number(text) : NaN;
}
const wrapLongitude = (longitude: number) => ((longitude + 180) % 360 + 360) % 360 - 180;

/** Whether a layer field has a binding, and its value in a row. */
export type LayerReader = { has: (field: string) => boolean; read: (field: string, row: Row) => unknown };

/** One record per point and time: its value, and for vectors its eastward (u) and northward (v) parts, the value being their length. */
export function bindLayer(config: Record<string, unknown>, rows: Row[], reader: LayerReader, warnings: string[]): Row[] {
  const components = reader.has('u') && reader.has('v');
  const bearing = !components && reader.has('speed') && reader.has('direction');
  const vectors = components || bearing;
  if (!vectors && !reader.has('value')) throw new NodeError('Bind the Value field, or for arrows East and North (or Speed and Direction).');
  const factor = config.multiply === undefined || config.multiply === '' || config.multiply === null ? 1 : Number(config.multiply);
  if (!Number.isFinite(factor)) throw new NodeError('Multiply values by: enter a number.');
  // The same few times are repeated on every point.
  const times = new Map<string, string | null>();
  const timeOf = (raw: unknown): string | null => {
    const text = typeof raw === 'number' ? new Date(raw < 1e11 ? raw * 1000 : raw).toISOString() : asText(raw).trim();
    let time = times.get(text);
    if (time === undefined) times.set(text, time = parseUtc(text));
    return time;
  };
  const dated = reader.has('time');
  const result: Row[] = [];
  let misplaced = 0;
  let undated = 0;
  let empty = 0;
  for (const row of rows) {
    const latitude = numberOf(reader.read('latitude', row));
    const longitude = numberOf(reader.read('longitude', row));
    if (!(Math.abs(latitude) <= 90) || !(Math.abs(longitude) <= 360)) { misplaced++; continue; }
    const time = dated ? timeOf(reader.read('time', row)) : null;
    if (dated && !time) { undated++; continue; }
    let u: number | null = null;
    let v: number | null = null;
    let value: number;
    if (components) {
      u = numberOf(reader.read('u', row)) * factor;
      v = numberOf(reader.read('v', row)) * factor;
      value = Math.hypot(u, v);
    } else if (bearing) {
      value = numberOf(reader.read('speed', row)) * factor;
      // Weather convention: the direction the wind comes from.
      const angle = numberOf(reader.read('direction', row)) * Math.PI / 180;
      u = -value * Math.sin(angle);
      v = -value * Math.cos(angle);
      if (!Number.isFinite(angle)) value = NaN;
    } else value = numberOf(reader.read('value', row)) * factor;
    if (!Number.isFinite(value)) { empty++; continue; }
    result.push({ time, latitude, longitude: wrapLongitude(longitude), value, u, v });
  }
  if (misplaced) warnings.push(`${plural(misplaced, 'row')} without valid coordinates left out.`);
  if (undated) warnings.push(`${plural(undated, 'row')} without a readable time left out.`);
  if (empty) warnings.push(`${plural(empty, 'row')} without a value left out: holes in the layer.`);
  return result;
}

export type LayerGrid = {
  /** The first point is at (south, west); columns go east, rows go north. */
  west: number; south: number; dx: number; dy: number; nx: number; ny: number;
  /** Goes all around the Earth: the last column is next to the first. */
  wraps: boolean;
};
export type LayerData = {
  grid: LayerGrid;
  /** ISO times, sorted; empty for a layer without dates (then a single frame). */
  times: string[];
  /** Per time: the values, or u then v for vectors. NaN where there is none. */
  frames: Float32Array[];
  vectors: boolean;
};

function axisOf(values: Set<number>, name: string): { first: number; step: number; count: number } {
  const sorted = Float64Array.from(values).sort();
  if (sorted.length < 2) throw new NodeError(`A layer needs a grid of points: all rows have the same ${name}.`);
  let step = Infinity;
  for (let index = 1; index < sorted.length; index++) {
    const gap = sorted[index] - sorted[index - 1];
    if (gap > 1e-6 && gap < step) step = gap;
  }
  const span = sorted[sorted.length - 1] - sorted[0];
  const count = Math.round(span / step) + 1;
  // Evened out: rounded coordinates (0.33, 0.67…) would otherwise drift over a long axis.
  step = span / (count - 1);
  for (const value of sorted) {
    const place = (value - sorted[0]) / step;
    if (Math.abs(place - Math.round(place)) > GRID_TOLERANCE) {
      throw new NodeError(`The points are not on a regular grid (${name}): a layer needs evenly spaced latitudes and longitudes.`);
    }
  }
  return { first: sorted[0], step, count };
}

/** Puts the records of a Layer binding on their grid, one frame per time. */
export function buildLayer(rows: Row[]): LayerData {
  if (!rows.length) throw new NodeError('This layer has no values.');
  const latitudes = new Set<number>();
  const longitudes = new Set<number>();
  const times = new Set<string>();
  let vectors = true;
  for (const row of rows) {
    latitudes.add(row.latitude as number);
    longitudes.add(row.longitude as number);
    if (row.time) times.add(row.time as string);
    if (row.u === null || row.v === null) vectors = false;
  }
  const y = axisOf(latitudes, 'latitude');
  const x = axisOf(longitudes, 'longitude');
  const cells = x.count * y.count;
  const sortedTimes = [...times].sort();
  const frameCount = Math.max(sortedTimes.length, 1);
  const size = cells * (vectors ? 2 : 1);
  if (cells > MAX_CELLS || size * frameCount > MAX_NUMBERS) {
    throw new NodeError(`This layer is too large (${x.count} × ${y.count} points, ${plural(frameCount, 'time')}): ask the source for a coarser grid or fewer times.`);
  }
  const frames = Array.from({ length: frameCount }, () => new Float32Array(size).fill(NaN));
  const frameOf = new Map(sortedTimes.map((time, index) => [time, frames[index]]));
  for (const row of rows) {
    const frame = row.time ? frameOf.get(row.time as string)! : frames[0];
    const cell = Math.round(((row.latitude as number) - y.first) / y.step) * x.count + Math.round(((row.longitude as number) - x.first) / x.step);
    if (vectors) { frame[cell] = row.u as number; frame[cells + cell] = row.v as number; } else frame[cell] = row.value as number;
  }
  return {
    grid: { west: x.first, south: y.first, dx: x.step, dy: y.step, nx: x.count, ny: y.count, wraps: x.count * x.step >= 360 - x.step * GRID_TOLERANCE },
    times: sortedTimes, frames, vectors,
  };
}

// ── Style ───────────────────────────────────────────────────────────────────────

/** From the lowest to the highest value. Bright at the top: the globe is dark. */
const GRADIENTS: Record<string, string[]> = {
  blue: ['#1e40af', '#2563eb', '#38bdf8', '#e0f2fe'],
  radar: ['#22c55e', '#facc15', '#f97316', '#dc2626', '#d946ef'],
  wind: ['#38bdf8', '#34d399', '#facc15', '#f97316', '#e11d48'],
  heat: ['#1d4ed8', '#22d3ee', '#a3e635', '#facc15', '#dc2626'],
  mono: ['#6b7280', '#ffffff'],
};

export type LayerStyle = { display: 'heatmap' | 'vectors'; colors: string[]; min: number; max: number; unit: string; opacity: number; fade: boolean; /** Arrows on screen, as a multiple of the normal number. */ density: 1 | 2 | 4 };

function customColors(value: unknown): string[] {
  const colors = asText(value).split(/[\s,;]+/).filter(Boolean);
  if (colors.length < 2 || colors.length > 12 || colors.some((color) => !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color))) {
    throw new NodeError('Colors: give 2 to 12 colors like #1e40af, #38bdf8, from the lowest value to the highest.');
  }
  return colors;
}

/** The value 98% of the cells stay under, so a few extremes do not wash out the rest; from a sample of the layer. */
function automaticMaximum(data: LayerData, min: number): number {
  const cells = data.grid.nx * data.grid.ny;
  const stride = Math.max(1, Math.floor(cells * data.frames.length / 100_000));
  const sample: number[] = [];
  for (let index = 0; index < cells * data.frames.length; index += stride) {
    const frame = data.frames[Math.floor(index / cells)];
    const cell = index % cells;
    const value = data.vectors ? Math.hypot(frame[cell], frame[cells + cell]) : frame[cell];
    if (value > min) sample.push(value);
  }
  if (!sample.length) return min + 1;
  sample.sort((a, b) => a - b);
  return Number(sample[Math.floor((sample.length - 1) * 0.98)].toPrecision(2));
}

/** The settings of a Globe layer output, checked against its data. */
export function layerStyle(node: Pick<GraphNode, 'kind' | 'config'>, data: LayerData): LayerStyle {
  const setting = (key: string) => configValue(node, key);
  const display = setting('display') === 'vectors' ? 'vectors' : 'heatmap';
  if (display === 'vectors' && !data.vectors) throw new NodeError('Arrows need a direction: bind East and North (or Speed and Direction) in Bind → Layer.');
  const bound = (key: string) => {
    const value = setting(key);
    if (value === undefined || value === null || value === '') return null;
    if (!Number.isFinite(Number(value))) throw new NodeError(`${key === 'min' ? 'Lowest' : 'Highest'} value: enter a number.`);
    return Number(value);
  };
  const fade = setting('fade') !== false;
  // Amounts (rain) start at zero; when every value is drawn (temperature), the scale starts at the lowest one.
  let lowest = fade || data.vectors ? 0 : Infinity;
  if (!data.vectors) for (const frame of data.frames) for (const value of frame) if (value < lowest) lowest = value;
  const min = bound('min') ?? lowest;
  const max = bound('max') ?? Math.max(automaticMaximum(data, min), min + 1e-6);
  if (max <= min) throw new NodeError('The highest value must be above the lowest one.');
  const opacity = Number(setting('opacity'));
  const density = Number(setting('density'));
  return {
    display, min, max,
    colors: setting('gradient') === 'custom' ? customColors(node.config.colors) : GRADIENTS[asText(setting('gradient'))] ?? GRADIENTS.blue,
    unit: asText(setting('unit')).trim().slice(0, 20),
    opacity: Number.isFinite(opacity) ? Math.min(Math.max(opacity, 5), 100) / 100 : 0.8,
    fade, density: density === 1 || density === 4 ? density : 2,
  };
}

// ── Live output ─────────────────────────────────────────────────────────────────

/** Numbers travel as 16-bit integers times a scale: a tenth of their size as JSON. */
const MISSING = -32768;
export function encodeFrames(frames: Float32Array[]): { scale: number; frames: string[] } {
  let largest = 0;
  for (const frame of frames) for (const value of frame) if (Math.abs(value) > largest) largest = Math.abs(value);
  const scale = largest / 32767 || 1;
  return {
    scale,
    frames: frames.map((frame) => {
      const buffer = Buffer.alloc(frame.length * 2);
      for (let index = 0; index < frame.length; index++) buffer.writeInt16LE(Number.isNaN(frame[index]) ? MISSING : Math.round(frame[index] / scale), index * 2);
      return buffer.toString('base64');
    }),
  };
}

export type LayerPayload = {
  style: LayerStyle; grid: LayerGrid; times: string[]; vectors: boolean; scale: number; frames: string[]; warnings: string[];
};
const cache = new Map<string, { expires: number; data: Promise<LayerPayload> }>();
const CACHE_MS = 60_000;
const CACHE_SIZE = 8;

/** What a Globe layer output shows. Only the encoded grid is kept (a minute, shared): the graph's rows are far larger. */
export async function layerOutput(context: RunContext, graphId: string, nodeId: string): Promise<LayerPayload> {
  const graph = getGraph(context.environmentId, graphId);
  const node = graph.document.nodes.find((item) => item.id === nodeId && item.kind === 'output.layers');
  if (!node) throw new GraphError('Globe layer output not found.', 404);
  const key = JSON.stringify([context.environmentId, context.apps, graph.id, graph.updated_at, nodeId]);
  const now = Date.now();
  for (const [entry, value] of cache) if (value.expires <= now) cache.delete(entry);
  const cached = cache.get(key);
  if (cached) return cached.data;
  const data = (async (): Promise<LayerPayload> => {
    const result = await runGraph(graph.document, context, nodeId);
    if (result.nodes[nodeId]?.status !== 'ok') {
      const error = Object.values(result.nodes).find((item) => item.status === 'error');
      throw new GraphError(error?.error ?? result.nodes[nodeId]?.error ?? 'Globe layer output did not run.', 422);
    }
    const value = result.values.get(nodeId);
    if (!value || value.type !== 'layers') throw new GraphError('This output received no layer.', 422);
    const layer = buildLayer(value.rows);
    return {
      style: layerStyle(node, layer), grid: layer.grid, times: layer.times, vectors: layer.vectors, ...encodeFrames(layer.frames),
      warnings: [...new Set(Object.values(result.nodes).flatMap((item) => item.warnings ?? []))],
    };
  })();
  while (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
  // Counted from the end of the run: a first download can take longer than the cache lasts.
  const entry = { expires: Infinity, data };
  cache.set(key, entry);
  data.then(() => { entry.expires = Date.now() + CACHE_MS; }, () => { if (cache.get(key) === entry) cache.delete(key); });
  return data;
}
