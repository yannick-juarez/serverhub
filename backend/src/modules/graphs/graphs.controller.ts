import type { Request, Response } from 'express';
import { canSet, environmentIdOf } from '../../middleware/environment';
import { appLevel, appScope, levelAllows, type AppLevel } from '../environments/permissions';
import { enterAsGuest, graphRoles, graphsShowing, guestGraphs, outputScope, requestScope, requireGraphRole, visibleGraphs } from './graphs.access';
import { boardAutomations, openBoardGraph, setAutomationActive } from './graphs.automations';
import { configValue, nodeDefinitions, schemas } from './graphs.catalog';
import { clearGraphHttpCache, quoteIdentifier, runGraph, topologicalOrder, type RunContext, type RunOptions } from './graphs.engine';
import { readWhere, rowMatches } from '../assets/assets.bindings';
import { applyOutput, orderFromRecord } from './graphs.sinks';
import { liveOrder, type Order } from '../orders/orders.service';
import { productsFromRows } from './graphs.products';
import { currencyCode } from '../orders/orders.normalize';
import { parseFileAction, runFileAction } from './graphs.fileActions';
import * as store from './graphs.store';
import { getSourceExplorer, runReadOnlySql } from '../database/database.service';
import { requireDbConnection } from '../connections/connections.service';
import { liveOutput, locationImageStyle, locationPage, locationPageOptions, orbitPage } from './graphs.locations';
import { searchOf } from './graphs.search';
import { searchQuery, trackOutput } from './graphs.tracks';
import { detailsOf, objectDetails } from './graphs.details';
import { trajectoryOutput } from './graphs.trajectories';
import { layerOutput } from './graphs.layers';
import { orbitPageOptions } from './graphs.orbits';
import { hideModels, keepModels, savedDocument, type AgentTest } from './graphs.agents';
import { recordEvent } from '../history/history.service';
import { loopState, resetLoop } from './graphs.loops';
import { executeGraph, graphRuns, stopGraph } from './graphs.runs';
import { applyOverrides, hideRecord, isLiveRecordOutput, isWritableOutput, listOverrides, resetOverrides, saveOverride } from './graphs.overrides';

function requireTasks(req: Request, level: AppLevel = 'read'): void {
  if (!levelAllows(appLevel(req.environment!, 'tasks'), level)) throw new store.GraphError('Your access to Tasks does not allow this.', 403);
}
/** Who looks after the Sources of the environment, AI agents included. */
const canManage = (req: Request): boolean => canSet(req, 'sources');
/** The model an administrator chose for an agent node is not shown to members, nor theirs to change. */
const shown = (req: Request, graph: store.Graph) => ({
  ...graph, ...(canManage(req) ? {} : { document: hideModels(graph.document) }), access: req.guestGraph ? 'viewer' : graphRoles(req).roleOf(graph.id, graph.created_by),
});
function guarded(req: Request, body: unknown, graphId?: string): unknown {
  const document = (body as { document?: unknown } | undefined)?.document;
  if (canManage(req) || document === undefined) return body;
  return { ...(body as object), document: keepModels(store.parseDocument(document), savedDocument(environmentIdOf(req), graphId)) };
}
function context(req: Request): RunContext {
  return { environmentId: environmentIdOf(req), ...requestScope(req), username: req.user?.username, canManage: canManage(req) };
}
const outputContext = (req: Request): RunContext => ({ ...context(req), ...outputScope(req) });
/** What a save lets the graph do by itself: the rights of the editor, whatever the apps of the environment become. */
const savedScope = (req: Request): store.GraphScope => appScope({ apps: null, permissions: req.environment!.permissions });
/** The document to preview. Whoever only reads the graph runs it as it was saved: another document could read any source. */
function previewed(req: Request, raw: unknown, graphId: unknown): store.GraphDocument {
  if (typeof graphId === 'string' && enterAsGuest(req, graphId)) return store.getGraph(environmentIdOf(req), graphId).document;
  const role = typeof graphId === 'string' && graphId ? requireGraphRole(req, graphId, 'viewer') : null;
  if (appLevel(req.environment!, 'graph') !== 'write' || role === 'viewer') {
    if (typeof graphId !== 'string') throw new store.GraphError('You have read-only access to graphs.', 403);
    return store.getGraph(environmentIdOf(req), graphId).document;
  }
  const document = store.parseDocument(raw);
  return canManage(req) ? document : keepModels(document, savedDocument(environmentIdOf(req), graphId));
}

export function catalog(_req: Request, res: Response): void {
  res.json({ success: true, data: { nodes: nodeDefinitions, schemas } });
}
export function list(req: Request, res: Response): void {
  res.json({ success: true, data: [...visibleGraphs(req), ...guestGraphs(req)] });
}
export function get(req: Request, res: Response): void {
  res.json({ success: true, data: shown(req, store.getGraph(environmentIdOf(req), req.params.id)) });
}
/** Triggers applying to a board, with their last run, for the settings of Tasks. */
export function taskAutomations(req: Request, res: Response): void {
  requireTasks(req);
  const shared = new Set(visibleGraphs(req).map((graph) => graph.id));
  res.json({ success: true, data: boardAutomations(environmentIdOf(req), String(req.query.board ?? '')).filter((item) => shared.has(item.graphId)) });
}
export function setTaskAutomation(req: Request, res: Response): void {
  requireTasks(req, 'write');
  requireGraphRole(req, req.params.graphId, 'editor');
  setAutomationActive(environmentIdOf(req), req.params.graphId, req.params.nodeId, (req.body as { active?: unknown } | undefined)?.active, req.user?.username);
  res.json({ success: true, message: 'Automation updated' });
}
/** Opens a board of Tasks in Graph: gives its graph, created the first time. */
export function openTaskBoard(req: Request, res: Response): void {
  requireTasks(req);
  const opened = openBoardGraph(environmentIdOf(req), req.user?.username ?? 'unknown', req.params.boardId, savedScope(req), new Set(visibleGraphs(req).map((graph) => graph.id)));
  res.json({ success: true, data: opened });
}
export function create(req: Request, res: Response): void {
  res.status(201).json({ success: true, data: shown(req, store.createGraph(environmentIdOf(req), req.user?.username ?? 'unknown', guarded(req, req.body), savedScope(req))) });
}
export function update(req: Request, res: Response): void {
  res.json({ success: true, data: shown(req, store.updateGraph(environmentIdOf(req), req.params.id, guarded(req, req.body, req.params.id), savedScope(req), req.user?.username)) });
}
export function remove(req: Request, res: Response): void {
  store.deleteGraph(environmentIdOf(req), req.params.id);
  res.json({ success: true, message: 'Graph deleted' });
}

/**
 * Runs an unsaved document, so the editor previews every change before saving. With `Accept: text/event-stream` the
 * progress is streamed: per node `start` { id }, `progress` { id, fraction } (measurable loads) and `result` { id, result }, then `done` { durationMs } (or `error`).
 */
export async function run(req: Request, res: Response): Promise<void> {
  const { document: raw, graphId } = (req.body ?? {}) as { document?: unknown; graphId?: unknown };
  const document = previewed(req, raw, graphId);
  if (req.headers.accept?.includes('text/event-stream')) return streamRun(req, res, document);
  const { values: _values, pins: _pins, ...result } = await runGraph(document, { ...context(req), editor: true });
  void _values; void _pins;
  res.json({ success: true, data: result });
}

type Progress = Required<Pick<RunOptions, 'onStart' | 'onProgress' | 'onResult'>>;
/** Streams a run to the page; `work` gives what comes with `done`. */
async function stream(res: Response, work: (progress: Progress) => Promise<unknown>): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const send = (event: string, data: unknown) => { if (!res.writableEnded && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  // An agent may take minutes: proxies close a silent connection.
  const alive = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(': alive\n\n'); }, 15_000);
  try {
    send('done', await work({
      onStart: (id) => send('start', { id }),
      onProgress: (id, fraction) => send('progress', { id, fraction }),
      onResult: (id, result) => send('result', { id, result }),
    }));
  } catch (error) {
    if (!(error instanceof store.GraphError)) console.error('[graphs] run failed', error);
    send('error', { error: error instanceof store.GraphError ? error.message : 'The run failed.' });
  } finally { clearInterval(alive); }
  res.end();
}

async function streamRun(req: Request, res: Response, document: store.GraphDocument): Promise<void> {
  topologicalOrder(document); // A loop is refused with a plain error, before the stream opens.
  // The editor starts a new run on every change: the one it leaves stops at its next node.
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  await stream(res, async (progress) => {
    const { durationMs } = await runGraph(document, { ...context(req), editor: true }, undefined, { ...progress, signal: abort.signal });
    return { durationMs };
  });
}

/** Runs the saved graph for real, streamed like a preview. It goes on if the page is closed: `/execute/stop` stops it. */
export async function execute(req: Request, res: Response): Promise<void> {
  const environmentId = environmentIdOf(req);
  store.getGraph(environmentId, req.params.id);
  if (graphRuns(environmentId, req.params.id).running) throw new store.GraphError('This graph is already running for real.', 409);
  recordEvent({ kind: 'graph', id: req.params.id, environmentId }, req.user?.username ?? 'unknown', 'ran');
  await stream(res, async (progress) => {
    const { durationMs, loops, stopped } = await executeGraph({ ...context(req), username: req.user?.username ?? 'unknown' }, req.params.id, progress);
    return { durationMs, loops, stopped };
  });
}
export function stopExecution(req: Request, res: Response): void {
  res.json({ success: true, data: { stopped: stopGraph(environmentIdOf(req), req.params.id) } });
}
export function runs(req: Request, res: Response): void {
  res.json({ success: true, data: graphRuns(environmentIdOf(req), req.params.id) });
}
export function loop(req: Request, res: Response): void {
  res.json({ success: true, data: loopState(environmentIdOf(req), req.params.id, req.params.nodeId) });
}
/** Forgets the rows a loop handled, all or (`failed: true`) only those that failed: its next run takes them again. */
export function forgetLoop(req: Request, res: Response): void {
  const failedOnly = (req.body as { failed?: unknown } | undefined)?.failed === true;
  res.json({ success: true, data: { reset: resetLoop(environmentIdOf(req), req.params.id, req.params.nodeId, failedOnly) } });
}

/** Asks the agent of one node, for the first row it receives: `{ document, nodeId, graphId? }`. */
export async function testAgent(req: Request, res: Response): Promise<void> {
  const { document: raw, nodeId, graphId } = (req.body ?? {}) as { document?: unknown; nodeId?: unknown; graphId?: unknown };
  if (typeof graphId === 'string' && enterAsGuest(req, graphId)) throw new store.GraphError('This graph belongs to another environment: its agents are not asked from here.', 403);
  const document = previewed(req, raw, graphId);
  const node = document.nodes.find((item) => item.id === nodeId && item.kind === 'agent.prompt');
  if (!node) throw new store.GraphError('Agent node not found.', 404);
  const test: AgentTest = { nodeId: node.id };
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  const result = await runGraph(document, { ...context(req), editor: true, agentTest: test }, node.id, { signal: abort.signal });
  if (!test.done) {
    const upstream = Object.values(result.nodes).find((item) => item.status === 'error');
    throw new store.GraphError(upstream?.error ?? result.nodes[node.id]?.error ?? 'No row reaches this node: there is nothing to ask.', 422);
  }
  res.json({ success: true, data: test.done });
}

export async function clearCache(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as { kind?: unknown; config?: unknown; action?: unknown };
  if (body.kind !== 'source.http' && body.kind !== 'source.remote-file') {
    throw new store.GraphError('This node has no HTTP cache.');
  }
  if (!body.config || typeof body.config !== 'object' || Array.isArray(body.config)) {
    throw new store.GraphError('Cache configuration is required.');
  }
  const action = body.action === 'refresh' ? 'refresh' : 'delete';
  await clearGraphHttpCache(body.kind, body.config as Record<string, unknown>, action);
  res.json({ success: true, message: action === 'refresh' ? 'Refresh requested' : 'Cache deleted' });
}

/** Full rows of one node (up to the engine's row cap), e.g. for a CSV export. */
export async function exportNode(req: Request, res: Response): Promise<void> {
  const body = (req.body ?? {}) as { document?: unknown; nodeId?: unknown; graphId?: unknown };
  const document = previewed(req, body.document, body.graphId);
  if (typeof body.nodeId !== 'string' || !document.nodes.some((node) => node.id === body.nodeId)) {
    throw new store.GraphError('Choose a node to export.');
  }
  const result = await runGraph(document, context(req), body.nodeId);
  const status = result.nodes[body.nodeId];
  if (status?.status !== 'ok') throw new store.GraphError(status?.error ?? 'This node did not run.');
  const value = result.values.get(body.nodeId);
  if (!value || !('rows' in value)) throw new store.GraphError('This node produces no rows.');
  res.json({ success: true, data: { type: value.type, columns: value.columns, rows: value.rows } });
}

export async function apply(req: Request, res: Response): Promise<void> {
  const result = await applyOutput({ ...context(req), owner: req.user?.username ?? 'unknown' }, req.params.id, req.params.nodeId);
  res.json({ success: true, data: result });
}

/** Deletes, moves or copies the original files a node lists, once the user confirmed how many. */
export async function fileAction(req: Request, res: Response): Promise<void> {
  const result = await runFileAction(context(req), req.params.id, req.params.nodeId, parseFileAction(req.body));
  res.json({ success: true, data: result });
}

/** Tables and views of a connection, for the Table node's picker (`schema.table` outside PostgreSQL's public schema). */
export async function tables(req: Request, res: Response): Promise<void> {
  const connectionId = typeof req.query.connectionId === 'string' ? req.query.connectionId : '';
  if (!connectionId) throw new store.GraphError('connectionId is required.');
  const wanted = typeof req.query.database === 'string' ? req.query.database.trim() : '';
  const { databases } = await getSourceExplorer(connectionId, environmentIdOf(req));
  const database = databases.find((item) => item.name === wanted) ?? (wanted ? undefined : databases.find((item) => item.tables.length) ?? databases[0]);
  res.json({ success: true, data: (database?.tables ?? []).map((table) => ({
    name: table.schema && table.schema !== 'public' ? `${table.schema}.${table.name}` : table.name, type: table.type,
  })) });
}

/** The columns of a table or view, as the Table node reads them (an empty read-only SELECT). */
export async function tableColumns(req: Request, res: Response): Promise<void> {
  const connectionId = typeof req.query.connectionId === 'string' ? req.query.connectionId : '';
  const table = typeof req.query.table === 'string' ? req.query.table.trim() : '';
  if (!connectionId || !table) throw new store.GraphError('connectionId and table are required.');
  const database = typeof req.query.database === 'string' && req.query.database.trim() ? req.query.database.trim() : undefined;
  const environmentId = environmentIdOf(req);
  const connection = await requireDbConnection(connectionId, environmentId);
  let sql: string;
  try { sql = `SELECT * FROM ${quoteIdentifier(connection.engine, table)} LIMIT 0`; } catch (error) { throw new store.GraphError((error as Error).message); }
  const result = await runReadOnlySql({ dbId: connectionId, environmentId, database, sql })
    .catch((error: Error) => { throw new store.GraphError(error.message); });
  res.json({ success: true, data: result.columns });
}

/**
 * Graphs whose output is a contact list, offered by Contacts as read-only address books
 * (one per Contacts output node; a graph with several gets "graph · node" names).
 */
export function contactSources(req: Request, res: Response): void {
  const sources = graphsShowing(req, 'contacts').flatMap((summary) => {
    const graph = store.getGraph(summary.environmentId, summary.id);
    // Only outputs set to "Live book in Contacts" appear there; "Sync" ones are pushed with their button instead.
    const outputs = graph.document.nodes.filter((node) => node.kind === 'output.contacts' && configValue(node, 'mode') === 'live');
    return outputs.map((node) => ({
      graphId: graph.id, nodeId: node.id, updatedAt: graph.updated_at,
      name: outputs.length > 1 ? `${graph.name} · ${typeof node.config.tag === 'string' && node.config.tag ? node.config.tag : node.id}` : graph.name,
      bookId: !summary.guest && typeof node.config.bookId === 'string' && node.config.bookId ? node.config.bookId : null,
      readOnly: summary.guest || !isWritableOutput(node),
    }));
  });
  res.json({ success: true, data: sources });
}

/** Events outputs set to "Live calendar in Planning", offered by Planning as read-only calendars. */
export function eventSources(req: Request, res: Response): void {
  const sources = graphsShowing(req, 'events').flatMap((summary) => {
    const graph = store.getGraph(summary.environmentId, summary.id);
    const outputs = graph.document.nodes.filter((node) => node.kind === 'output.events' && configValue(node, 'mode') === 'live');
    return outputs.map((node) => ({
      graphId: graph.id, nodeId: node.id, updatedAt: graph.updated_at,
      name: outputs.length > 1 ? `${graph.name} · ${node.label || node.id}` : graph.name,
      readOnly: summary.guest || !isWritableOutput(node),
    }));
  });
  res.json({ success: true, data: sources });
}

/** Mail outputs: live mailboxes offered by Mail, named after their setting or their graph, with the account replies use. */
export function mailSources(req: Request, res: Response): void {
  const environmentId = environmentIdOf(req);
  const sources = visibleGraphs(req).filter((graph) => graph.outputs.includes('mail')).flatMap((summary) => {
    const graph = store.getGraph(environmentId, summary.id);
    const outputs = graph.document.nodes.filter((node) => node.kind === 'output.mail');
    return outputs.map((node) => {
      const named = typeof node.config.name === 'string' ? node.config.name.trim() : '';
      return {
        graphId: graph.id, nodeId: node.id, updatedAt: graph.updated_at, graphName: graph.name,
        name: named || (outputs.length > 1 ? `${graph.name} · ${node.label || node.id}` : graph.name),
        replyAccountId: typeof node.config.replyAccountId === 'string' && node.config.replyAccountId ? node.config.replyAccountId : null,
      };
    });
  });
  res.json({ success: true, data: sources });
}

/** The outputs of one kind (`locations`, `orbits`, `layers`…) across the environment's graphs, named after their graph. */
function liveSources(req: Request, type: 'locations' | 'orbits' | 'tracks' | 'trajectories' | 'layers' | 'orders') {
  return graphsShowing(req, type).flatMap((summary) => {
    const graph = store.getGraph(summary.environmentId, summary.id);
    const outputs = graph.document.nodes.filter((node) => node.kind === `output.${type}`);
    return outputs.map((node) => ({
      graphId: graph.id, nodeId: node.id,
      name: outputs.length > 1 ? `${graph.name} · ${node.label || node.id}` : graph.name,
      // Fed by a Searchable locations node: Globe's search bar searches through the graph.
      ...(type === 'locations' || type === 'tracks' ? { search: searchOf(graph.document, node.id) } : {}),
      ...(type === 'locations' ? { images: locationImageStyle(node) } : {}),
      // Opening an object of it runs a part of the graph (On details).
      ...(type === 'orbits' || type === 'tracks' ? { details: detailsOf(graph.document, node.id).map((item) => item.node.id) } : {}),
    }));
  });
}
export function locationSources(req: Request, res: Response): void {
  res.json({ success: true, data: liveSources(req, 'locations') });
}
/** Graphs with an Orders output: the live order feeds the Orders app can open; `products` when a catalog is plugged into it. */
export function orderSources(req: Request, res: Response): void {
  const environmentId = environmentIdOf(req);
  const feeds = liveSources(req, 'orders'); // Never those of another environment.
  const graphs = new Map(feeds.map((feed) => [feed.graphId, store.getGraph(environmentId, feed.graphId)]));
  res.json({ success: true, data: feeds.map((feed) => ({
    ...feed, products: graphs.get(feed.graphId)!.document.edges.some((edge) => edge.to === feed.nodeId && edge.toPin === 'products'),
  })) });
}
/** A feed's catalog: what is plugged into the Orders output's Products input runs now (not the orders); never stored. */
export async function liveProducts(req: Request, res: Response): Promise<void> {
  const graph = store.getGraph(environmentIdOf(req), req.params.id);
  const node = graph.document.nodes.find((item) => item.id === req.params.nodeId && item.kind === 'output.orders');
  if (!node) throw new store.GraphError('Orders output not found.', 404);
  const edge = graph.document.edges.find((item) => item.to === node.id && item.toPin === 'products');
  if (!edge) throw new store.GraphError('No catalog is plugged into this Orders output: wire a products node\'s "Products (ready)" into its Products input.', 422);
  const result = await runGraph(graph.document, outputContext(req), edge.from);
  const status = result.nodes[edge.from];
  if (status?.status !== 'ok') {
    const upstream = Object.values(result.nodes).find((item) => item.status === 'error');
    throw new store.GraphError(upstream?.error ?? status?.error ?? 'The catalog did not run.', 422);
  }
  const value = result.pins.get(edge.from)?.get(edge.fromPin);
  if (!value || !('rows' in value) || value.type !== 'products') throw new store.GraphError('The Products input received no products.', 422);
  const warnings = [...new Set(Object.values(result.nodes).flatMap((item) => item.warnings ?? []))];
  res.json({ success: true, data: { graphId: graph.id, nodeId: node.id, name: graph.name, products: productsFromRows(value.rows), warnings } });
}

/**
 * A live order feed: the graph runs now and its records become orders (lines included), never stored. The Orders app
 * filters, sums and opens them in the browser.
 */
export async function liveOrders(req: Request, res: Response): Promise<void> {
  const environmentId = environmentIdOf(req);
  const graph = store.getGraph(environmentId, req.params.id);
  const node = graph.document.nodes.find((item) => item.id === req.params.nodeId && item.kind === 'output.orders');
  if (!node) throw new store.GraphError('Orders output not found.', 404);
  const result = await runGraph(graph.document, outputContext(req), node.id, { skipPins: ['products'] });
  const status = result.nodes[node.id];
  if (status?.status !== 'ok') {
    const upstream = Object.values(result.nodes).find((item) => item.status === 'error');
    throw new store.GraphError(upstream?.error ?? status?.error ?? 'The graph did not reach this output.', 422);
  }
  const value = result.values.get(node.id);
  if (!value || !('rows' in value)) throw new store.GraphError('This output received no orders.', 422);
  const defaults = { channel: String(node.config.channel ?? '').trim().slice(0, 100) || graph.name.slice(0, 100), currency: currencyCode(String(configValue(node, 'currency') ?? ''), 'EUR') };
  const warnings = Object.values(result.nodes).flatMap((item) => item.warnings ?? []);
  const orders: Order[] = [];
  value.rows.forEach((record, index) => {
    try {
      const { input, externalStatus, customerSince } = orderFromRecord(record, defaults);
      orders.push({ ...liveOrder(environmentId, { graphId: graph.id, nodeId: node.id, key: String(record.key ?? '') || String(index), externalStatus }, input), customerSince });
    } catch (error) {
      if (warnings.length < 50) warnings.push(`${String(record.reference ?? record.key ?? index)}: ${(error as Error).message}`);
    }
  });
  orders.sort((a, b) => b.placedAt.localeCompare(a.placedAt));
  res.json({ success: true, data: { graphId: graph.id, nodeId: node.id, name: graph.name, orders, warnings: [...new Set(warnings)] } });
}
export function orbitSources(req: Request, res: Response): void {
  res.json({ success: true, data: liveSources(req, 'orbits') });
}
/** A page of an Orbits output for Globe: `offset`, `limit` (1,000 by default, 5,000 at most), `search`, `class` (LEO,MEO,GEO,HEO). */
export async function orbits(req: Request, res: Response): Promise<void> {
  const options = orbitPageOptions(req.query, (message) => new store.GraphError(message));
  res.json({ success: true, data: await orbitPage(outputContext(req), req.params.id, req.params.nodeId, options) });
}

/** What the graph adds to the details of one object (`key`), found with the search `query` if there was one. `section`: one Details output only, so that a slow one does not hold the others. */
export async function details(req: Request, res: Response): Promise<void> {
  const { key, section } = req.query;
  if (typeof key !== 'string' || !key || key.length > 500) throw new store.GraphError('Invalid object.');
  if (section !== undefined && typeof section !== 'string') throw new store.GraphError('Invalid section.');
  res.json({ success: true, data: await objectDetails({ ...outputContext(req), search: searchQuery(req.query) }, req.params.id, req.params.nodeId, key, section) });
}

export function trackSources(req: Request, res: Response): void {
  res.json({ success: true, data: liveSources(req, 'tracks') });
}
/** The objects of a Moving objects output now, for `query` when the graph is searchable; with `trails=1`, where they went. */
export async function tracks(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await trackOutput(outputContext(req), req.params.id, req.params.nodeId, searchQuery(req.query), req.query.trails === '1') });
}

export function trajectorySources(req: Request, res: Response): void {
  res.json({ success: true, data: liveSources(req, 'trajectories') });
}
/** The trajectories of an output, positions included, with the signed links of their models. */
export async function trajectories(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await trajectoryOutput(outputContext(req), req.params.id, req.params.nodeId) });
}

export function layerSources(req: Request, res: Response): void {
  res.json({ success: true, data: liveSources(req, 'layers') });
}
/** A Globe layer output: its grid, times, encoded values and style. */
export async function layer(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await layerOutput(outputContext(req), req.params.id, req.params.nodeId) });
}

export async function locations(req: Request, res: Response): Promise<void> {
  const options = locationPageOptions(req.query);
  res.json({ success: true, data: await locationPage({ ...outputContext(req), search: searchQuery(req.query) }, req.params.id, req.params.nodeId, options) });
}

/**
 * POST /:id/outputs/:nodeId/match – how many rows of an Orbits or Locations output pass a where clause
 * (`{ match, conditions }`, as asset bindings use), with the first matches: the preview of a binding.
 */
export async function matchRows(req: Request, res: Response): Promise<void> {
  const graph = store.getGraph(environmentIdOf(req), req.params.id);
  const node = graph.document.nodes.find((item) => item.id === req.params.nodeId);
  const type = node?.kind === 'output.orbits' ? 'orbits' : node?.kind === 'output.locations' ? 'locations' : null;
  if (!type) throw new store.GraphError('Orbits or Locations output not found.', 404);
  let where;
  try { where = readWhere(req.body); } catch (error) { throw new store.GraphError((error as Error).message); }
  const { rows } = await liveOutput(outputContext(req), graph.id, req.params.nodeId, type);
  const matches = rows.filter((row) => rowMatches(row, where));
  const sample = matches.slice(0, 25).map((row) => type === 'orbits'
    ? { name: String(row.name ?? ''), id: String(row.noradId ?? row.key ?? ''), detail: String(row.cosparId ?? '') }
    : { name: String(row.label ?? ''), id: String(row.key ?? ''), detail: `${row.latitude ?? ''}, ${row.longitude ?? ''}` });
  res.json({ success: true, data: { type, total: rows.length, matched: matches.length, sample } });
}

/** Runs a saved graph up to one of its outputs and returns every row it receives (the live dataset, nothing is written). */
export async function outputRows(req: Request, res: Response): Promise<void> {
  const graph = store.getGraph(environmentIdOf(req), req.params.id);
  const node = graph.document.nodes.find((item) => item.id === req.params.nodeId && item.kind.startsWith('output.'));
  if (!node) throw new store.GraphError('Output node not found.', 404);
  const result = await runGraph(graph.document, outputContext(req), node.id, { skipPins: ['products'] });
  const status = result.nodes[node.id];
  if (status?.status !== 'ok') {
    const upstream = node.kind === 'output.locations' || node.kind === 'output.orbits' ? Object.values(result.nodes).find((item) => item.status === 'error') : undefined;
    throw new store.GraphError(upstream?.error ?? status?.error ?? 'The graph did not reach this output.', 422);
  }
  const value = result.values.get(node.id);
  if (!value || !('rows' in value)) throw new store.GraphError('This output received no rows.', 422);
  const warnings = node.kind === 'output.locations' || node.kind === 'output.orbits'
    ? Object.values(result.nodes).flatMap((item) => item.warnings ?? [])
    : status.warnings ?? [];
  // Live Contacts and Events outputs show their local edits (made while Read-only was off) over the graph's rows.
  const rows = isLiveRecordOutput(node) ? applyOverrides(value.rows, listOverrides(graph.id, node.id)) : value.rows;
  res.json({ success: true, data: { type: value.type, columns: value.columns, rows, pool: value.pool ?? {}, warnings } });
}

/** Edits one record of a live output whose Read-only option is off (`{ contact }` or `{ event }`), kept as a local override. */
export async function saveRecord(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await saveOverride(outputContext(req), req.params.id, req.params.nodeId, req.params.key, req.body) });
}
export async function removeRecord(req: Request, res: Response): Promise<void> {
  await hideRecord(outputContext(req), req.params.id, req.params.nodeId, req.params.key);
  res.json({ success: true, message: 'Record removed from this output.' });
}
/** Back to what the graph produces: one record (`/records/:key/override`) or every record of the output (`/overrides`). */
export function resetRecord(req: Request, res: Response): void {
  res.json({ success: true, data: { reset: resetOverrides(environmentIdOf(req), req.params.id, req.params.nodeId, req.params.key) } });
}
