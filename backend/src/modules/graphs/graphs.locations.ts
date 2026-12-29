import { runGraph, type Row, type RunContext } from './graphs.engine';
import { getGraph, GraphError, type GraphNode } from './graphs.store';
import { configValue } from './graphs.catalog';
import { modelLinks } from './graphs.models';
import { pageOrbits, type OrbitPageOptions } from './graphs.orbits';

type LocationData = { rows: Row[]; warnings: string[] };
type PageOptions = { offset: number; limit: number; bounds?: number[]; search?: string };
const cache = new Map<string, { expires: number; data: Promise<LocationData> }>();
const CACHE_MS = 30_000;
const CACHE_SIZE = 16;
/** The objects last sent to Globe, kept a little longer than the cache: opening one of them does not ask their source again. */
const recent = new Map<string, { at: number; rows: Row[] }>();
const RECENT_MS = 10 * 60_000;
const RECENT_SIZE = 8;
const outputKey = (context: RunContext, graph: { id: string; updated_at: string }, nodeId: string) =>
  JSON.stringify([context.environmentId, context.apps, graph.id, graph.updated_at, nodeId, context.search ?? null]);
/** How Globe names an object (orbitRowKey in globe/orbits.ts). */
export const objectKey = (row: Row): string => String(row.key || row.noradId || row.name || '');
export function recentRow(context: RunContext, graph: { id: string; updated_at: string }, nodeId: string, key: string): Row | undefined {
  const known = recent.get(outputKey(context, graph, nodeId));
  return known && Date.now() - known.at < RECENT_MS ? known.rows.find((row) => objectKey(row) === key) : undefined;
}

export type LocationImageStyle = {
  shape: 'card' | 'square' | 'circle'; size: 'small' | 'medium' | 'large'; caption: 'none' | 'below' | 'hover'; withoutImage: 'point' | 'hide';
};

/** How Globe draws a Locations output as images; null for points. */
export function locationImageStyle(node: Pick<GraphNode, 'kind' | 'config'>): LocationImageStyle | null {
  if (configValue(node, 'display') !== 'images') return null;
  const choice = <T extends string>(key: string, values: readonly T[], fallback: T): T => {
    const value = configValue(node, key) as T;
    return values.includes(value) ? value : fallback;
  };
  return {
    shape: choice('shape', ['card', 'square', 'circle'], 'card'), size: choice('size', ['small', 'medium', 'large'], 'medium'),
    caption: choice('caption', ['none', 'below', 'hover'], 'below'), withoutImage: choice('withoutImage', ['point', 'hide'], 'point'),
  };
}

export function locationPageOptions(query: Record<string, unknown>): PageOptions {
  const integer = (key: string, fallback: number, max: number): number => {
    const raw = query[key];
    if (raw === undefined) return fallback;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw new GraphError(`Invalid ${key}.`);
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value > max || (key === 'limit' && value === 0)) throw new GraphError(`Invalid ${key}.`);
    return value;
  };
  let bounds: number[] | undefined;
  if (query.bounds !== undefined) {
    if (typeof query.bounds !== 'string') throw new GraphError('Invalid location bounds.');
    const parts = query.bounds.split(',');
    bounds = parts.map(Number);
    const [west, south, east, north] = bounds;
    if (parts.length !== 4 || parts.some((part) => !part.trim()) || bounds.some((value) => !Number.isFinite(value))
      || Math.abs(west) > 180 || Math.abs(east) > 180 || Math.abs(south) > 90 || Math.abs(north) > 90 || south > north) {
      throw new GraphError('Invalid location bounds.');
    }
  }
  if (query.search !== undefined && (typeof query.search !== 'string' || query.search.length > 200)) throw new GraphError('Invalid location search.');
  // Pages slice rows already in memory: the offset only has to stay within the largest row set (1,000,000).
  return { offset: integer('offset', 0, 1_000_000), limit: integer('limit', 200, 1000), bounds,
    search: typeof query.search === 'string' ? query.search.trim().toLocaleLowerCase() : undefined };
}

export function pageLocations(data: LocationData, options: PageOptions) {
  const bounds = options.bounds;
  const rows = bounds ? data.rows.filter((row) => {
    const [west, south, east, north] = bounds;
    return typeof row.latitude === 'number' && typeof row.longitude === 'number'
      && row.latitude >= south && row.latitude <= north
      && (west <= east ? row.longitude >= west && row.longitude <= east : row.longitude >= west || row.longitude <= east);
  }) : data.rows;
  const search = options.search;
  const matches = search ? rows.filter((row) =>
    ['label', 'description', 'category', 'latitude', 'longitude'].some((key) =>
      String(row[key] ?? '').toLocaleLowerCase().includes(search))) : rows;
  const page = matches.slice(options.offset, options.offset + options.limit);
  return { rows: page, total: matches.length, nextOffset: options.offset + page.length < matches.length ? options.offset + page.length : null, warnings: data.warnings };
}

export async function locationPage(context: RunContext, graphId: string, nodeId: string, options: PageOptions) {
  return pageLocations(await liveOutput(context, graphId, nodeId, 'locations'), options);
}

export async function orbitPage(context: RunContext, graphId: string, nodeId: string, options: OrbitPageOptions) {
  const page = pageOrbits(await liveOutput(context, graphId, nodeId, 'orbits'), options);
  return { ...page, models: modelLinks(context.environmentId, page.rows) };
}

/**
 * Every row a Locations, Orbits, Moving objects or Trajectories output receives, with the warnings of the whole graph. Runs are shared for 30 seconds
 * by default (16 outputs or searches at most): Globe asks for many pages of the same output; a graph edit starts a new run.
 */
export async function liveOutput(context: RunContext, graphId: string, nodeId: string, type: 'locations' | 'orbits' | 'tracks' | 'trajectories', cacheMs = CACHE_MS): Promise<LocationData> {
  const label = { locations: 'Locations', orbits: 'Orbits', tracks: 'Moving objects', trajectories: 'Trajectories' }[type];
  const graph = getGraph(context.environmentId, graphId);
  if (!graph.document.nodes.some((node) => node.id === nodeId && node.kind === `output.${type}`)) {
    throw new GraphError(`${label} output not found.`, 404);
  }
  const key = outputKey(context, graph, nodeId);
  const now = Date.now();
  for (const [entry, value] of cache) if (value.expires <= now) cache.delete(entry);
  let cached = cache.get(key);
  if (!cached) {
    const data = (async (): Promise<LocationData> => {
      const result = await runGraph(graph.document, context, nodeId);
      if (result.nodes[nodeId]?.status !== 'ok') {
        const error = Object.values(result.nodes).find((node) => node.status === 'error');
        throw new GraphError(error?.error ?? result.nodes[nodeId]?.error ?? `${label} output did not run.`, 422);
      }
      const value = result.values.get(nodeId);
      if (!value || value.type !== type) throw new GraphError(`This output received no ${type}.`, 422);
      if (type === 'tracks' || type === 'orbits') {
        recent.delete(key);
        recent.set(key, { at: Date.now(), rows: value.rows });
        for (const [entry, { at }] of recent) if (recent.size > RECENT_SIZE || Date.now() - at > RECENT_MS) recent.delete(entry);
      }
      return { rows: value.rows, warnings: Object.values(result.nodes).flatMap((node) => node.warnings ?? []) };
    })();
    while (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
    cached = { expires: now + cacheMs, data };
    cache.set(key, cached);
    const entry = cached;
    void data.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  }
  return cached.data;
}
