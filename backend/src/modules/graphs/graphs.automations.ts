import { environmentApps, isAppEnabled } from '../environments/environments.service';
import type { StoredTask } from '../storage/storage.service';
import { getBoard } from '../tasks/boards.service';
import { onTaskChange, withinChain, type TaskChange } from '../tasks/tasks.events';
import { listTasks } from '../tasks/tasks.service';
import { configValue, definitionsByKind } from './graphs.catalog';
import { runGraph, type Row } from './graphs.engine';
import { createGraph, db, getGraph, GraphError, graphScope, updateGraph, type Graph, type GraphScope, type GraphDocument, type GraphNode } from './graphs.store';
import { applyOutput } from './graphs.sinks';
import { dueOf, taskRow, taskScope, triggerAccepts } from './graphs.tasks';

/** Runs graphs when tasks change: the triggers of saved graphs whose "Active" setting is on. */
type Trigger = { environmentId: string; graph: Graph; node: GraphNode };

const DAY = 24 * 3600 * 1000;
const TICK_MS = 60_000;
/** Runs kept per trigger, for its last result. */
const KEPT_RUNS = 20;

let ready: ReturnType<typeof db> | undefined;
function store(): ReturnType<typeof db> {
  const connection = db();
  if (ready !== connection) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS task_automation_runs (
        run_id INTEGER PRIMARY KEY AUTOINCREMENT,
        graph_id TEXT NOT NULL REFERENCES graphs(id) ON DELETE CASCADE, node_id TEXT NOT NULL,
        task_id TEXT NOT NULL, task_title TEXT NOT NULL, error TEXT, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_task_automation_runs ON task_automation_runs(graph_id, node_id);
      -- Timed triggers already fired, so each one fires once per task and date.
      CREATE TABLE IF NOT EXISTS task_automation_fired (
        graph_id TEXT NOT NULL REFERENCES graphs(id) ON DELETE CASCADE, node_id TEXT NOT NULL,
        task_id TEXT NOT NULL, moment TEXT NOT NULL, PRIMARY KEY(graph_id, node_id, task_id, moment)
      );
      -- Last automatic sync of each Tasks output.
      CREATE TABLE IF NOT EXISTS task_output_syncs (
        graph_id TEXT NOT NULL REFERENCES graphs(id) ON DELETE CASCADE, node_id TEXT NOT NULL,
        synced_at TEXT NOT NULL, error TEXT, PRIMARY KEY(graph_id, node_id)
      );
    `);
    ready = connection;
  }
  return connection;
}

/** Nodes of these kinds switched on by their setting `key`, where both apps are enabled. */
function activeNodes(kinds: string[], environmentId?: string, key = 'active'): Trigger[] {
  const rows = store().prepare(`SELECT id, environment_id FROM graphs WHERE (${kinds.map(() => 'instr(document, ?)').join(' OR ')}) AND (? IS NULL OR environment_id = ?)`)
    .all(...kinds.map((kind) => `"${kind}"`), environmentId ?? null, environmentId ?? null) as { id: string; environment_id: string }[];
  return rows.flatMap((row) => {
    const apps = environmentApps(row.environment_id);
    if (!isAppEnabled({ apps }, 'graph') || !isAppEnabled({ apps }, 'tasks')) return [];
    const graph = getGraph(row.environment_id, row.id);
    return graph.document.nodes.filter((node) => kinds.includes(node.kind) && configValue(node, key) === true)
      .map((node) => ({ environmentId: row.environment_id, graph, node }));
  });
}

/** The nodes fed by a node, itself included; and those with everything they need. */
export function reach(document: GraphDocument, from: string): { live: Set<string>; needed: Set<string> } {
  const grow = (start: Iterable<string>, next: (edge: GraphDocument['edges'][number]) => [string, string]) => {
    const found = new Set(start);
    for (let changed = true; changed;) {
      changed = false;
      for (const edge of document.edges) { const [a, b] = next(edge); if (found.has(a) && !found.has(b)) { found.add(b); changed = true; } }
    }
    return found;
  };
  const live = grow([from], (edge) => [edge.from, edge.to]);
  return { live, needed: grow(live, (edge) => [edge.to, edge.from]) };
}

async function fire(trigger: Trigger, task: StoredTask, extra: Row, chain: string[]): Promise<void> {
  const { environmentId, graph, node } = trigger;
  const key = `${graph.id}:${node.id}`;
  // A trigger never fires again on what it caused, directly or through others: automations cannot loop.
  if (chain.includes(key)) return;
  const { live, needed } = reach(graph.document, node.id);
  let error: string | null = null;
  try {
    const result = await withinChain([...chain, key], () => runGraph(graph.document, {
      environmentId, ...graphScope(environmentId, graph.id),
      automation: { nodeId: node.id, rows: [taskRow(task, taskScope(environmentId), extra)], live, actor: `Automation: ${graph.name}`,
        owner: graph.created_by, graph: { id: graph.id, name: graph.name }, source: 'trigger' },
    }, undefined, { nodes: needed }));
    const failed = graph.document.nodes.find((item) => live.has(item.id) && result.nodes[item.id]?.status === 'error');
    if (failed) error = `${failed.label || definitionsByKind.get(failed.kind)?.label || failed.kind}: ${result.nodes[failed.id].error}`;
    else error = Object.values(result.loops ?? {}).flatMap((loop) => loop.errors)[0]?.error ?? null;
  } catch (reason) {
    error = reason instanceof Error ? reason.message : 'The run failed.';
  }
  // The graph may have been deleted while it ran.
  if (!store().prepare('SELECT 1 FROM graphs WHERE id = ?').get(graph.id)) return;
  store().prepare('INSERT INTO task_automation_runs (graph_id, node_id, task_id, task_title, error, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(graph.id, node.id, task.task_id, task.title, error, new Date().toISOString());
  store().prepare(`DELETE FROM task_automation_runs WHERE graph_id = ? AND node_id = ? AND run_id NOT IN
    (SELECT run_id FROM task_automation_runs WHERE graph_id = ? AND node_id = ? ORDER BY run_id DESC LIMIT ?)`).run(graph.id, node.id, graph.id, node.id, KEPT_RUNS);
}

/** Remembers a timed firing; false when it already happened. */
const claim = (trigger: Trigger, taskId: string, moment: string): boolean =>
  store().prepare('INSERT OR IGNORE INTO task_automation_fired (graph_id, node_id, task_id, moment) VALUES (?, ?, ?, ?)')
    .run(trigger.graph.id, trigger.node.id, taskId, moment).changes === 1;

const WATCHED: Record<string, (task: StoredTask) => unknown> = {
  title: (task) => task.title, notes: (task) => task.notes, status: (task) => task.status, priority: (task) => task.priority,
  deadline: (task) => [task.deadline, task.deadline_event_id], labels: (task) => task.label_ids ?? [], members: (task) => task.assignee_ids ?? [],
  checklist: (task) => task.checklists ?? [], requirements: (task) => [task.dependencies, task.dependency_event_ids], duration: (task) => task.duration_minutes,
};
const changedFields = (before: StoredTask, after: StoredTask) =>
  Object.keys(WATCHED).filter((field) => JSON.stringify(WATCHED[field](before)) !== JSON.stringify(WATCHED[field](after)));

/** Every requirement is met: tasks done, events started. */
function isReady(task: StoredTask, tasks: Map<string, StoredTask>, events: Map<string, string>, now: number): boolean {
  return task.status === 'todo' && !task.archived_at && task.dependencies.every((id) => tasks.get(id)?.status === 'done')
    && task.dependency_event_ids.every((id) => { const start = events.get(id); return !!start && Date.parse(start) <= now; });
}

async function handle({ environmentId, before, after, actor, chain }: TaskChange): Promise<void> {
  const done = before?.status !== 'done' && after.status === 'done';
  const listed = activeNodes(['tasks.on-create', 'tasks.on-move', 'tasks.on-update', ...(done ? ['tasks.on-ready'] : [])], environmentId);
  if (!listed.length) return;
  const scope = taskScope(environmentId);
  const nameOf = (listId?: string | null) => scope.boards.flatMap((board) => board.lists).find((list) => list.list_id === listId)?.name ?? null;
  const changed = before ? changedFields(before, after) : [];
  const extra: Row = { by: actor, changed: changed.join(', '), previous_list: before ? nameOf(before.list_id) : null };
  for (const trigger of listed) {
    const { config, kind } = trigger.node;
    if (kind === 'tasks.on-ready') {
      const all = new Map((await listTasks(environmentId, { archived: true })).map((task) => [task.task_id, task]));
      for (const task of all.values()) {
        if (!task.dependencies.includes(after.task_id) || !triggerAccepts(trigger.node, task) || !isReady(task, all, scope.events, Date.now())) continue;
        claim(trigger, task.task_id, 'ready');
        await fire(trigger, task, extra, chain);
      }
      continue;
    }
    if (!triggerAccepts(trigger.node, after)) continue;
    const matches = kind === 'tasks.on-create' ? !before && (!config.listId || config.listId === after.list_id)
      : kind === 'tasks.on-move' ? !!before && before.list_id !== after.list_id && (!config.fromListId || config.fromListId === before.list_id)
        && (!config.toListId || config.toListId === after.list_id)
        : !!before && (configValue(trigger.node, 'field') === 'any' ? changed.length > 0 : changed.includes(String(config.field)));
    if (matches) await fire(trigger, after, extra, chain);
  }
}

/** Triggers that depend on the clock. Those missed while the server was down fire late, up to a day. */
export async function checkTimedTriggers(now = Date.now()): Promise<void> {
  for (const trigger of activeNodes(['tasks.on-deadline', 'tasks.on-ready'])) {
    const all = await listTasks(trigger.environmentId);
    const byId = new Map((await listTasks(trigger.environmentId, { archived: true })).map((task) => [task.task_id, task]));
    const scope = taskScope(trigger.environmentId);
    for (const task of all) {
      if (!triggerAccepts(trigger.node, task)) continue;
      if (trigger.node.kind === 'tasks.on-deadline') {
        const due = dueOf(task, scope);
        if (!due || (task.status !== 'todo' && task.status !== 'in_progress')) continue;
        const moment = Date.parse(due) - Number(configValue(trigger.node, 'before')) * 1000;
        if (now < moment || now > moment + DAY || !claim(trigger, task.task_id, due)) continue;
      } else {
        // Tasks waiting for tasks fire when the last one is done; here, those whose last event has just started.
        const starts = task.dependency_event_ids.map((id) => Date.parse(scope.events.get(id) ?? ''));
        if (!starts.length || !isReady(task, byId, scope.events, now) || now - Math.max(...starts) > DAY || !claim(trigger, task.task_id, 'ready')) continue;
      }
      await fire(trigger, task, {}, []);
    }
  }
}

const MIN_SYNC_MS = 5 * 60_000;
/** Tasks outputs syncing by themselves, each at its own pace. */
export async function syncTaskOutputs(now = Date.now()): Promise<void> {
  for (const { environmentId, graph, node } of activeNodes(['output.tasks'], undefined, 'auto')) {
    const last = store().prepare('SELECT synced_at FROM task_output_syncs WHERE graph_id = ? AND node_id = ?').get(graph.id, node.id) as { synced_at: string } | undefined;
    if (last && now - Date.parse(last.synced_at) < Math.max(MIN_SYNC_MS, Number(configValue(node, 'every')) * 1000)) continue;
    let error: string | null = null;
    try {
      const { failed } = await applyOutput({ environmentId, ...graphScope(environmentId, graph.id), owner: graph.created_by }, graph.id, node.id);
      if (failed.length) error = `${failed[0].key}: ${failed[0].error}`;
    } catch (reason) { error = reason instanceof Error ? reason.message : 'The sync failed.'; }
    if (!store().prepare('SELECT 1 FROM graphs WHERE id = ?').get(graph.id)) continue;
    store().prepare(`INSERT INTO task_output_syncs (graph_id, node_id, synced_at, error) VALUES (?, ?, ?, ?)
      ON CONFLICT(graph_id, node_id) DO UPDATE SET synced_at = excluded.synced_at, error = excluded.error`).run(graph.id, node.id, new Date(now).toISOString(), error);
  }
}

let queue: Promise<void> = Promise.resolve();
const enqueue = (work: () => Promise<void>) => {
  queue = queue.then(work).catch((error: unknown) => { console.error('[automations] failed', error); });
};
/** Resolves once every automation under way, and those they caused, is over. */
export async function automationsSettled(): Promise<void> {
  for (let seen: Promise<void> | null = null; seen !== queue;) { seen = queue; await seen; }
}

export function startTaskAutomations(): () => void {
  const stopListening = onTaskChange((change) => enqueue(() => handle(change)));
  let checking = false;
  const timer = setInterval(() => {
    if (checking) return;
    checking = true;
    enqueue(() => checkTimedTriggers().finally(() => { checking = false; }));
  }, TICK_MS);
  timer.unref();
  // Apart from the queue: a slow mailbox or API must not hold up the automations.
  let syncing = false;
  const syncTimer = setInterval(() => {
    if (syncing) return;
    syncing = true;
    void syncTaskOutputs().catch((error: unknown) => { console.error('[automations] sync failed', error); }).finally(() => { syncing = false; });
  }, TICK_MS);
  syncTimer.unref();
  return () => { stopListening(); clearInterval(timer); clearInterval(syncTimer); };
}

// ── Boards opened in Graph ──────────────────────────────────────────────────────

export type TaskAutomation = {
  graphId: string; graphName: string; nodeId: string; label: string; active: boolean;
  lastRun: { taskTitle: string | null; error: string | null; at: string } | null;
};

const graphsOf = (environmentId: string): Graph[] =>
  (store().prepare(`SELECT id FROM graphs WHERE environment_id = ? AND (document LIKE '%"tasks.%' OR document LIKE '%"output.tasks"%') ORDER BY updated_at DESC`).all(environmentId) as { id: string }[])
    .map((row) => getGraph(environmentId, row.id));

/** The triggers that apply to a board (its own, and those set to every board), and the outputs adding tasks to it. */
export function boardAutomations(environmentId: string, boardId: string): TaskAutomation[] {
  getBoard(boardId, environmentId);
  return graphsOf(environmentId).flatMap((graph) => graph.document.nodes
    .filter((node) => node.kind === 'output.tasks' ? node.config.boardId === boardId
      : node.kind.startsWith('tasks.on-') && (!node.config.boardId || node.config.boardId === boardId))
    .map((node) => {
      const output = node.kind === 'output.tasks';
      const last = (output
        ? store().prepare('SELECT NULL AS title, error, synced_at AS at FROM task_output_syncs WHERE graph_id = ? AND node_id = ?')
        : store().prepare('SELECT task_title AS title, error, created_at AS at FROM task_automation_runs WHERE graph_id = ? AND node_id = ? ORDER BY run_id DESC LIMIT 1')
      ).get(graph.id, node.id) as { title: string | null; error: string | null; at: string } | undefined;
      return {
        graphId: graph.id, graphName: graph.name, nodeId: node.id, label: node.label || (output ? 'Add tasks automatically' : definitionsByKind.get(node.kind)!.label),
        active: configValue(node, output ? 'auto' : 'active') === true, lastRun: last ? { taskTitle: last.title, error: last.error, at: last.at } : null,
      };
    }));
}

export function setAutomationActive(environmentId: string, graphId: string, nodeId: string, active: unknown, by?: string): void {
  if (typeof active !== 'boolean') throw new GraphError('active must be true or false.');
  const { document } = getGraph(environmentId, graphId);
  const target = document.nodes.find((node) => node.id === nodeId && (node.kind.startsWith('tasks.on-') || node.kind === 'output.tasks'));
  if (!target) throw new GraphError('Automation not found.', 404);
  const key = target.kind === 'output.tasks' ? 'auto' : 'active';
  updateGraph(environmentId, graphId, { document: { ...document, nodes: document.nodes.map((node) => node === target ? { ...node, config: { ...node.config, [key]: active } } : node) } }, undefined, by);
}

/** The graph of a board: the last one edited that names it among those `visible` to the reader, else a new one to start from. */
export function openBoardGraph(environmentId: string, owner: string, boardId: string, scope?: GraphScope, visible?: Set<string>): { graphId: string; created: boolean } {
  const board = getBoard(boardId, environmentId);
  const existing = graphsOf(environmentId).find((graph) => (!visible || visible.has(graph.id)) && graph.document.nodes.some((node) => node.config.boardId === boardId));
  if (existing) return { graphId: existing.id, created: false };
  const done = board.lists.find((list) => list.status === 'done');
  const graph = createGraph(environmentId, owner, {
    name: `${board.name} automations`.slice(0, 120), description: `What happens on its own on the board ${board.name}.`,
    document: {
      nodes: [
        { id: 'created', kind: 'tasks.on-create', x: 0, y: 0, config: { boardId, active: false } },
        { id: 'label', kind: 'tasks.label', x: 320, y: 0, config: { mode: 'add', ...(board.labels[0] ? { labelId: board.labels[0].label_id } : {}) } },
        { id: 'moved', kind: 'tasks.on-move', x: 0, y: 208, config: { boardId, active: false, ...(done ? { toListId: done.list_id } : {}) } },
        { id: 'comment', kind: 'tasks.comment', x: 320, y: 208, config: { text: 'Moved from {previous_list} to {list} by {by}.' } },
      ],
      edges: [
        { id: 'w-created-label', from: 'created', fromPin: 'rows', to: 'label', toPin: 'rows' },
        { id: 'w-moved-comment', from: 'moved', fromPin: 'rows', to: 'comment', toPin: 'rows' },
      ],
      annotations: [{ id: 'help', type: 'note', x: 0, y: -128, width: 568, height: 88, color: 'amber',
        text: 'Two examples, both off. Change them or add your own, then turn on "Active" in the settings of a trigger.' }],
    },
  }, scope);
  return { graphId: graph.id, created: true };
}
