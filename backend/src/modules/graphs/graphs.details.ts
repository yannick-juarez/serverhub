/**
 * "On details": the part of a graph that runs only when someone opens an object in Globe, for that object alone (its
 * photo, its registration record…). The row Globe already shows stands in for the Bind node, so neither the source of
 * the objects nor anything else upstream is asked again.
 */
import { asText, NodeError, runGraph, type Row, type RowSet, type RunContext } from './graphs.engine';
import { configValue } from './graphs.catalog';
import { liveOutput, objectKey, recentRow } from './graphs.locations';
import type { TrailPoint } from './graphs.tracks';
import type { PathPoint } from './graphs.trajectories';
import { getGraph, GraphError, type GraphDocument, type GraphNode } from './graphs.store';

/** Objects Globe opens the details of, and the node that makes them. */
const OBJECTS = { orbits: 'bind.orbit', tracks: 'bind.track' } as const;
export type ObjectType = keyof typeof OBJECTS;
const isObjects = (type: string): type is ObjectType => Object.hasOwn(OBJECTS, type);

export type DetailItem = { image: string; title: string; description: string; url: string; credit: string; facts: { label: string; value: string }[]; /** Where the object went, drawn on the globe. */ path: TrailPoint[]; /** Where it is going: latitude, longitude. */ to: [number, number] | null };
export const DETAIL_COLUMNS = ['image', 'title', 'description', 'url', 'credit', 'facts', 'path', 'to'];
/** Several photos of one object can be browsed. */
export const MAX_DETAILS = 10;

/** The object opened in Globe; in the editor, one of the objects as an example. */
export function detailRows(node: GraphNode, input: RowSet, opened: boolean): Row[] {
  if (!isObjects(input.type)) throw new NodeError('Connect the objects themselves: the output of Bind → Moving object or Bind → Orbit.');
  if (opened || !input.rows.length) return input.rows.slice(0, 1);
  const example = asText(configValue(node, 'example')).trim().toLowerCase();
  if (!example) return input.rows.slice(0, 1);
  const found = input.rows.find((row) => ['key', 'label', 'name', 'reference', 'noradId'].some((column) => asText(row[column]).trim().toLowerCase() === example));
  if (!found) throw new NodeError(`No object is called “${example}” right now: choose another example, or none.`);
  return [found];
}

/** `registered_owner`, `address.city` and `modelScale` read as "Registered owner", "City" and "Model scale". */
export function factLabel(column: string): string {
  const words = (column.split('.').pop() ?? column).replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export function factsOf(columns: unknown, row: Row): DetailItem['facts'] {
  const listed = (Array.isArray(columns) ? columns : []).filter((column): column is string => typeof column === 'string').slice(0, 30);
  const labels = listed.map(factLabel);
  // `origin.name` and `destination.name` would both read "Name": they keep their whole path.
  return listed.map((column, index) => ({ label: labels.filter((label) => label === labels[index]).length > 1 ? factLabel(column.replaceAll('.', ' ')) : labels[index], value: asText(row[column]).trim().slice(0, 500) })).filter((fact) => fact.value);
}

/** A trajectory plugged into a Details output: its path, and what it says of the trip so far. */
export function pathDetails(rows: Row[]): DetailItem[] {
  return rows.slice(0, 1).map((row) => {
    const start = Date.parse(asText(row.start)) || 0;
    const minutes = Math.round(Number(row.durationSeconds) / 60);
    const facts = [
      ...(start ? [{ label: 'Followed since', value: `${new Date(start).toISOString().slice(0, 16).replace('T', ' ')} UTC` }] : []),
      { label: 'Duration', value: minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` },
      { label: 'Distance', value: `${Math.round(Number(row.distanceKm)).toLocaleString('en')} km` },
      { label: 'Highest', value: `${Math.round(Number(row.maxAltitudeM)).toLocaleString('en')} m` },
    ];
    return { image: '', title: '', description: asText(row.description), url: '', credit: '', facts,
      path: (row.path as PathPoint[]).map(([seconds, latitude, longitude, altitude]): TrailPoint => [start + seconds * 1000, latitude, longitude, altitude]), to: null };
  });
}

/** A destination both of whose coordinates are known. */
export function destinationOf(latitude: string, longitude: string): DetailItem['to'] {
  if (!latitude || !longitude) return null;
  const [north, east] = [Number(latitude), Number(longitude)];
  return Math.abs(north) <= 90 && Math.abs(east) <= 180 ? [north, east] : null;
}

function upstreamOf(document: GraphDocument, id: string): Set<string> {
  const seen = new Set([id]);
  for (const queue = [id]; queue.length;) {
    const current = queue.shift()!;
    for (const edge of document.edges) if (edge.to === current && !seen.has(edge.from)) { seen.add(edge.from); queue.push(edge.from); }
  }
  return seen;
}

/** The Details outputs describing the objects of an output: those whose On details node starts from the same Bind node. */
export function detailsOf(document: GraphDocument, outputId: string): { node: GraphNode; binds: string[] }[] {
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const type = byId.get(outputId)?.kind.replace(/^output\./, '') ?? '';
  if (!isObjects(type)) return [];
  const own = upstreamOf(document, outputId);
  return document.nodes.filter((node) => node.kind === 'output.details').flatMap((node) => {
    const capabilities = [...upstreamOf(document, node.id)].filter((id) => byId.get(id)?.kind === 'input.details');
    const binds = [...new Set(capabilities.flatMap((id) => [...upstreamOf(document, id)]))].filter((id) => own.has(id) && byId.get(id)?.kind === OBJECTS[type]);
    return binds.length ? [{ node, binds }] : [];
  });
}

export async function objectDetails(context: RunContext, graphId: string, nodeId: string, key: string, section?: string) {
  const graph = getGraph(context.environmentId, graphId);
  const type = graph.document.nodes.find((node) => node.id === nodeId)?.kind.replace(/^output\./, '') ?? '';
  if (!isObjects(type)) throw new GraphError('This output has no objects to open.', 404);
  const outputs = detailsOf(graph.document, nodeId).filter(({ node }) => !section || node.id === section);
  if (!outputs.length) return { sections: [] };
  const row = recentRow(context, graph, nodeId, key) ?? (await liveOutput(context, graphId, nodeId, type)).rows.find((item) => objectKey(item) === key);
  if (!row) throw new GraphError('This object is no longer in the graph\'s output.', 404);
  const object: RowSet = { type, columns: Object.keys(row), rows: [row] };
  const sections = await Promise.all(outputs.map(async ({ node, binds }) => {
    const result = await runGraph(graph.document, { ...context, details: true }, node.id, { given: new Map(binds.map((id) => [id, object])) });
    const value = result.values.get(node.id);
    const failed = Object.values(result.nodes).find((item) => item.status === 'error');
    const items = value && 'rows' in value ? value.rows as DetailItem[] : [];
    return {
      id: node.id, name: node.label?.trim() ?? '', items,
      ...(result.nodes[node.id]?.status === 'ok' ? {} : { error: failed?.error ?? result.nodes[node.id]?.error ?? 'The details did not run.' }),
      empty: asText(configValue(node, 'empty')).trim(),
    };
  }));
  return { sections };
}
