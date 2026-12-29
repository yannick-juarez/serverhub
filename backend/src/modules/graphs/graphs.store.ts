import { newId } from '../storage/ids';
import { getDb } from '../storage/db';
import { environmentApps } from '../environments/environments.service';
import { forgetHistory, recordEvent } from '../history/history.service';
import { forgetPublication } from '../publications/publications.service';
import { forgetShares } from '../shares/shares.service';
import { definitionsByKind } from './graphs.catalog';

export class GraphError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

export type GraphNode = { id: string; kind: string; x: number; y: number; label?: string; config: Record<string, unknown> };
export type GraphEdge = { id: string; from: string; fromPin: string; to: string; toPin: string };
const ANNOTATION_COLORS = ['gray', 'blue', 'green', 'amber', 'red', 'violet'] as const;
const TEXT_SIZES = ['title', 'heading', 'body'] as const;
/** Documentation drawn on the canvas (zones, texts, notes); the engine never reads it. */
export type GraphAnnotation = {
  id: string; type: 'zone' | 'text' | 'note' | 'line'; x: number; y: number; width: number; height: number;
  color: (typeof ANNOTATION_COLORS)[number]; text: string;
  /** Zones only. */
  title?: string;
  /** Texts only. */
  size?: (typeof TEXT_SIZES)[number];
  /** Texts and notes: replace the look of their size. */
  fontSize?: number; bold?: boolean;
  /** Zones: which way their contents are arranged; detected by the editor when absent. */
  direction?: 'horizontal' | 'vertical';
  /** Lines only. `flip`: from the bottom left corner to the top right one. */
  stroke?: 'solid' | 'dashed'; thickness?: number; flip?: boolean;
};
export type GraphDocument = {
  nodes: GraphNode[]; edges: GraphEdge[]; annotations?: GraphAnnotation[];
  /** The editor arranges the graph again whenever it changes. */
  autoLayout?: boolean;
};
export type Graph = {
  id: string; name: string; description: string; icon: string; document: GraphDocument;
  created_by: string; created_at: string; updated_at: string;
};
export type GraphSummary = Omit<Graph, 'document'> & { nodeCount: number; outputs: string[] };

const MAX_NODES = 200;
const MAX_EDGES = 400;
const MAX_ANNOTATIONS = 200;
const MAX_ANNOTATION_SIZE = 50_000;
const MAX_DOCUMENT_BYTES = 512 * 1024;

let initializedDb: ReturnType<typeof getDb> | undefined;
export function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS graphs (
        id TEXT PRIMARY KEY,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'graph',
        document TEXT NOT NULL, created_by TEXT NOT NULL,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_graphs_environment ON graphs(environment_id);
      -- Records a graph output created in another app, so the next sync updates them instead of duplicating.
      CREATE TABLE IF NOT EXISTS graph_sync_links (
        graph_id TEXT NOT NULL REFERENCES graphs(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, external_key TEXT NOT NULL, target_id TEXT NOT NULL,
        PRIMARY KEY(graph_id, node_id, external_key)
      );
      -- One-time rewrites of saved graph documents, by name.
      CREATE TABLE IF NOT EXISTS graph_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
    `);
    if (!(connection.prepare('PRAGMA table_info(graphs)').all() as { name: string }[]).some((column) => column.name === 'run_scope')) {
      connection.exec('ALTER TABLE graphs ADD COLUMN run_scope TEXT');
    }
    migrateOnce(connection, 'orders-output-products', wireOrderCatalogs);
    migrateOnce(connection, 'orbits-model-in-series', modelsInSeries);
    initializedDb = connection;
  }
  return connection;
}

type Row = Omit<Graph, 'document'> & { document: string; run_scope?: string | null };

/** The apps a run may read (`apps`) and change (`writableApps`); `null` = all those of the environment. */
export type GraphScope = { apps: string[] | null; writableApps: string[] | null };
const both = (a: string[] | null, b: string[] | null): string[] | null => a === null ? b : b === null ? a : a.filter((id) => b.includes(id));

/**
 * What a saved graph may do by itself (triggers, schedules, live outputs): what its last editor could, within the apps
 * of the environment today. Otherwise someone refused an app would reach it through a graph.
 */
export function graphScope(environmentId: string, graphId: string): GraphScope {
  const row = db().prepare('SELECT run_scope FROM graphs WHERE environment_id = ? AND id = ?').get(environmentId, graphId) as { run_scope: string | null } | undefined;
  const environment = environmentApps(environmentId);
  const saved: GraphScope = row?.run_scope ? JSON.parse(row.run_scope) as GraphScope : { apps: null, writableApps: null };
  return { apps: both(environment, saved.apps), writableApps: both(environment, saved.writableApps) };
}
const storedScope = (scope?: GraphScope): string | null => scope && (scope.apps || scope.writableApps) ? JSON.stringify(scope) : null;

/** Runs `migrate` over every saved document the first time `name` is seen; a document it returns is saved. */
function migrateOnce(connection: ReturnType<typeof getDb>, name: string, migrate: (document: GraphDocument) => GraphDocument | null): void {
  if (connection.prepare('SELECT 1 FROM graph_migrations WHERE name = ?').get(name)) return;
  connection.transaction(() => {
    const update = connection.prepare('UPDATE graphs SET document = ? WHERE id = ?');
    for (const row of connection.prepare('SELECT id, document FROM graphs').all() as { id: string; document: string }[]) {
      const migrated = migrate(JSON.parse(row.document) as GraphDocument);
      if (migrated) update.run(JSON.stringify(migrated), row.id);
    }
    connection.prepare('INSERT INTO graph_migrations (name, applied_at) VALUES (?, ?)').run(name, new Date().toISOString());
  })();
}

const PRODUCT_NODES = ['shopify.products', 'prestashop.products'];
/**
 * The Orders app used to browse every products node of the graphs; it now reads the catalog plugged into an Orders
 * output. Each Orders output without one gets the graph's products node: the one reading the same store, else the only one.
 */
export function wireOrderCatalogs(document: GraphDocument): GraphDocument | null {
  const catalogs = document.nodes.filter((node) => PRODUCT_NODES.includes(node.kind));
  if (!catalogs.length) return null;
  const storeOf = (nodeId: string): string | undefined => {
    const seen = new Set<string>();
    for (let queue = [nodeId]; queue.length;) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = document.nodes.find((item) => item.id === id);
      if (node?.kind === 'source.shopify' || node?.kind === 'source.prestashop') return id;
      queue.push(...document.edges.filter((edge) => edge.to === id).map((edge) => edge.from));
    }
    return undefined;
  };
  const added: GraphEdge[] = [];
  for (const output of document.nodes.filter((node) => node.kind === 'output.orders')) {
    if (document.edges.some((edge) => edge.to === output.id && edge.toPin === 'products')) continue;
    const store = storeOf(output.id);
    const catalog = (store ? catalogs.find((node) => storeOf(node.id) === store) : undefined) ?? (catalogs.length === 1 ? catalogs[0] : undefined);
    if (!catalog) continue;
    let id = `${catalog.id}-catalog`.slice(0, 64);
    for (let index = 2; document.edges.some((edge) => edge.id === id) || added.some((edge) => edge.id === id); index++) id = `${catalog.id}-catalog-${index}`.slice(0, 64);
    added.push({ id, from: catalog.id, fromPin: 'ready', to: output.id, toPin: 'products' });
  }
  return added.length ? { ...document, edges: [...document.edges, ...added] } : null;
}
/** The first "3D model" nodes were wired beside an Orbits output: they become Attach 3D model nodes in front of it, without condition. */
export function modelsInSeries(document: GraphDocument): GraphDocument | null {
  if (!document.nodes.some((node) => node.kind === 'source.model')) return null;
  const models = new Set(document.nodes.filter((node) => node.kind === 'source.model').map((node) => node.id));
  const nodes = document.nodes.map((node) => models.has(node.id)
    ? { ...node, kind: 'orbits.model', config: { ...node.config, where: { match: 'all', conditions: [] } } } : { ...node });
  const wires = document.edges.filter((edge) => models.has(edge.from));
  let edges = document.edges.filter((edge) => !models.has(edge.from));
  const placed = new Set<string>();
  for (const wire of wires) {
    const output = nodes.find((node) => node.id === wire.to)!;
    let model = nodes.find((node) => node.id === wire.from)!;
    // One model may have fed several outputs: each gets its own node.
    if (placed.has(model.id)) { model = { ...model, id: `${model.id}-${output.id}`.slice(0, 64) }; nodes.push(model); }
    placed.add(model.id);
    model.x = output.x; model.y = output.y; output.x += 320;
    edges = edges.map((edge) => edge.to === output.id && edge.toPin === 'orbits' ? { ...edge, to: model.id } : edge);
    edges.push({ ...wire, from: model.id, fromPin: 'orbits', toPin: 'orbits' });
  }
  return { ...document, nodes, edges };
}

const fromRow = ({ run_scope: _scope, ...row }: Row): Graph => ({ ...row, document: JSON.parse(row.document) as GraphDocument });

function text(value: unknown, field: string, max: number, required = false): string {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new GraphError(`${field} is required (maximum ${max} characters).`);
  }
  return value.trim();
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Text kept as typed: line breaks and spaces around it are part of the layout. */
function annotationText(value: unknown, max: number): string {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > max) throw new GraphError(`An annotation holds at most ${max} characters.`);
  return value;
}

function parseAnnotations(value: unknown): GraphAnnotation[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ANNOTATIONS) throw new GraphError(`A graph holds at most ${MAX_ANNOTATIONS} annotations.`);
  const ids = new Set<string>();
  return value.map((item): GraphAnnotation => {
    const raw = (item ?? {}) as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !ID.test(raw.id) || ids.has(raw.id)) throw new GraphError('Every annotation needs a unique id.');
    ids.add(raw.id);
    if (raw.type !== 'zone' && raw.type !== 'text' && raw.type !== 'note' && raw.type !== 'line') throw new GraphError('Unknown annotation type.');
    const number = (key: 'x' | 'y' | 'width' | 'height') => {
      const amount = raw[key];
      if (typeof amount !== 'number' || !Number.isFinite(amount)) throw new GraphError('Every annotation needs a position and a size.');
      return Math.round(amount);
    };
    const [width, height] = [number('width'), number('height')];
    // A straight line has no height, or no width.
    const least = raw.type === 'line' ? 0 : 1;
    if (width < least || height < least || width > MAX_ANNOTATION_SIZE || height > MAX_ANNOTATION_SIZE) throw new GraphError('This annotation size is not allowed.');
    const between = (value: unknown, min: number, max: number) =>
      typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(max, Math.max(min, value))) : undefined;
    const fontSize = raw.type === 'text' || raw.type === 'note' ? between(raw.fontSize, 8, 160) : undefined;
    return {
      id: raw.id, type: raw.type, x: number('x'), y: number('y'), width, height,
      color: ANNOTATION_COLORS.find((color) => color === raw.color) ?? 'gray', text: annotationText(raw.text, 4000),
      ...(raw.type === 'zone' ? { title: annotationText(raw.title, 200) } : {}),
      ...(raw.type === 'zone' && (raw.direction === 'horizontal' || raw.direction === 'vertical') ? { direction: raw.direction } : {}),
      ...(raw.type === 'text' ? { size: TEXT_SIZES.find((size) => size === raw.size) ?? 'body' } : {}),
      ...(fontSize === undefined ? {} : { fontSize }),
      ...((raw.type === 'text' || raw.type === 'note') && typeof raw.bold === 'boolean' ? { bold: raw.bold } : {}),
      ...(raw.type === 'line' ? { stroke: raw.stroke === 'dashed' ? 'dashed' as const : 'solid' as const, thickness: between(raw.thickness, 1, 24) ?? 2, ...(raw.flip === true ? { flip: true } : {}) } : {}),
    };
  });
}

/** Validates the shape of a graph document; semantic problems (bad wiring, missing settings) are reported at run time. */
export function parseDocument(value: unknown): GraphDocument {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new GraphError('A graph document is required.');
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) throw new GraphError('A graph needs nodes and edges lists.');
  if (raw.nodes.length > MAX_NODES || raw.edges.length > MAX_EDGES) throw new GraphError(`A graph holds at most ${MAX_NODES} nodes and ${MAX_EDGES} wires.`);
  if (JSON.stringify(value).length > MAX_DOCUMENT_BYTES) throw new GraphError('This graph is too large.');
  const ids = new Set<string>();
  const nodes = raw.nodes.map((item): GraphNode => {
    const node = (item ?? {}) as Record<string, unknown>;
    if (typeof node.id !== 'string' || !ID.test(node.id) || ids.has(node.id)) throw new GraphError('Every node needs a unique id.');
    ids.add(node.id);
    if (typeof node.kind !== 'string' || !definitionsByKind.has(node.kind)) throw new GraphError(`Unknown node kind: ${String(node.kind)}.`);
    if (typeof node.x !== 'number' || typeof node.y !== 'number' || !Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      throw new GraphError('Every node needs a position.');
    }
    const config = node.config ?? {};
    if (typeof config !== 'object' || Array.isArray(config)) throw new GraphError('Node settings must be an object.');
    return {
      id: node.id, kind: node.kind, x: Math.round(node.x), y: Math.round(node.y),
      ...(node.label === undefined ? {} : { label: text(node.label, 'Node label', 120) }),
      config: config as Record<string, unknown>,
    };
  });
  const edgeIds = new Set<string>();
  const occupied = new Set<string>();
  const edges = raw.edges.map((item): GraphEdge => {
    const edge = (item ?? {}) as Record<string, unknown>;
    for (const key of ['id', 'from', 'fromPin', 'to', 'toPin'] as const) {
      if (typeof edge[key] !== 'string' || !ID.test(edge[key] as string)) throw new GraphError('Every wire needs an id and two pins.');
    }
    const parsed = edge as unknown as GraphEdge;
    if (edgeIds.has(parsed.id)) throw new GraphError('Wire ids must be unique.');
    edgeIds.add(parsed.id);
    if (!ids.has(parsed.from) || !ids.has(parsed.to)) throw new GraphError('A wire points to a missing node.');
    const target = `${parsed.to}:${parsed.toPin}`;
    if (occupied.has(target)) throw new GraphError('An input accepts a single wire.');
    occupied.add(target);
    return { id: parsed.id, from: parsed.from, fromPin: parsed.fromPin, to: parsed.to, toPin: parsed.toPin };
  });
  const annotations = parseAnnotations(raw.annotations);
  return { nodes, edges, ...(annotations.length ? { annotations } : {}), ...(raw.autoLayout === true ? { autoLayout: true } : {}) };
}

function summary(graph: Graph): GraphSummary {
  const { document, ...rest } = graph;
  return {
    ...rest, nodeCount: document.nodes.length,
    // Automations count as Tasks: what they produce are changes there.
    outputs: [...new Set(document.nodes.flatMap((node) => node.kind.startsWith('output.') ? [node.kind.slice(7)] : node.kind.startsWith('tasks.on-') ? ['tasks'] : []))],
  };
}

export function listGraphs(environmentId: string): GraphSummary[] {
  return (db().prepare('SELECT * FROM graphs WHERE environment_id = ? ORDER BY updated_at DESC').all(environmentId) as Row[])
    .map((row) => summary(fromRow(row)));
}

export function getGraph(environmentId: string, id: string): Graph {
  const row = db().prepare('SELECT * FROM graphs WHERE environment_id = ? AND id = ?').get(environmentId, id) as Row | undefined;
  if (!row) throw new GraphError('Graph not found.', 404);
  return fromRow(row);
}

export function createGraph(environmentId: string, owner: string, body: unknown, scope?: GraphScope): Graph {
  const value = (body ?? {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const graph: Graph = {
    id: newId(), name: text(value.name, 'Name', 120, true), description: text(value.description, 'Description', 1000),
    icon: text(value.icon, 'Icon', 40) || 'graph',
    document: value.document === undefined ? { nodes: [], edges: [] } : parseDocument(value.document),
    created_by: owner, created_at: now, updated_at: now,
  };
  db().prepare(`INSERT INTO graphs (id, environment_id, name, description, icon, document, run_scope, created_by, created_at, updated_at)
    VALUES (@id, @environmentId, @name, @description, @icon, @document, @scope, @created_by, @created_at, @updated_at)`)
    .run({ ...graph, environmentId, document: JSON.stringify(graph.document), scope: storedScope(scope) });
  recordEvent({ kind: 'graph', id: graph.id, environmentId }, owner, 'created');
  return graph;
}

/** Updates a graph; `expectedUpdatedAt`, when given, rejects edits based on a stale copy. A new document runs with the `scope` of its editor. `by`: who changes it, for its history. */
export function updateGraph(environmentId: string, id: string, body: unknown, scope?: GraphScope, by?: string): Graph {
  const previous = getGraph(environmentId, id);
  const value = (body ?? {}) as Record<string, unknown>;
  if (value.expectedUpdatedAt !== undefined && value.expectedUpdatedAt !== previous.updated_at) {
    throw new GraphError('This graph was changed elsewhere; reload it before saving.', 409);
  }
  const updated: Graph = {
    ...previous,
    ...(value.name === undefined ? {} : { name: text(value.name, 'Name', 120, true) }),
    ...(value.description === undefined ? {} : { description: text(value.description, 'Description', 1000) }),
    ...(value.icon === undefined ? {} : { icon: text(value.icon, 'Icon', 40) || 'graph' }),
    ...(value.document === undefined ? {} : { document: parseDocument(value.document) }),
    updated_at: new Date(Math.max(Date.now(), Date.parse(previous.updated_at) + 1)).toISOString(),
  };
  db().prepare(`UPDATE graphs SET name = @name, description = @description, icon = @icon, document = @document, updated_at = @updated_at
    WHERE id = @id AND environment_id = @environmentId`).run({ ...updated, environmentId, document: JSON.stringify(updated.document) });
  if (scope && value.document !== undefined) db().prepare('UPDATE graphs SET run_scope = ? WHERE id = ?').run(storedScope(scope), id);
  if (by) {
    const file = { kind: 'graph' as const, id, environmentId };
    if (updated.name !== previous.name) recordEvent(file, by, 'renamed', { from: previous.name, to: updated.name });
    if (updated.description !== previous.description || updated.icon !== previous.icon || JSON.stringify(updated.document) !== JSON.stringify(previous.document)) recordEvent(file, by, 'edited');
  }
  return updated;
}

export function deleteGraph(environmentId: string, id: string): void {
  getGraph(environmentId, id);
  db().prepare('DELETE FROM graphs WHERE id = ? AND environment_id = ?').run(id, environmentId);
  forgetShares('graph', id);
  forgetPublication('graph', id);
  forgetHistory('graph', id);
}

export function setGraphOwner(environmentId: string, id: string, username: string): void {
  db().prepare('UPDATE graphs SET created_by = ? WHERE id = ? AND environment_id = ?').run(username, id, environmentId);
}

export function syncLinks(graphId: string, nodeId: string): Map<string, string> {
  const rows = db().prepare('SELECT external_key AS key, target_id AS target FROM graph_sync_links WHERE graph_id = ? AND node_id = ?')
    .all(graphId, nodeId) as { key: string; target: string }[];
  return new Map(rows.map((row) => [row.key, row.target]));
}

export function saveSyncLink(graphId: string, nodeId: string, key: string, targetId: string): void {
  db().prepare(`INSERT INTO graph_sync_links (graph_id, node_id, external_key, target_id) VALUES (?, ?, ?, ?)
    ON CONFLICT(graph_id, node_id, external_key) DO UPDATE SET target_id = excluded.target_id`).run(graphId, nodeId, key, targetId);
}
