import { parseContactInput } from '../contacts/contacts.controller';
import { configValue } from './graphs.catalog';
import { runGraph, type Row, type RunContext } from './graphs.engine';
import { db, getGraph, GraphError, type GraphNode } from './graphs.store';

/**
 * Local edits of a live Contacts or Events output whose Read-only option is off. The source is never written:
 * each edit is the set of fields that differ from the graph's row (matched by its unique key), or a removal,
 * and is applied over the rows every time the output is computed.
 */
type Override = { data: Row; hidden: boolean };

let initializedDb: ReturnType<typeof db> | undefined;
function table(): ReturnType<typeof db> {
  const connection = db();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS graph_record_overrides (
        graph_id TEXT NOT NULL REFERENCES graphs(id) ON DELETE CASCADE,
        node_id TEXT NOT NULL, record_key TEXT NOT NULL,
        data TEXT NOT NULL DEFAULT '{}', hidden INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
        PRIMARY KEY(graph_id, node_id, record_key)
      );
    `);
    initializedDb = connection;
  }
  return connection;
}

export const isLiveRecordOutput = (node: GraphNode): boolean =>
  (node.kind === 'output.contacts' || node.kind === 'output.events') && configValue(node, 'mode') === 'live';
/** Live outputs are read-only unless their Read-only option is turned off. */
export const isWritableOutput = (node: GraphNode): boolean => isLiveRecordOutput(node) && configValue(node, 'readOnly') === false;

export function listOverrides(graphId: string, nodeId: string): Map<string, Override> {
  const rows = table().prepare('SELECT record_key AS key, data, hidden FROM graph_record_overrides WHERE graph_id = ? AND node_id = ?')
    .all(graphId, nodeId) as { key: string; data: string; hidden: number }[];
  return new Map(rows.map((row) => [row.key, { data: JSON.parse(row.data) as Row, hidden: row.hidden === 1 }]));
}

/** The rows with their local edits: removed rows left out, edited ones flagged `overridden`. */
export function applyOverrides(rows: Row[], overrides: Map<string, Override>): Row[] {
  if (!overrides.size) return rows;
  return rows.flatMap((row) => {
    const override = overrides.get(String(row.key ?? ''));
    if (!override) return [row];
    if (override.hidden) return [];
    return [{ ...row, ...override.data, overridden: true }];
  });
}

const EVENT_FIELDS = ['title', 'start', 'end', 'allDay', 'location', 'description', 'color', 'locationLat', 'locationLon'] as const;

function eventPatch(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new GraphError('An event is required.');
  const input = value as Record<string, unknown>;
  const text = (key: string, max: number, required = false): string => {
    const raw = input[key] ?? '';
    if (typeof raw !== 'string' || raw.length > max || (required && !raw.trim())) throw new GraphError(`Invalid event ${key}.`);
    return raw.trim();
  };
  const date = (key: string, required: boolean): string | null => {
    const raw = text(key, 40, required);
    if (!raw) return null;
    const parsed = new Date(raw);
    if (!Number.isFinite(parsed.getTime())) throw new GraphError(`Invalid event ${key}.`);
    return parsed.toISOString();
  };
  const coordinate = (key: string, limit: number): number | null => {
    const raw = input[key];
    if (raw === null || raw === undefined) return null;
    if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > limit) throw new GraphError(`Invalid event ${key}.`);
    return raw;
  };
  const color = input.color === null || input.color === undefined ? null : text('color', 7);
  if (color && !/^#[0-9a-f]{6}$/i.test(color)) throw new GraphError('Invalid event color.');
  const start = date('start', true)!;
  const end = date('end', false);
  if (end && end < start) throw new GraphError('The end must be after the start.');
  return {
    title: text('title', 300, true), start, end, allDay: input.allDay === true,
    location: text('location', 500), description: text('description', 5000), color,
    locationLat: coordinate('locationLat', 90), locationLon: coordinate('locationLon', 180),
  };
}

function contactPatch(value: unknown): Row {
  const contact = parseContactInput(value);
  const values = (channels: { value: string }[]) => channels.map((channel) => channel.value);
  return {
    name: contact.name, givenName: contact.givenName, familyName: contact.familyName, company: contact.company, jobTitle: contact.jobTitle,
    birthday: contact.birthday || null, emails: values(contact.emails), phones: values(contact.phones), socials: values(contact.socials),
    tags: contact.tags, notes: contact.notes, photo: contact.photo ?? '',
  };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

async function writableRow(context: RunContext, graphId: string, nodeId: string, key: string) {
  const graph = getGraph(context.environmentId, graphId);
  const node = graph.document.nodes.find((item) => item.id === nodeId);
  if (!node || !isLiveRecordOutput(node)) throw new GraphError('Live output not found.', 404);
  if (!isWritableOutput(node)) throw new GraphError('This output is read-only: turn off its Read-only option in the graph to edit its records.', 403);
  const run = await runGraph(graph.document, context, nodeId);
  const value = run.values.get(nodeId);
  if (run.nodes[nodeId]?.status !== 'ok' || !value || !('rows' in value)) throw new GraphError(run.nodes[nodeId]?.error ?? 'The graph did not reach this output.', 422);
  const row = value.rows.find((item) => String(item.key ?? '') === key);
  if (!row) throw new GraphError('This record is no longer produced by the graph.', 404);
  return { graph, node, row };
}

/** Saves an edit as the fields that differ from the graph's row; an edit matching the row removes the override. */
export async function saveOverride(context: RunContext, graphId: string, nodeId: string, key: string, body: unknown): Promise<{ overridden: boolean }> {
  const { graph, node, row } = await writableRow(context, graphId, nodeId, key);
  const input = (body ?? {}) as Record<string, unknown>;
  const patch = node.kind === 'output.contacts' ? contactPatch(input.contact) : eventPatch(input.event);
  const fields = node.kind === 'output.contacts' ? Object.keys(patch) : EVENT_FIELDS;
  const data = Object.fromEntries(fields.filter((field) => !same(patch[field], row[field])).map((field) => [field, patch[field]]));
  if (!Object.keys(data).length) {
    table().prepare('DELETE FROM graph_record_overrides WHERE graph_id = ? AND node_id = ? AND record_key = ?').run(graph.id, node.id, key);
    return { overridden: false };
  }
  table().prepare(`INSERT INTO graph_record_overrides (graph_id, node_id, record_key, data, hidden, updated_at) VALUES (?, ?, ?, ?, 0, ?)
    ON CONFLICT(graph_id, node_id, record_key) DO UPDATE SET data = excluded.data, hidden = 0, updated_at = excluded.updated_at`)
    .run(graph.id, node.id, key, JSON.stringify(data), new Date().toISOString());
  return { overridden: true };
}

/** Removes a record from the live output (the graph keeps producing it; it is simply no longer shown). */
export async function hideRecord(context: RunContext, graphId: string, nodeId: string, key: string): Promise<void> {
  const { graph, node } = await writableRow(context, graphId, nodeId, key);
  table().prepare(`INSERT INTO graph_record_overrides (graph_id, node_id, record_key, data, hidden, updated_at) VALUES (?, ?, ?, '{}', 1, ?)
    ON CONFLICT(graph_id, node_id, record_key) DO UPDATE SET hidden = 1, updated_at = excluded.updated_at`)
    .run(graph.id, node.id, key, new Date().toISOString());
}

/** Drops the local edits of one record, or of every record of the output, back to what the graph produces. */
export function resetOverrides(environmentId: string, graphId: string, nodeId: string, key?: string): number {
  const graph = getGraph(environmentId, graphId);
  const node = graph.document.nodes.find((item) => item.id === nodeId);
  if (!node || !isLiveRecordOutput(node)) throw new GraphError('Live output not found.', 404);
  if (!isWritableOutput(node)) throw new GraphError('This output is read-only: turn off its Read-only option in the graph to edit its records.', 403);
  const result = key === undefined
    ? table().prepare('DELETE FROM graph_record_overrides WHERE graph_id = ? AND node_id = ?').run(graph.id, node.id)
    : table().prepare('DELETE FROM graph_record_overrides WHERE graph_id = ? AND node_id = ? AND record_key = ?').run(graph.id, node.id, key);
  return result.changes;
}

export function overrideCount(graphId: string, nodeId: string): number {
  return (table().prepare('SELECT COUNT(*) AS count FROM graph_record_overrides WHERE graph_id = ? AND node_id = ?').get(graphId, nodeId) as { count: number }).count;
}
