import { createHash } from 'node:crypto';
import { db, getGraph, GraphError } from './graphs.store';

/**
 * What "For each row" nodes remember of their real runs, so a row (a mail, a bug) is handled once. A row is claimed
 * before its nodes run. If they fail before changing anything it is tried again, up to MAX_ATTEMPTS; once something was
 * written it never is, since a second pass would send or create it twice.
 */
export type RowState = 'running' | 'done' | 'failed' | 'partial';
export type LoopState = { done: number; failed: number; partial: number; errors: { label: string; error: string; at: string }[] };
const MAX_ATTEMPTS = 3;
const KEPT_ROWS = 20_000;

let ready: ReturnType<typeof db> | undefined;
function store(): ReturnType<typeof db> {
  const connection = db();
  if (ready !== connection) {
    connection.exec(`CREATE TABLE IF NOT EXISTS graph_loop_rows (
      graph_id TEXT NOT NULL REFERENCES graphs(id) ON DELETE CASCADE, node_id TEXT NOT NULL, row_key TEXT NOT NULL,
      label TEXT NOT NULL, state TEXT NOT NULL, attempts INTEGER NOT NULL, error TEXT, updated_at TEXT NOT NULL,
      PRIMARY KEY(graph_id, node_id, row_key)
    )`);
    // Rows left "running" by a server that stopped: what they had written is unknown.
    connection.prepare("UPDATE graph_loop_rows SET state = 'partial', error = 'The server stopped while this row was handled.' WHERE state = 'running'").run();
    ready = connection;
  }
  return connection;
}

/** Keys are hashed: they may be a whole row. */
export const rowKey = (value: string): string => createHash('sha1').update(value).digest('hex');

/** The rows not to run again. */
export function settledRows(graphId: string, nodeId: string): Set<string> {
  return new Set((store().prepare(`SELECT row_key FROM graph_loop_rows WHERE graph_id = ? AND node_id = ? AND NOT (state = 'failed' AND attempts < ?)`)
    .all(graphId, nodeId, MAX_ATTEMPTS) as { row_key: string }[]).map((row) => row.row_key));
}

export function claimRow(graphId: string, nodeId: string, key: string, label: string): void {
  store().prepare(`INSERT INTO graph_loop_rows (graph_id, node_id, row_key, label, state, attempts, updated_at) VALUES (?, ?, ?, ?, 'running', 1, ?)
    ON CONFLICT(graph_id, node_id, row_key) DO UPDATE SET state = 'running', attempts = attempts + 1, error = NULL, updated_at = excluded.updated_at`)
    .run(graphId, nodeId, key, label.slice(0, 200), new Date().toISOString());
}

/** `released`: the run was stopped before the row changed anything, as if it had never started. */
export function settleRow(graphId: string, nodeId: string, key: string, state: Exclude<RowState, 'running'> | 'released', error: string | null = null): void {
  if (state === 'released') store().prepare('DELETE FROM graph_loop_rows WHERE graph_id = ? AND node_id = ? AND row_key = ?').run(graphId, nodeId, key);
  else store().prepare('UPDATE graph_loop_rows SET state = ?, error = ?, updated_at = ? WHERE graph_id = ? AND node_id = ? AND row_key = ?')
    .run(state, error?.slice(0, 1000) ?? null, new Date().toISOString(), graphId, nodeId, key);
}

export function pruneRows(graphId: string, nodeId: string): void {
  store().prepare(`DELETE FROM graph_loop_rows WHERE graph_id = ? AND node_id = ? AND row_key NOT IN
    (SELECT row_key FROM graph_loop_rows WHERE graph_id = ? AND node_id = ? ORDER BY updated_at DESC LIMIT ?)`).run(graphId, nodeId, graphId, nodeId, KEPT_ROWS);
}

function loopNode(environmentId: string, graphId: string, nodeId: string): void {
  if (!getGraph(environmentId, graphId).document.nodes.some((node) => node.id === nodeId && node.kind === 'flow.foreach')) throw new GraphError('Loop not found.', 404);
}
export function loopState(environmentId: string, graphId: string, nodeId: string): LoopState {
  loopNode(environmentId, graphId, nodeId);
  const counts = Object.fromEntries((store().prepare('SELECT state, count(*) AS count FROM graph_loop_rows WHERE graph_id = ? AND node_id = ? GROUP BY state')
    .all(graphId, nodeId) as { state: string; count: number }[]).map((row) => [row.state, row.count]));
  return {
    done: counts.done ?? 0, failed: counts.failed ?? 0, partial: counts.partial ?? 0,
    errors: store().prepare(`SELECT label, error, updated_at AS at FROM graph_loop_rows WHERE graph_id = ? AND node_id = ? AND error IS NOT NULL ORDER BY updated_at DESC LIMIT 5`)
      .all(graphId, nodeId) as LoopState['errors'],
  };
}
/** Forgets handled rows: all of them, or only those that failed. */
export function resetLoop(environmentId: string, graphId: string, nodeId: string, failedOnly: boolean): number {
  loopNode(environmentId, graphId, nodeId);
  return store().prepare(`DELETE FROM graph_loop_rows WHERE graph_id = ? AND node_id = ? AND state != 'running'${failedOnly ? " AND state IN ('failed', 'partial')" : ''}`).run(graphId, nodeId).changes;
}
