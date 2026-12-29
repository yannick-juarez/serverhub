import { getDb } from '../storage/db';
import { ConnectionError } from '../connections/connections.service';

/**
 * Read / flagged / replied state of the messages of a graph mailbox (a Mail output), kept by Mail since the graph's
 * rows are recomputed on every run. Shared by the environment, like a team inbox; keyed by the rows' unique key.
 */
export type GraphMailState = { seen?: boolean; flagged?: boolean; repliedAt?: string | null };
type Row = { record_key: string; seen: number | null; flagged: number | null; replied_at: string | null };

let initialized: ReturnType<typeof getDb> | undefined;
function database() {
  const db = getDb();
  if (initialized !== db) {
    db.exec(`CREATE TABLE IF NOT EXISTS mail_graph_state (
      environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      graph_id TEXT NOT NULL, node_id TEXT NOT NULL, record_key TEXT NOT NULL,
      seen INTEGER, flagged INTEGER, replied_at TEXT, updated_at TEXT NOT NULL,
      PRIMARY KEY (environment_id, graph_id, node_id, record_key)
    )`);
    initialized = db;
  }
  return db;
}

const id = (value: unknown, field: string) => {
  if (typeof value !== 'string' || !value || value.length > 200) throw new ConnectionError(`Invalid ${field}.`);
  return value;
};

export function readGraphMailState(environmentId: string, graphId: unknown, nodeId: unknown): Record<string, GraphMailState> {
  const rows = database().prepare('SELECT record_key, seen, flagged, replied_at FROM mail_graph_state WHERE environment_id = ? AND graph_id = ? AND node_id = ?')
    .all(environmentId, id(graphId, 'graph'), id(nodeId, 'node')) as Row[];
  return Object.fromEntries(rows.map((row) => [row.record_key, {
    ...(row.seen === null ? {} : { seen: row.seen === 1 }), ...(row.flagged === null ? {} : { flagged: row.flagged === 1 }), repliedAt: row.replied_at,
  }]));
}

/** `{ graphId, nodeId, keys, seen?, flagged?, replied? }`: unset fields keep their value. */
export function writeGraphMailState(environmentId: string, body: unknown): void {
  const input = (body ?? {}) as Record<string, unknown>;
  const graphId = id(input.graphId, 'graph');
  const nodeId = id(input.nodeId, 'node');
  const keys = input.keys;
  if (!Array.isArray(keys) || !keys.length || keys.length > 5000 || keys.some((key) => typeof key !== 'string' || !key || key.length > 500)) throw new ConnectionError('Choose one or more messages.');
  const flag = (value: unknown, field: string) => {
    if (value === undefined) return undefined;
    if (typeof value !== 'boolean') throw new ConnectionError(`Invalid ${field}.`);
    return value ? 1 : 0;
  };
  const seen = flag(input.seen, 'seen');
  const flagged = flag(input.flagged, 'flagged');
  const replied = flag(input.replied, 'replied');
  if (seen === undefined && flagged === undefined && replied === undefined) throw new ConnectionError('Nothing to change.');
  const now = new Date().toISOString();
  const repliedAt = replied === undefined ? undefined : replied ? now : null;
  const statement = database().prepare(`INSERT INTO mail_graph_state (environment_id, graph_id, node_id, record_key, seen, flagged, replied_at, updated_at)
    VALUES (@environmentId, @graphId, @nodeId, @key, @seen, @flagged, @repliedAt, @now)
    ON CONFLICT (environment_id, graph_id, node_id, record_key) DO UPDATE SET
      seen = CASE WHEN @setSeen THEN excluded.seen ELSE seen END,
      flagged = CASE WHEN @setFlagged THEN excluded.flagged ELSE flagged END,
      replied_at = CASE WHEN @setReplied THEN excluded.replied_at ELSE replied_at END,
      updated_at = excluded.updated_at`);
  const run = database().transaction(() => {
    for (const key of keys as string[]) {
      statement.run({
        environmentId, graphId, nodeId, key, now,
        seen: seen ?? null, flagged: flagged ?? null, repliedAt: repliedAt ?? null,
        setSeen: seen === undefined ? 0 : 1, setFlagged: flagged === undefined ? 0 : 1, setReplied: replied === undefined ? 0 : 1,
      });
    }
  });
  run();
}
