import type { StoredTask } from '../storage/storage.service';
import { readStorageSync } from '../storage/db';
import { getMemberNames } from '../environments/environments.service';
import { getList, listBoards, tasksDb, type FullTaskBoard } from '../tasks/boards.service';
import { touchTasks } from '../tasks/tasks.events';
import * as tasks from '../tasks/tasks.service';
import { configValue } from './graphs.catalog';
import type { Row, RowSet, RunContext } from './graphs.engine';
import { GraphError, type GraphNode } from './graphs.store';
import { fill } from './graphs.template';

/**
 * Tasks nodes: triggers, the tasks of a board, and actions on them. Actions only write when a trigger fired
 * (`context.automation`, set by graphs.automations.ts); everywhere else, the editor included, they show what they would do.
 */
export type Automation = {
  /** The trigger that fired, and the rows it gives. */
  nodeId: string;
  rows: Row[];
  /** Nodes fed by that trigger: only these may write. */
  live: Set<string>;
  actor: string;
  /** Whose usage, notes and contacts these are: who runs the graph, or its author when it runs by itself. */
  owner: string;
  graph: { id: string; name: string };
  /** Loops remember the rows they handled, except after a Tasks trigger: the same task may come again. */
  source: 'trigger' | 'manual' | 'schedule';
  /** Set by actions as soon as they change something, for the row being handled. */
  wrote?: boolean;
};

export const TASK_COLUMNS = ['id', 'title', 'status', 'list', 'board', 'priority', 'deadline', 'labels', 'members', 'notes', 'duration_minutes',
  'location', 'requirements', 'checklist', 'created_at', 'completed_at', 'previous_list', 'changed', 'by'];
/** Rows one action handles at most, so a wrong wire cannot rewrite a whole environment. */
export const MAX_ACTION_ROWS = 200;
export const PREVIEW_ONLY = 'Preview only: this happens when a trigger fires or you run the graph for real.';

type Scope = { boards: FullTaskBoard[]; members: Map<string, string>; events: Map<string, string> };
export function taskScope(environmentId: string): Scope {
  return {
    boards: listBoards(environmentId), members: getMemberNames(environmentId),
    events: new Map(readStorageSync(tasksDb()).calendar.events.map((event) => [event.event_id, event.start_at])),
  };
}

/** When a task is due: the start of the event it is linked to, else its own date. */
export const dueOf = (task: StoredTask, scope: Scope): string | null =>
  (task.deadline_event_id ? scope.events.get(task.deadline_event_id) : null) ?? task.deadline;

export function taskRow(task: StoredTask, scope: Scope, extra: Row = {}): Row {
  const board = scope.boards.find((item) => item.board_id === task.board_id);
  const items = (task.checklists ?? []).flatMap((list) => list.items);
  return {
    id: task.task_id, title: task.title, status: task.status,
    list: board?.lists.find((list) => list.list_id === task.list_id)?.name ?? null, board: board?.name ?? null,
    priority: task.priority, deadline: dueOf(task, scope),
    labels: (board?.labels ?? []).filter((label) => task.label_ids?.includes(label.label_id)).map((label) => label.name).join(', '),
    members: (task.assignee_ids ?? []).map((id) => scope.members.get(id)).filter(Boolean).join(', '),
    notes: task.notes, duration_minutes: task.duration_minutes, location: task.location,
    requirements: task.dependencies.length + task.dependency_event_ids.length,
    checklist: items.length ? `${items.filter((item) => item.done).length}/${items.length}` : '',
    created_at: task.created_at, completed_at: task.completed_at, previous_list: null, changed: null, by: null, ...extra,
  };
}

const tasksSet = (rows: Row[]): RowSet => ({ type: 'tasks', columns: TASK_COLUMNS, rows });
const text = (config: Record<string, unknown>, key: string) => typeof config[key] === 'string' ? (config[key] as string).trim() : '';
const requireList = (environmentId: string, id: string) => {
  if (!id) throw new GraphError('Choose a column.');
  return getList(id, environmentId);
};

/** The settings of a trigger a task must match, whatever the trigger. */
export function triggerAccepts(node: GraphNode, task: StoredTask): boolean {
  const board = text(node.config, 'boardId');
  return !board || board === task.board_id;
}

export async function taskNode(node: GraphNode, input: RowSet | undefined, context: RunContext, warnings: string[]): Promise<RowSet> {
  const { environmentId } = context;
  const { config } = node;

  if (node.kind.startsWith('tasks.on-')) {
    if (context.automation) return tasksSet(context.automation.nodeId === node.id ? context.automation.rows : []);
    // In the editor: one task to preview the next nodes with.
    const scope = taskScope(environmentId);
    const wanted = text(config, 'example').toLowerCase();
    const candidates = (await tasks.listTasks(environmentId)).filter((task) => triggerAccepts(node, task))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const example = wanted ? candidates.find((task) => task.title.toLowerCase().includes(wanted)) : candidates[0];
    if (configValue(node, 'active') !== true) warnings.push('This trigger is off: turn on "Active" once the graph does what you want.');
    if (!example) warnings.push(wanted ? 'No task has this name.' : 'No task to preview with yet.');
    return tasksSet(example ? [taskRow(example, scope)] : []);
  }

  if (node.kind === 'tasks.list') {
    const board = text(config, 'boardId');
    const status = String(configValue(node, 'status'));
    const scope = taskScope(environmentId);
    const found = (await tasks.listTasks(environmentId)).filter((task) => (!board || task.board_id === board)
      && (status === 'all' || (status === 'open' ? task.status === 'todo' || task.status === 'in_progress' : task.status === status)));
    return tasksSet(found.sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((task) => taskRow(task, scope)));
  }

  // ── Actions ──
  if (!input) throw new GraphError('Connect the tasks input.');
  const live = context.automation?.live.has(node.id) ? context.automation : null;
  if (input.rows.length > MAX_ACTION_ROWS) throw new GraphError(`An action handles at most ${MAX_ACTION_ROWS} rows at once: filter them first.`);
  if (!live && !context.automation) warnings.push(PREVIEW_ONLY);
  const actor = live?.actor ?? '';
  const memberId = text(config, 'memberId');

  if (node.kind === 'tasks.create') {
    const list = requireList(environmentId, text(config, 'listId'));
    const link = String(configValue(node, 'link'));
    const rows: Row[] = [];
    for (const row of input.rows) {
      const title = fill(text(config, 'title') || 'New task', row).slice(0, 500);
      if (!title) { warnings.push('A row gave an empty title: no task for it.'); continue; }
      const source = input.type === 'tasks' && typeof row.id === 'string' ? row.id : null;
      const notes = fill(text(config, 'notes'), row).slice(0, 20_000) || null;
      if (!live) { rows.push({ ...Object.fromEntries(TASK_COLUMNS.map((name) => [name, null])), title, notes, list: list.name, status: list.status }); continue; }
      live.wrote = true;
      const created = await tasks.createTask({
        title, notes, type: 'dynamic', status: list.status, list_id: list.list_id, calendar_id: null, color: null,
        location: null, location_lat: null, location_lon: null, started_at: null, completed_at: null, start_at: null, end_at: null,
        all_day: false, allows_overlap: false, duration_minutes: Number(config.duration) >= 5 ? Math.round(Number(config.duration)) : null,
        deadline: null, deadline_event_id: null, mask_id: null, dependencies: link === 'after' && source ? [source] : [], dependency_event_ids: [],
        priority: 0, target_count: null, current_count: null, recurrence_days: [], recurrence_time: null, recurrence_start: null,
        recurrence_end: null, recurrence_timezone: null,
      }, environmentId, actor);
      if (link === 'before' && source) {
        const waiting = (await tasks.listTasks(environmentId)).find((task) => task.task_id === source);
        if (waiting) await tasks.updateTask(source, { dependencies: [...waiting.dependencies, created.task_id] }, environmentId, actor);
      }
      rows.push(taskRow(created, taskScope(environmentId)));
    }
    return tasksSet(rows);
  }

  /** What the action does to one task, and how its row reads in a preview. */
  const plan = ((): { apply: (task: StoredTask, row: Row) => Promise<unknown>; show: (row: Row) => Row } => {
    const patch = (make: (task: StoredTask, row: Row) => tasks.TaskPatch) => (task: StoredTask, row: Row) => tasks.updateTask(task.task_id, make(task, row), environmentId, actor);
    switch (node.kind) {
      case 'tasks.move': {
        const list = requireList(environmentId, text(config, 'listId'));
        return {
          apply: async (task) => {
            if (task.list_id === list.list_id) return;
            const first = configValue(node, 'position') === 'top'
              ? (await tasks.listTasks(environmentId)).filter((item) => item.list_id === list.list_id).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0] : undefined;
            await tasks.moveTask(task.task_id, list.list_id, first?.task_id ?? null, environmentId, actor);
          },
          show: () => ({ list: list.name, status: list.status }),
        };
      }
      case 'tasks.update': {
        const [title, notes] = [text(config, 'title'), text(config, 'notes')];
        const priority = typeof config.priority === 'number' ? Math.min(10, Math.max(0, Math.round(config.priority))) : undefined;
        const duration = Number(config.duration) >= 5 ? Math.round(Number(config.duration)) : undefined;
        if (!title && !notes && priority === undefined && duration === undefined) throw new GraphError('Fill in at least one field to change.');
        const values = (row: Row, previous: unknown) => ({
          ...(title && fill(title, row) ? { title: fill(title, row).slice(0, 500) } : {}),
          ...(notes ? { notes: [previous, fill(notes, row)].filter(Boolean).join('\n').slice(0, 20_000) } : {}),
          ...(priority === undefined ? {} : { priority }), ...(duration === undefined ? {} : { duration_minutes: duration }),
        });
        return { apply: patch((task, row) => values(row, task.notes)), show: (row) => values(row, row.notes) };
      }
      case 'tasks.deadline': {
        const deadline = configValue(node, 'mode') === 'clear' ? null : new Date(Date.now() + Number(configValue(node, 'delay')) * 1000).toISOString();
        return { apply: patch(() => ({ deadline, deadline_event_id: null })), show: () => ({ deadline }) };
      }
      case 'tasks.label': {
        const id = text(config, 'labelId');
        const board = taskScope(environmentId).boards.find((item) => item.labels.some((label) => label.label_id === id));
        const label = board?.labels.find((item) => item.label_id === id);
        if (!board || !label) throw new GraphError(id ? 'This label no longer exists.' : 'Choose a label.');
        const remove = configValue(node, 'mode') === 'remove';
        return {
          apply: async (task, row) => {
            if (task.board_id !== board.board_id) { warnings.push(`"${row.title}" is on another board than the label.`); return; }
            const others = (task.label_ids ?? []).filter((item) => item !== id);
            await tasks.updateTask(task.task_id, { label_ids: remove ? others : [...others, id] }, environmentId, actor);
          },
          show: (row) => {
            const others = String(row.labels ?? '').split(', ').filter((name) => name && name !== label.name);
            return { labels: (remove ? others : [...others, label.name]).join(', ') };
          },
        };
      }
      case 'tasks.assign': {
        const mode = String(configValue(node, 'mode'));
        const name = getMemberNames(environmentId).get(memberId);
        if (mode !== 'clear' && !name) throw new GraphError(memberId ? 'This person is no longer a member.' : 'Choose a member.');
        const change = <T>(current: T[], one: T): T[] => mode === 'clear' ? [] : mode === 'replace' ? [one]
          : mode === 'remove' ? current.filter((item) => item !== one) : [...new Set([...current, one])];
        return {
          apply: patch((task) => ({ assignee_ids: change(task.assignee_ids ?? [], memberId) })),
          show: (row) => ({ members: change(String(row.members ?? '').split(', ').filter(Boolean), name ?? '').join(', ') }),
        };
      }
      case 'tasks.comment': {
        const body = text(config, 'text');
        if (!body) throw new GraphError('Write the comment.');
        return {
          apply: async (task, row) => { const comment = fill(body, row).slice(0, 5000); if (comment) tasks.addComment(task.task_id, actor, comment, environmentId); },
          show: () => ({}),
        };
      }
      case 'tasks.delete': return { apply: async (task) => { await tasks.deleteTask(task.task_id, environmentId); }, show: () => ({}) };
      case 'tasks.archive': return { apply: patch(() => ({ archived: true })), show: () => ({}) };
      default: throw new GraphError(`Unsupported node: ${node.kind}.`);
    }
  })();

  if (!live) return { ...input, rows: input.rows.map((row) => ({ ...row, ...plan.show(row) })) };
  for (const row of input.rows) {
    const task = (await tasks.listTasks(environmentId, { archived: true })).find((item) => item.task_id === row.id);
    if (task) { live.wrote = true; await plan.apply(task, row); } else warnings.push(`"${String(row.title)}" no longer exists.`);
  }
  // A comment alone does not count as a change of the task.
  touchTasks(environmentId);
  const scope = taskScope(environmentId);
  const current = new Map((await tasks.listTasks(environmentId, { archived: true })).map((task) => [task.task_id, task]));
  return { ...input, rows: input.rows.map((row) => {
    const task = current.get(String(row.id));
    return task ? { ...row, ...taskRow(task, scope, { previous_list: row.previous_list, changed: row.changed, by: row.by }) } : row;
  }) };
}
