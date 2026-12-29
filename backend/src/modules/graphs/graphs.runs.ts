import { environmentApps, isAppEnabled } from '../environments/environments.service';
import { reach } from './graphs.automations';
import { configValue, definitionsByKind } from './graphs.catalog';
import { loopStacks, runGraph, topologicalOrder, type LoopReport, type NodeResult, type RunContext, type RunOptions, type RunResult } from './graphs.engine';
import { db, getGraph, GraphError, graphScope, type Graph, type GraphDocument } from './graphs.store';

/**
 * Real runs of saved graphs: "Run for real" in the editor, and the loops set to run by themselves. Unlike the previews
 * of the editor, their actions write in the other apps and their agents are asked. One at a time per graph.
 */
export type GraphRun = {
  source: 'manual' | 'schedule'; by: string; startedAt: string; finishedAt: string | null; error: string | null; done: number; failed: number;
};

const TICK_MS = 30_000;
const MIN_INTERVAL_S = 60;
const KEPT_RUNS = 50;

let ready: ReturnType<typeof db> | undefined;
function store(): ReturnType<typeof db> {
  const connection = db();
  if (ready !== connection) {
    connection.exec(`CREATE TABLE IF NOT EXISTS graph_runs (
      run_id INTEGER PRIMARY KEY AUTOINCREMENT, graph_id TEXT NOT NULL REFERENCES graphs(id) ON DELETE CASCADE,
      node_id TEXT, source TEXT NOT NULL, started_by TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT, error TEXT,
      done INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_graph_runs ON graph_runs(graph_id, run_id);`);
    connection.prepare("UPDATE graph_runs SET finished_at = started_at, error = 'The server stopped during this run.' WHERE finished_at IS NULL").run();
    ready = connection;
  }
  return connection;
}

const running = new Map<string, AbortController>();

/** The nodes of a graph that do something when run for real: those a Tasks trigger does not already drive. */
export function realNodes(document: GraphDocument): Set<string> {
  const driven = new Set(document.nodes.filter((node) => node.kind.startsWith('tasks.on-')).flatMap((node) => [...reach(document, node.id).live]));
  return new Set(document.nodes.filter((node) => definitionsByKind.get(node.kind)?.category === 'action' && !driven.has(node.id)).map((node) => node.id));
}
/** These nodes and everything before them. */
function withUpstream(document: GraphDocument, ids: Set<string>): Set<string> {
  const found = new Set(ids);
  // A Set visits what is added while it is being read.
  for (const id of found) for (const edge of document.edges) if (edge.to === id) found.add(edge.from);
  return found;
}

function failureOf(graph: Graph, result: RunResult, nodes: Set<string>): string | null {
  const failed = graph.document.nodes.find((node) => nodes.has(node.id) && result.nodes[node.id]?.status === 'error');
  if (failed) return `${failed.label || definitionsByKind.get(failed.kind)?.label || failed.kind}: ${result.nodes[failed.id].error}`;
  const row = Object.values(result.loops ?? {}).flatMap((loop) => loop.errors)[0];
  return row ? `${row.label}: ${row.error}` : null;
}

async function realRun(graph: Graph, context: RunContext & { username: string }, source: 'manual' | 'schedule', loopId: string | null, nodes: Set<string>, options: RunOptions): Promise<{ nodes: Record<string, NodeResult>; durationMs: number; loops: Record<string, LoopReport>; stopped: boolean }> {
  if (running.has(graph.id)) throw new GraphError('This graph is already running for real.', 409);
  const controller = new AbortController();
  running.set(graph.id, controller);
  const connection = store();
  let runId: number | bigint | null = null;
  let [error, done, failed]: [string | null, number, number] = [null, 0, 0];
  try {
    runId = connection.prepare('INSERT INTO graph_runs (graph_id, node_id, source, started_by, started_at) VALUES (?, ?, ?, ?, ?)')
      .run(graph.id, loopId, source, context.username, new Date().toISOString()).lastInsertRowid;
    const result = await runGraph(graph.document, {
      ...context,
      automation: { nodeId: '', rows: [], live: nodes, actor: source === 'manual' ? context.username : `Automation: ${graph.name}`, owner: context.username, graph: { id: graph.id, name: graph.name }, source },
    }, undefined, { ...options, nodes, signal: controller.signal });
    const loops = Object.values(result.loops ?? {});
    done = loops.reduce((sum, loop) => sum + loop.done, 0);
    failed = loops.reduce((sum, loop) => sum + loop.failed, 0);
    error = controller.signal.aborted ? 'Stopped.' : failureOf(graph, result, nodes);
    return { nodes: result.nodes, durationMs: result.durationMs, loops: result.loops ?? {}, stopped: controller.signal.aborted };
  } catch (reason) {
    error = reason instanceof Error ? reason.message : 'The run failed.';
    throw reason;
  } finally {
    running.delete(graph.id);
    if (runId !== null) {
      connection.prepare('UPDATE graph_runs SET finished_at = ?, error = ?, done = ?, failed = ? WHERE run_id = ?').run(new Date().toISOString(), error?.slice(0, 1000) ?? null, done, failed, runId);
      connection.prepare('DELETE FROM graph_runs WHERE graph_id = ? AND run_id NOT IN (SELECT run_id FROM graph_runs WHERE graph_id = ? ORDER BY run_id DESC LIMIT ?)').run(graph.id, graph.id, KEPT_RUNS);
    }
  }
}

/** Runs the saved graph for real: every action and agent, and what feeds them. */
export async function executeGraph(context: RunContext & { username: string }, graphId: string, options: Pick<RunOptions, 'onStart' | 'onProgress' | 'onResult'> = {}) {
  const graph = getGraph(context.environmentId, graphId);
  topologicalOrder(graph.document);
  const actions = realNodes(graph.document);
  if (!actions.size) throw new GraphError('This graph has no action to run.');
  return realRun(graph, context, 'manual', null, withUpstream(graph.document, actions), options);
}

/** Stops a real run after the node it is on; false when there is none. */
export function stopGraph(environmentId: string, graphId: string): boolean {
  getGraph(environmentId, graphId);
  const controller = running.get(graphId);
  controller?.abort();
  return !!controller;
}

export function graphRuns(environmentId: string, graphId: string): { running: boolean; runs: GraphRun[] } {
  getGraph(environmentId, graphId);
  return {
    running: running.has(graphId),
    runs: store().prepare(`SELECT source, started_by AS "by", started_at AS startedAt, finished_at AS finishedAt, error, done, failed FROM graph_runs WHERE graph_id = ? ORDER BY run_id DESC LIMIT 10`).all(graphId) as GraphRun[],
  };
}

/** Runs the loops set to run by themselves whose time has come. */
export async function runDueLoops(now = Date.now()): Promise<void> {
  const rows = store().prepare(`SELECT id, environment_id FROM graphs WHERE instr(document, '"flow.foreach"')`).all() as { id: string; environment_id: string }[];
  for (const row of rows) {
    const apps = environmentApps(row.environment_id);
    if (!isAppEnabled({ apps }, 'graph')) continue;
    const loops = getGraph(row.environment_id, row.id).document.nodes.filter((node) => node.kind === 'flow.foreach' && configValue(node, 'active') === true);
    for (const { id } of loops) {
      if (running.has(row.id)) break;
      // Read again: the graph may have changed while another loop ran.
      let graph: Graph;
      try { graph = getGraph(row.environment_id, row.id); } catch { break; }
      const loop = graph.document.nodes.find((node) => node.id === id);
      if (!loop || configValue(loop, 'active') !== true) continue;
      const last = store().prepare("SELECT started_at FROM graph_runs WHERE graph_id = ? AND node_id = ? AND source = 'schedule' ORDER BY run_id DESC LIMIT 1").get(row.id, id) as { started_at: string } | undefined;
      const every = Math.max(MIN_INTERVAL_S, Number(configValue(loop, 'every')) || 900) * 1000;
      if (last && now - Date.parse(last.started_at) < every) continue;
      try {
        // Inside another loop or after a trigger, it runs with them.
        if (loopStacks(graph.document).stacks.get(id)!.length) continue;
        if (graph.document.nodes.some((node) => node.kind.startsWith('tasks.on-') && reach(graph.document, node.id).live.has(id))) continue;
        await realRun(graph, { environmentId: row.environment_id, ...graphScope(row.environment_id, row.id), username: graph.created_by }, 'schedule', id, reach(graph.document, id).needed, {});
      } catch (error) { console.error(`[graphs] scheduled loop of "${graph.name}" failed`, error); }
    }
  }
}

export function startGraphSchedules(): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    void runDueLoops().catch((error: unknown) => { console.error('[graphs] schedules failed', error); }).finally(() => { busy = false; });
  }, TICK_MS);
  timer.unref();
  return () => { clearInterval(timer); for (const controller of running.values()) controller.abort(); };
}
