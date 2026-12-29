/**
 * Moving objects: where aircraft, ships or vehicles are now, how fast and where to. Globe asks for them again every few
 * seconds and moves them in between; the positions seen meanwhile are remembered here, in memory, and drawn as trails.
 */
import { aisDirection, aisSpeed, navigationStatus, shipColor, shipType } from './graphs.ais';
import { asText, NodeError, type Row, type RunContext } from './graphs.engine';
import { configValue } from './graphs.catalog';
import type { LayerReader } from './graphs.layers';
import { liveOutput } from './graphs.locations';
import { parseUtc } from './graphs.orbits';
import { MAX_SEARCH, searchOf } from './graphs.search';
import { getGraph, GraphError } from './graphs.store';

export const TRACK_COLUMNS = ['key', 'label', 'latitude', 'longitude', 'altitudeM', 'onGround', 'heading', 'speedMps', 'verticalMps', 'time', 'reference', 'category', 'description', 'status', 'color'];

const ALTITUDE = { ft: 0.3048, m: 1 } as const;
const SPEED = { kt: 0.514444, kmh: 1 / 3.6, ms: 1, mph: 0.44704 } as const;
const VERTICAL = { ftmin: 0.3048 / 60, ms: 1 } as const;

function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = asText(value).trim().replace(',', '.');
  const number = text ? Number(text) : NaN;
  return Number.isFinite(number) ? number : null;
}
/** Several columns may be bound to one field (a callsign, else a registration): the first with a value counts. */
const candidates = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];
const firstNumber = (value: unknown) => { for (const item of candidates(value)) { const number = numberOf(item); if (number !== null) return number; } return null; };
const firstText = (value: unknown) => { for (const item of candidates(value)) { const text = asText(item).trim(); if (text) return text; } return ''; };
const timeOf = (value: unknown): string | null => {
  const text = firstText(value);
  if (!/^\d{9,}(\.\d+)?$/.test(text)) return parseUtc(text);
  const number = Number(text);
  return new Date(number < 1e11 ? number * 1000 : number).toISOString();
};

export function bindTracks(config: Record<string, unknown>, rows: Row[], reader: LayerReader, now = Date.now()): Row[] {
  const factor = <T extends string>(units: Record<T, number>, key: string, fallback: T): number => {
    const unit = (config[key] ?? fallback) as T;
    if (!Object.hasOwn(units, unit)) throw new NodeError(`Unknown unit: ${String(unit)}.`);
    return units[unit];
  };
  const altitudeFactor = factor(ALTITUDE, 'altitudeUnit', 'ft');
  const speedFactor = factor(SPEED, 'speedUnit', 'kt');
  const verticalFactor = factor(VERTICAL, 'verticalUnit', 'ftmin');
  const ais = config.codes === 'ais';
  const tracks = new Map<string, Row>();
  for (const row of rows) {
    const read = (field: string) => reader.read(field, row);
    const label = firstText(read('label'));
    const key = firstText(read('key')) || label;
    if (!key) continue;
    let latitude = numberOf(read('latitude'));
    let longitude = numberOf(read('longitude'));
    // An object heard but not located is kept here; the output drops it unless it is set to list them.
    if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) latitude = longitude = null;
    const altitudes = candidates(read('altitude'));
    // readsb and tar1090 (ADS-B) write "ground" in place of the altitude.
    const onGround = altitudes.some((value) => /^ground$/i.test(asText(value).trim()));
    const altitude = firstNumber(altitudes);
    const speed = ais ? aisSpeed(firstNumber(read('speed'))) : firstNumber(read('speed'));
    const vertical = firstNumber(read('verticalRate'));
    const directions = candidates(read('heading'));
    // The course of a ship at rest is noise: the last direction bound, where its bow points, comes first.
    const heading = ais ? aisDirection((speed !== null && speed < 0.5 ? [...directions].reverse() : directions).map(numberOf)) : firstNumber(directions);
    const category = ais ? shipType(firstText(read('category'))) : firstText(read('category'));
    const status = firstText(read('status'));
    const age = firstNumber(read('age'));
    const base = Date.parse(timeOf(read('time')) ?? '') || now;
    const time = new Date(base - Math.max(0, age ?? 0) * 1000).toISOString();
    const previous = tracks.get(key);
    if (previous && String(previous.time) > time) continue;
    tracks.set(key, {
      key, label: label || key, latitude, longitude,
      altitudeM: onGround ? 0 : altitude === null ? null : Math.round(altitude * altitudeFactor), onGround,
      heading: heading === null ? null : (heading % 360 + 360) % 360,
      speedMps: speed === null ? null : Math.max(0, speed * speedFactor),
      verticalMps: onGround || vertical === null ? null : vertical * verticalFactor,
      time, reference: firstText(read('reference')), category, description: firstText(read('description')),
      status: ais ? navigationStatus(status) : status, color: firstText(read('color')) || (ais ? shipColor(category) : ''),
    });
  }
  return [...tracks.values()];
}

// ── Trails ───────────────────────────────────────────────────────────────────

/** Time (ms), latitude, longitude, altitude (m). */
export type TrailPoint = [number, number, number, number];
type Histories = { used: number; tracks: Map<string, TrailPoint[]> };
const histories = new Map<string, Histories>();
const MAX_OUTPUTS = 16;
const MAX_TRACKS = 5_000;
const MAX_POINTS = 400;
/** After this long without a position, an object that comes back starts a new trail rather than a straight line. */
const GAP_MS = 10 * 60_000;

export function recordTrails(outputKey: string, rows: Row[], minutes: number, now = Date.now()): Map<string, TrailPoint[]> {
  const history = histories.get(outputKey) ?? { used: now, tracks: new Map<string, TrailPoint[]>() };
  history.used = now;
  histories.delete(outputKey);
  histories.set(outputKey, history);
  while (histories.size > MAX_OUTPUTS) histories.delete(histories.keys().next().value!);
  const oldest = now - minutes * 60_000;
  for (const row of rows) {
    if (typeof row.latitude !== 'number' || typeof row.longitude !== 'number') continue;
    const key = String(row.key);
    const time = Date.parse(String(row.time));
    let points = history.tracks.get(key) ?? [];
    const last = points[points.length - 1];
    if (!last || time > last[0]) {
      if (last && time - last[0] > GAP_MS) points = [];
      // Standing still adds no point.
      if (!last || last[1] !== row.latitude || last[2] !== row.longitude) points.push([time, row.latitude, row.longitude, Number(row.altitudeM ?? 0)]);
    }
    if (points.length > MAX_POINTS) points.splice(0, points.length - MAX_POINTS);
    history.tracks.delete(key);
    history.tracks.set(key, points);
  }
  for (const [key, points] of history.tracks) {
    const kept = points.filter((point) => point[0] >= oldest);
    if (kept.length) { if (kept.length !== points.length) history.tracks.set(key, kept); } else history.tracks.delete(key);
  }
  while (history.tracks.size > MAX_TRACKS) history.tracks.delete(history.tracks.keys().next().value!);
  return history.tracks;
}

// ── Output ───────────────────────────────────────────────────────────────────

/** What is typed in Globe's search bar (`query`); undefined when nothing is: the graph's default search runs. */
export function searchQuery(query: Record<string, unknown>): string | undefined {
  if (query.query === undefined) return undefined;
  if (typeof query.query !== 'string' || query.query.length > MAX_SEARCH) throw new GraphError('Invalid search.');
  return query.query.trim() || undefined;
}

const bounded = (value: unknown, fallback: number, min: number, max: number) => {
  const number = Number(value);
  return value !== undefined && value !== '' && value !== null && Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

export async function trackOutput(context: RunContext, graphId: string, nodeId: string, search: string | undefined, withTrails: boolean) {
  const graph = getGraph(context.environmentId, graphId);
  const node = graph.document.nodes.find((item) => item.id === nodeId && item.kind === 'output.tracks');
  if (!node) throw new GraphError('Moving objects output not found.', 404);
  const refreshSeconds = bounded(configValue(node, 'refresh'), 20, 5, 3600);
  const trailMinutes = bounded(configValue(node, 'trail'), 30, 0, 180);
  // Several browsers showing the output share its runs; half the interval so that each refresh brings something new.
  const { rows: received, warnings } = await liveOutput({ ...context, search }, graphId, nodeId, 'tracks', Math.min(30_000, refreshSeconds * 500));
  const maxAge = bounded(configValue(node, 'maxAge'), 0, 0, 10_080);
  const oldest = maxAge ? new Date(Date.now() - maxAge * 60_000).toISOString() : '';
  const rows = received.filter((row) => String(row.time) >= oldest && (configValue(node, 'unlocated') === true || (row.latitude !== null && row.longitude !== null)));
  const recorded = trailMinutes ? recordTrails(`${context.environmentId}:${graphId}:${nodeId}`, rows, trailMinutes) : null;
  const trails = withTrails && recorded
    ? Object.fromEntries(rows.flatMap((row) => { const points = recorded.get(String(row.key)); return points && points.length > 1 ? [[String(row.key), points]] : []; })) : {};
  // `now`: the times are this server's, the browser's clock may differ.
  return { now: Date.now(), rows, trails, warnings: [...new Set(warnings)], refreshSeconds, trailMinutes, symbol: String(configValue(node, 'symbol') ?? 'arrow'), search: searchOf(graph.document, nodeId) };
}
