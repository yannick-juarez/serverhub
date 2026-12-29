import type { StoredTask } from '../storage/storage.service';
import { getMemberNames } from '../environments/environments.service';
import { getBoard } from '../tasks/boards.service';
import { withinChain } from '../tasks/tasks.events';
import { createTask, listTasks, updateTask, type TaskPatch } from '../tasks/tasks.service';
import { asText, type Row, type RowSet } from './graphs.engine';
import { GraphError, saveSyncLink, syncLinks, type GraphDocument } from './graphs.store';
import type { ApplyResult } from './graphs.sinks';

/** New tasks one sync adds at most, so a wrong query cannot flood a board; the next sync goes on. */
const MAX_NEW = 200;
const MAX_FAILURES = 50;

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
const strings = (value: unknown): string[] => Array.isArray(value) ? value.map(asText).filter(Boolean) : [];

/** Tasks read from Tasks would come back as new ones at every sync. */
function assertOtherSource(document: GraphDocument, nodeId: string): void {
  const before = new Set([nodeId]);
  for (const id of before) for (const edge of document.edges) if (edge.to === id) before.add(edge.from);
  if (document.nodes.some((node) => before.has(node.id) && node.id !== nodeId && node.kind.startsWith('tasks.'))) {
    throw new GraphError('This output brings other data into Tasks: to create tasks from tasks, use "Create task" after a trigger.');
  }
}

/** Turns bound rows into tasks of a board. Each row keeps its task from one sync to the next, by its key. */
export async function syncTasks(graph: { id: string; name: string; document: GraphDocument }, nodeId: string, environmentId: string, data: RowSet, config: {
  boardId: string; listId: string; update: boolean;
}): Promise<ApplyResult> {
  assertOtherSource(graph.document, nodeId);
  if (!config.boardId) throw new GraphError('Choose the board receiving these tasks.');
  const board = getBoard(config.boardId, environmentId);
  const list = config.listId ? board.lists.find((item) => item.list_id === config.listId) : board.lists[0];
  if (!list) throw new GraphError('This column no longer exists: choose another one.', 404);

  const members = [...getMemberNames(environmentId)];
  const links = syncLinks(graph.id, nodeId);
  const tasks = new Map((await listTasks(environmentId, { archived: true })).map((task) => [task.task_id, task]));
  const actor = `Graph: ${graph.name}`;
  const result: ApplyResult = { kind: 'tasks', created: 0, updated: 0, failed: [], boardId: board.board_id };
  const fail = (record: Row, error: unknown) => {
    if (result.failed.length < MAX_FAILURES) result.failed.push({ key: asText(record.title) || asText(record.key), error: (error as Error).message });
  };
  const unknown = new Set<string>();
  const seen = new Set<string>();
  let removed = 0;
  let waiting = 0;

  /** What the row gives; fields it leaves empty are not touched. */
  const fieldsOf = (record: Row, previous?: StoredTask): TaskPatch => {
    const pick = <T extends { id: string; name: string }>(wanted: string[], known: T[], what: string) => wanted.flatMap((name) => {
      const found = known.find((item) => same(item.name, name));
      if (!found) unknown.add(`${what} "${name}"`);
      return found ? [found.id] : [];
    });
    const labels = pick(strings(record.labels), board.labels.map((label) => ({ id: label.label_id, name: label.name })), 'label');
    const people = pick(strings(record.members), members.map(([id, name]) => ({ id, name })), 'member');
    const number = (value: unknown, min: number, max: number) => typeof value === 'number' ? Math.min(max, Math.max(min, Math.round(value))) : undefined;
    const [priority, duration] = [number(record.priority, 0, 10), number(record.duration, 5, 60 * 24 * 365)];
    return {
      title: asText(record.title).replace(/\s+/g, ' ').trim().slice(0, 500),
      ...(asText(record.notes).trim() ? { notes: asText(record.notes).trim().slice(0, 20_000) } : {}),
      ...(record.deadline ? { deadline: new Date(asText(record.deadline)).toISOString(), deadline_event_id: null } : {}),
      ...(priority === undefined ? {} : { priority }), ...(duration === undefined ? {} : { duration_minutes: duration }),
      ...(asText(record.location) ? { location: asText(record.location).slice(0, 500) } : {}),
      // Labels and members added by hand stay; a task on another board has other labels.
      ...(labels.length && (!previous || previous.board_id === board.board_id) ? { label_ids: [...new Set([...(previous?.label_ids ?? []), ...labels])] } : {}),
      ...(people.length ? { assignee_ids: [...new Set([...(previous?.assignee_ids ?? []), ...people])] } : {}),
    };
  };

  // The chain is empty: automations react to these tasks as to any others.
  await withinChain([], async () => {
    for (const record of data.rows) {
      const key = asText(record.key);
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const linked = links.get(key);
        if (linked) {
          const previous = tasks.get(linked);
          // Deleted by someone: it is not brought back.
          if (!previous) { removed++; continue; }
          if (!config.update) continue;
          const patch = Object.fromEntries(Object.entries(fieldsOf(record, previous))
            .filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(previous[field as keyof StoredTask] ?? null))) as TaskPatch;
          if (Object.keys(patch).length) { await updateTask(linked, patch, environmentId, actor); result.updated++; }
          continue;
        }
        if (result.created >= MAX_NEW) { waiting++; continue; }
        const wanted = asText(record.column).trim();
        const column = wanted ? board.lists.find((item) => same(item.name, wanted)) : list;
        if (!column) unknown.add(`column "${wanted}"`);
        const fields = fieldsOf(record);
        const task = await createTask({
          notes: null, type: 'dynamic', calendar_id: null, color: null, location: null, location_lat: null, location_lon: null,
          started_at: null, completed_at: null, start_at: null, end_at: null, all_day: false, allows_overlap: false, duration_minutes: null,
          deadline: null, deadline_event_id: null, mask_id: null, dependencies: [], dependency_event_ids: [], priority: 0, target_count: null, current_count: null,
          recurrence_days: [], recurrence_time: null, recurrence_start: null, recurrence_end: null, recurrence_timezone: null,
          ...fields, title: fields.title!, status: (column ?? list).status, list_id: (column ?? list).list_id,
        }, environmentId, actor);
        saveSyncLink(graph.id, nodeId, key, task.task_id);
        links.set(key, task.task_id);
        tasks.set(task.task_id, task);
        result.created++;
      } catch (error) { fail(record, error); }
    }
    // Requirements last: a row may wait for one further down.
    for (const record of data.rows) {
      const task = tasks.get(links.get(asText(record.key)) ?? '');
      const required = strings(record.requires).map((key) => links.get(key)).filter((id): id is string => !!id && tasks.has(id));
      if (!task || required.every((id) => task.dependencies.includes(id))) continue;
      try { await updateTask(task.task_id, { dependencies: [...new Set([...task.dependencies, ...required])] }, environmentId, actor); } catch (error) { fail(record, error); }
    }
  });
  result.notes = [
    ...(waiting ? [`${waiting} more to add: sync again (${MAX_NEW} new tasks at a time).`] : []),
    ...(removed ? [`${removed} deleted in Tasks, not added again.`] : []),
    ...(unknown.size ? [`Not on this board: ${[...unknown].slice(0, 5).join(', ')}${unknown.size > 5 ? '…' : ''}.`] : []),
  ];
  return result;
}
