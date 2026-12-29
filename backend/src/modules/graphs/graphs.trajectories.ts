/**
 * Trajectories: recorded movements (a drone flight, a ship's voyage, a hike), one row per position and time. Unlike
 * Moving objects, which are live, Globe plays them on its timeline: at the time they were recorded, or repeated without end.
 */
import { asText, NodeError, type Row, type RunContext } from './graphs.engine';
import { configValue } from './graphs.catalog';
import type { LayerReader } from './graphs.layers';
import { liveOutput } from './graphs.locations';
import { modelLinks, TRIANGLE_BUDGET } from './graphs.models';
import { parseUtc } from './graphs.orbits';
import { getGraph, GraphError } from './graphs.store';

/** Seconds since the first position, latitude, longitude, altitude (m). */
export type PathPoint = [number, number, number, number];
export const TRAJECTORY_COLUMNS = ['key', 'label', 'category', 'description', 'color', 'start', 'end', 'durationSeconds', 'distanceKm', 'maxAltitudeM', 'positions', 'path'];

const ALTITUDE = { m: 1, ft: 0.3048 } as const;
const MAX_POINTS = 20_000;
const MAX_TRAJECTORIES = 50;
/** Numbers below this are seconds since the departure, not dates (as a date: 1973). */
const ELAPSED_BELOW = 1e8;

function numberOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = asText(value).trim().replace(',', '.');
  const number = text ? Number(text) : NaN;
  return Number.isFinite(number) ? number : null;
}

/** A date (ISO, or a Unix time in seconds or milliseconds), or seconds since the departure; in ms. */
function timeOf(value: unknown): { ms: number; elapsed: boolean } | null {
  const number = value instanceof Date ? null : numberOf(value);
  if (number !== null) return Math.abs(number) < ELAPSED_BELOW ? { ms: number * 1000, elapsed: true } : { ms: number < 1e11 ? number * 1000 : number, elapsed: false };
  const iso = parseUtc(value);
  return iso ? { ms: Date.parse(iso), elapsed: false } : null;
}

function distanceM(a: PathPoint, b: PathPoint): number {
  const radians = Math.PI / 180;
  const half = Math.sin((b[1] - a[1]) * radians / 2) ** 2
    + Math.cos(a[1] * radians) * Math.cos(b[1] * radians) * Math.sin((b[2] - a[2]) * radians / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(half)));
}

/** One row per trajectory, its positions in order of time in `path`. */
export function bindTrajectories(config: Record<string, unknown>, rows: Row[], reader: LayerReader, warnings: string[]): Row[] {
  const unit = (config.altitudeUnit ?? 'm') as keyof typeof ALTITUDE;
  if (!Object.hasOwn(ALTITUDE, unit)) throw new NodeError(`Unknown unit: ${String(unit)}.`);
  type Group = { label: string; category: string; description: string; color: string; elapsed: boolean; positions: [number, number, number, number | null][] };
  const altitudeOf = (value: unknown) => { const altitude = numberOf(value); return altitude === null ? null : altitude * ALTITUDE[unit]; };
  const groups = new Map<string, Group>();
  let invalid = 0;
  let mixed = 0;
  for (const row of rows) {
    const text = (field: string) => asText(reader.read(field, row)).trim();
    const time = timeOf(reader.read('time', row));
    const latitude = numberOf(reader.read('latitude', row));
    const longitude = numberOf(reader.read('longitude', row));
    if (!time || latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) { invalid++; continue; }
    const label = text('label');
    const key = text('key') || label || 'trajectory';
    let group = groups.get(key);
    if (!group) groups.set(key, group = { label: '', category: '', description: '', color: '', elapsed: time.elapsed, positions: [] });
    if (group.elapsed !== time.elapsed) { mixed++; continue; }
    group.label ||= label;
    group.category ||= text('category');
    group.description ||= text('description');
    group.color ||= text('color');
    group.positions.push([time.ms, latitude, longitude, altitudeOf(reader.read('altitude', row))]);
  }
  const count = (value: number, noun: string) => `${value.toLocaleString('en')} ${noun}${value === 1 ? '' : 's'}`;
  if (invalid) warnings.push(`${count(invalid, 'row')} without a valid time, latitude or longitude left out.`);
  if (mixed) warnings.push(`${count(mixed, 'row')} left out: a trajectory's times are either all dates or all elapsed seconds.`);
  let short = 0;
  let thinned = 0;
  const result: Row[] = [];
  for (const [key, group] of groups) {
    group.positions.sort((a, b) => a[0] - b[0]);
    // Two positions at the same time have no speed between them: the first counts.
    let positions = group.positions.filter((position, index, all) => !index || position[0] > all[index - 1][0]);
    if (positions.length < 2) { short++; continue; }
    if (positions.length > MAX_POINTS) {
      thinned++;
      const all = positions;
      positions = Array.from({ length: MAX_POINTS }, (_, index) => all[Math.round(index * (all.length - 1) / (MAX_POINTS - 1))]);
    }
    // A position without its altitude is at the last one known, not on the ground.
    let altitudeM = positions.find((position) => position[3] !== null)?.[3] ?? 0;
    const start = positions[0][0];
    const end = positions[positions.length - 1][0];
    const path = positions.map(([ms, latitude, longitude, altitude]): PathPoint => {
      altitudeM = altitude ?? altitudeM;
      return [(ms - start) / 1000, latitude, longitude, Math.round(altitudeM * 10) / 10];
    });
    let distance = 0;
    for (let index = 1; index < path.length; index++) distance += distanceM(path[index - 1], path[index]);
    result.push({
      key, label: group.label || (key === 'trajectory' ? 'Trajectory' : key), category: group.category, description: group.description, color: group.color,
      start: group.elapsed ? null : new Date(start).toISOString(), end: group.elapsed ? null : new Date(end).toISOString(),
      durationSeconds: (end - start) / 1000, distanceKm: Math.round(distance / 10) / 100,
      maxAltitudeM: path.reduce((highest, point) => Math.max(highest, point[3]), -Infinity), positions: path.length, path,
    });
  }
  if (short) warnings.push(`${count(short, 'object')} with a single position left out: a trajectory needs two. Check what is bound to Unique key.`);
  if (thinned) warnings.push(`Only ${MAX_POINTS.toLocaleString('en')} positions per trajectory are kept, spread over its duration.`);
  return result;
}

/** What Globe plays: the trajectories of an output, and whether each repeats or holds at its own dates. */
export async function trajectoryOutput(context: RunContext, graphId: string, nodeId: string) {
  const node = getGraph(context.environmentId, graphId).document.nodes.find((item) => item.id === nodeId && item.kind === 'output.trajectories');
  if (!node) throw new GraphError('Trajectories output not found.', 404);
  const live = await liveOutput(context, graphId, nodeId, 'trajectories');
  const warnings = [...live.warnings];
  if (live.rows.length > MAX_TRAJECTORIES) warnings.push(`Only the first ${MAX_TRAJECTORIES} of ${live.rows.length.toLocaleString('en')} trajectories are shown.`);
  const repeat = configValue(node, 'playback') === 'loop';
  let triangles = 0;
  let plain = 0;
  let undated = 0;
  const rows = live.rows.slice(0, MAX_TRAJECTORIES).map((row): Row => {
    if (!repeat && !row.start) undated++;
    const shown = { ...row, loop: repeat || !row.start };
    if (!row.model) return shown;
    triangles += Number(row.modelTriangles ?? 0);
    if (triangles <= TRIANGLE_BUDGET) return shown;
    triangles -= Number(row.modelTriangles ?? 0);
    plain++;
    return { ...shown, model: undefined };
  });
  if (undated) warnings.push('Times given as elapsed seconds have no date: these trajectories repeat.');
  if (plain) warnings.push(`${plain} drawn as points: their 3D models would exceed ${TRIANGLE_BUDGET.toLocaleString('en')} triangles in all.`);
  return { rows, models: modelLinks(context.environmentId, rows), warnings: [...new Set(warnings)] };
}
