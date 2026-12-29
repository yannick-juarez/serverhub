import { readStorageSync, readTasks, saveTasks } from '../storage/db';
import { newId } from '../storage/ids';
import type { StoredTask, TaskStatus } from '../storage/storage.service';
import { emitTaskChange } from './tasks.events';
import { inScope, isMaskVisible, notFound, scopedCalendarIds } from '../calendar/scope';
import {
  archivedBoardIds, boardLabels, boardLists, ensureBoard, firstPosition, getList, httpError, nextPosition,
  releasePlannedEvents, removeTasks, saveList, tasksDb, type ListInput, type TaskList,
} from './boards.service';

export type TaskInput = Omit<StoredTask, 'task_id' | 'created_at' | 'updated_at'>;
export type TaskPatch = Partial<Omit<TaskInput, 'environment_id' | 'started_at' | 'completed_at' | 'board_id' | 'position' | 'archived_at'>>
  & { archived?: boolean };

const STEP = 1024;

function findTask(tasks: StoredTask[], taskId: string, environmentId?: string): StoredTask {
  const task = tasks.find((item) => item.task_id === taskId && inScope(item.environment_id, environmentId));
  if (!task) throw notFound('Task not found');
  return task;
}

function assertReferences(task: { calendar_id?: string | null; mask_id?: string | null }, environmentId?: string): void {
  if (environmentId === undefined || (!task.calendar_id && !task.mask_id)) return;
  const { calendar } = readStorageSync(tasksDb());
  if (task.calendar_id && !scopedCalendarIds(calendar.calendars, environmentId).has(task.calendar_id)) throw notFound('Calendar not found');
  if (task.mask_id && !calendar.masks.some((mask) => mask.mask_id === task.mask_id && isMaskVisible(mask, environmentId))) {
    throw notFound('Mask not found');
  }
}

function assertNoDependencyCycle(tasks: StoredTask[], taskId: string, dependencies: string[]): void {
  const byId = new Map(tasks.map((task) => [task.task_id, task]));
  const queue = [...dependencies];
  const seen = new Set<string>();
  while (queue.length) {
    const id = queue.pop()!;
    if (id === taskId) throw httpError('A task cannot depend on itself, directly or through its prerequisites.', 400);
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(byId.get(id)?.dependencies ?? []));
  }
}

// ─── Activity ─────────────────────────────────────────────────────────────────

function logActivity(taskId: string, actor: string, action: string, detail: string | null = null): void {
  tasksDb().prepare('INSERT INTO task_activity (task_id, actor, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(taskId, actor, action, detail, new Date().toISOString());
}

export type TaskComment = { comment_id: string; task_id: string; author: string; body: string; created_at: string };
export type TaskActivity = { activity_id: number; task_id: string; actor: string; action: string; detail: string | null; created_at: string };

export function getHistory(taskId: string, environmentId?: string): { comments: TaskComment[]; activity: TaskActivity[] } {
  const db = tasksDb();
  findTask(readTasks(db), taskId, environmentId);
  return {
    comments: db.prepare('SELECT * FROM task_comments WHERE task_id = ? ORDER BY created_at DESC, rowid DESC').all(taskId) as TaskComment[],
    activity: db.prepare('SELECT * FROM task_activity WHERE task_id = ? ORDER BY activity_id DESC LIMIT 100').all(taskId) as TaskActivity[],
  };
}

export function addComment(taskId: string, author: string, body: string, environmentId?: string): TaskComment {
  const db = tasksDb();
  findTask(readTasks(db), taskId, environmentId);
  const comment: TaskComment = { comment_id: newId(), task_id: taskId, author, body, created_at: new Date().toISOString() };
  db.prepare('INSERT INTO task_comments (comment_id, task_id, author, body, created_at) VALUES (@comment_id, @task_id, @author, @body, @created_at)')
    .run(comment);
  return comment;
}

export function deleteComment(commentId: string, actor: { username: string; is_admin: boolean }, environmentId?: string): void {
  const db = tasksDb();
  const comment = db.prepare('SELECT * FROM task_comments WHERE comment_id = ?').get(commentId) as TaskComment | undefined;
  if (!comment) throw notFound('Comment not found');
  findTask(readTasks(db), comment.task_id, environmentId);
  if (comment.author !== actor.username && !actor.is_admin) throw httpError('Only its author can delete a comment.', 403);
  db.prepare('DELETE FROM task_comments WHERE comment_id = ?').run(commentId);
}

export function commentCounts(): Map<string, number> {
  return new Map((tasksDb().prepare('SELECT task_id, COUNT(*) AS count FROM task_comments GROUP BY task_id').all() as { task_id: string; count: number }[])
    .map((row) => [row.task_id, row.count]));
}

// ─── Status ───────────────────────────────────────────────────────────────────

/** The execution times and counter that go with a status. */
function withStatus(task: StoredTask, status: TaskStatus, now: string): StoredTask {
  let count = task.current_count;
  if (task.target_count != null && status !== task.status) {
    if (status === 'done') count = task.target_count;
    else if (task.status === 'done' && (count ?? 0) >= task.target_count) count = 0;
  }
  const times = status === task.status ? {}
    : status === 'in_progress' ? { started_at: now, completed_at: null }
      : status === 'done' ? { started_at: task.started_at ?? now, completed_at: now }
        : status === 'todo' ? { started_at: null, completed_at: null }
          : { completed_at: null };
  return { ...task, ...times, status, current_count: count };
}

/** Puts a card whose status changed outside the board in the first list of that status; it stays put when there is none. */
function followStatus(task: StoredTask): StoredTask {
  if (!task.board_id) return task;
  const lists = boardLists(task.board_id);
  if (lists.find((list) => list.list_id === task.list_id)?.status === task.status) return task;
  const list = lists.find((item) => item.status === task.status);
  return list ? { ...task, list_id: list.list_id, position: firstPosition() } : task;
}

function listName(listId: string | null | undefined): string {
  const row = tasksDb().prepare('SELECT name FROM task_lists WHERE list_id = ?').get(listId ?? '') as { name: string } | undefined;
  return row?.name ?? '—';
}

function logMove(before: StoredTask, after: StoredTask, actor: string): void {
  if (before.list_id !== after.list_id) logActivity(after.task_id, actor, 'moved', `${listName(before.list_id)} → ${listName(after.list_id)}`);
  else if (before.status !== after.status) logActivity(after.task_id, actor, 'status', after.status);
}

/** Upcoming generated slots are freed once the task no longer has to be done. */
function releaseIfClosed(before: StoredTask, after: StoredTask): void {
  const open = (task: StoredTask) => !task.archived_at && (task.status === 'todo' || task.status === 'in_progress');
  if (open(before) && !open(after)) releasePlannedEvents([after.task_id]);
}

// ─── Tasks ────────────────────────────────────────────────────────────────────

/** `archived` also returns the archived cards and those of archived boards. */
export async function listTasks(environmentId?: string, { archived = false } = {}): Promise<StoredTask[]> {
  const closedBoards = archivedBoardIds();
  return readTasks(tasksDb()).filter((task) => inScope(task.environment_id, environmentId)
    && (archived || (!task.archived_at && !(task.board_id && closedBoards.has(task.board_id)))));
}

export async function createTask(payload: TaskInput, environmentId?: string, actor = 'system'): Promise<StoredTask> {
  const db = tasksDb();
  const saved = db.transaction(() => {
    assertReferences(payload, environmentId);
    const now = new Date().toISOString();
    const targetCount = payload.target_count != null && payload.target_count > 0 ? Math.floor(payload.target_count) : null;
    const currentCount = targetCount == null ? null : Math.max(0, Math.min(Math.floor(payload.current_count ?? 0), targetCount));

    // The chosen list decides the status; otherwise the status decides the list of the default board.
    let list: TaskList | undefined;
    if (payload.list_id) list = getList(payload.list_id, environmentId);
    else if (environmentId !== undefined) {
      const lists = boardLists(ensureBoard(environmentId));
      list = lists.find((item) => item.status === payload.status) ?? lists[0];
    }
    const status: TaskStatus = payload.list_id && list ? list.status
      : targetCount != null && currentCount != null ? (currentCount >= targetCount ? 'done' : currentCount > 0 ? 'in_progress' : 'todo')
        : payload.status;
    if (!payload.list_id && list && list.status !== status) {
      list = boardLists(list.board_id).find((item) => item.status === status) ?? list;
    }
    const labels = list ? new Set(boardLabels(list.board_id).map((label) => label.label_id)) : null;

    const created: StoredTask = {
      ...payload,
      task_id: newId(),
      created_at: now,
      updated_at: now,
      environment_id: environmentId ?? payload.environment_id ?? null,
      status,
      target_count: targetCount,
      current_count: targetCount != null && status === 'done' ? targetCount : currentCount,
      started_at: status === 'in_progress' || status === 'done' ? now : null,
      completed_at: status === 'done' ? now : null,
      board_id: list?.board_id ?? null,
      list_id: list?.list_id ?? null,
      position: nextPosition(),
      label_ids: (payload.label_ids ?? []).filter((id) => labels?.has(id)),
      assignee_ids: payload.assignee_ids ?? [],
      checklists: payload.checklists ?? [],
      archived_at: null,
    };
    saveTasks(db, [created]);
    logActivity(created.task_id, actor, 'created', list?.name ?? null);
    return created;
  })();
  emitTaskChange(null, saved, actor);
  return saved;
}

export async function updateTask(taskId: string, patch: TaskPatch, environmentId?: string, actor = 'system'): Promise<StoredTask> {
  const db = tasksDb();
  const [before, saved] = db.transaction((): [StoredTask, StoredTask] => {
    const tasks = readTasks(db);
    const task = findTask(tasks, taskId, environmentId);
    assertReferences(patch, environmentId);
    if (patch.dependencies) assertNoDependencyCycle(tasks, taskId, patch.dependencies);
    const now = new Date().toISOString();
    const { status: requested, archived, list_id: listId, target_count: target, current_count: count, ...fields } = patch;
    let next: StoredTask = { ...task, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) };

    const requestedTarget = target === undefined ? task.target_count : target;
    const targetCount = requestedTarget != null && requestedTarget > 0 ? Math.floor(requestedTarget) : null;
    const currentCount = targetCount == null ? null
      : Math.max(0, Math.min(Math.floor((count === undefined ? task.current_count : count) ?? 0), targetCount));
    const counted = targetCount != null && currentCount != null
      && (targetCount !== task.target_count || currentCount !== task.current_count);
    next = { ...next, target_count: targetCount, current_count: currentCount };

    // Progress towards a numeric goal sets the status; otherwise the requested one applies.
    let status = requested ?? task.status;
    if (counted && currentCount >= targetCount) status = 'done';
    else if (counted && currentCount > 0) status = 'in_progress';
    else if (counted && ((task.current_count ?? 0) > 0 || status === 'done')) status = 'todo';
    const finished = withStatus(next, status, now);
    next = counted ? { ...finished, current_count: currentCount } : finished;

    if (listId && listId !== task.list_id) next = moveInto(next, getList(listId, environmentId), now);
    else next = followStatus(next);

    if (patch.label_ids && next.board_id) {
      const known = new Set(boardLabels(next.board_id).map((label) => label.label_id));
      next.label_ids = patch.label_ids.filter((id) => known.has(id));
    }
    if (archived !== undefined) next.archived_at = archived ? task.archived_at ?? now : null;
    next.updated_at = now;
    saveTasks(db, [next]);

    logMove(task, next, actor);
    if (task.title !== next.title) logActivity(taskId, actor, 'renamed', next.title);
    if (Boolean(task.archived_at) !== Boolean(next.archived_at)) logActivity(taskId, actor, next.archived_at ? 'archived' : 'restored');
    releaseIfClosed(task, next);
    return [task, next];
  })();
  emitTaskChange(before, saved, actor);
  return saved;
}

/** The task in another list: its status follows, and labels the new board does not know are matched by name or dropped. */
function moveInto(task: StoredTask, list: TaskList, now: string): StoredTask {
  let labels = task.label_ids ?? [];
  if (list.board_id !== task.board_id) {
    const previous = task.board_id ? boardLabels(task.board_id) : [];
    const names = new Set(previous.filter((label) => labels.includes(label.label_id)).map((label) => label.name.toLowerCase()));
    labels = boardLabels(list.board_id).filter((label) => names.has(label.name.toLowerCase())).map((label) => label.label_id);
  }
  return { ...withStatus(task, list.status, now), board_id: list.board_id, list_id: list.list_id, label_ids: labels, position: nextPosition() };
}

/** Moves a card to a list, before another card or at the end. */
export async function moveTask(
  taskId: string, listId: string, beforeTaskId: string | null, environmentId?: string, actor = 'system',
): Promise<StoredTask[]> {
  const db = tasksDb();
  const result = db.transaction(() => {
    const tasks = readTasks(db);
    const task = findTask(tasks, taskId, environmentId);
    const list = getList(listId, environmentId);
    const now = new Date().toISOString();
    const moved = task.list_id === listId ? task : { ...moveInto(task, list, now), updated_at: now };
    const column = tasks.filter((item) => item.list_id === listId && item.task_id !== taskId && !item.archived_at)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0) || a.created_at.localeCompare(b.created_at));
    const index = beforeTaskId ? column.findIndex((item) => item.task_id === beforeTaskId) : -1;
    column.splice(index < 0 ? column.length : index, 0, moved);
    const ordered = column.map((item, order) => ({ ...item, position: (order + 1) * STEP }));
    saveTasks(db, ordered);
    logMove(task, moved, actor);
    releaseIfClosed(task, moved);
    return { task, moved, ordered };
  })();
  if (result.moved !== result.task) emitTaskChange(result.task, result.moved, actor);
  return result.ordered;
}

export async function duplicateTask(taskId: string, environmentId?: string, actor = 'system'): Promise<StoredTask> {
  const task = findTask(readTasks(tasksDb()), taskId, environmentId);
  const lists = task.board_id ? boardLists(task.board_id) : [];
  const list = lists.find((item) => item.list_id === task.list_id && item.status === 'todo') ?? lists.find((item) => item.status === 'todo');
  return createTask({
    ...task, title: `${task.title} (copy)`, status: 'todo', list_id: list?.list_id ?? null,
    current_count: task.target_count == null ? null : 0,
    checklists: (task.checklists ?? []).map((checklist) => ({
      ...checklist, id: newId(), items: checklist.items.map((item) => ({ ...item, id: newId(), done: false })),
    })),
  }, environmentId, actor);
}

export async function startTask(
  taskId: string, replaceTaskId: string | undefined, environmentId?: string, actor = 'system',
): Promise<{ started: StoredTask; completed: StoredTask | null }> {
  const db = tasksDb();
  const { before, started, completed } = db.transaction(() => {
    const { calendar } = readStorageSync(db);
    const scoped = calendar.tasks.filter((task) => inScope(task.environment_id, environmentId));
    const task = findTask(scoped, taskId);
    if (task.status !== 'todo') throw httpError('Task is no longer to do', 409);

    const replaced = replaceTaskId === undefined ? undefined : scoped.find((item) => item.task_id === replaceTaskId);
    if (replaceTaskId !== undefined && !replaced) throw notFound('Task to replace not found');
    if (replaced && replaced.status !== 'in_progress') throw httpError('Task to replace is no longer in progress', 409);

    const now = new Date().toISOString();
    const calendarIds = scopedCalendarIds(calendar.calendars, environmentId);
    if (task.dependencies.some((id) => !scoped.some((item) => item.task_id === id && item.status === 'done'))
      || task.dependency_event_ids.some((id) => {
        const event = calendar.events.find((item) => item.event_id === id && calendarIds.has(item.calendar_id));
        return !event || new Date(event.start_at).getTime() > Date.parse(now);
      })) {
      throw httpError('Task prerequisites are not completed', 409);
    }

    const started = followStatus({ ...withStatus(task, 'in_progress', now), updated_at: now });
    const completed = replaced ? followStatus({ ...withStatus(replaced, 'done', now), updated_at: now }) : null;
    saveTasks(db, completed ? [started, completed] : [started]);
    logMove(task, started, actor);
    if (replaced && completed) {
      logMove(replaced, completed, actor);
      releaseIfClosed(replaced, completed);
    }
    return { before: { task, replaced }, started, completed };
  })();
  emitTaskChange(before.task, started, actor);
  if (before.replaced && completed) emitTaskChange(before.replaced, completed, actor);
  return { started, completed };
}

export async function deleteTask(taskId: string, environmentId?: string): Promise<void> {
  const db = tasksDb();
  db.transaction(() => {
    if (readTasks(db).some((task) => task.task_id === taskId && inScope(task.environment_id, environmentId))) removeTasks([taskId]);
  })();
}

// ─── Lists and their cards ────────────────────────────────────────────────────

/** Changing what a list means changes the status of the cards in it. */
export function updateList(listId: string, environmentId: string, patch: Partial<ListInput>): TaskList {
  const db = tasksDb();
  return db.transaction(() => {
    const list = getList(listId, environmentId);
    const next: TaskList = { ...list, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) };
    saveList(next);
    if (next.status !== list.status) {
      const now = new Date().toISOString();
      const before = readTasks(db).filter((task) => task.list_id === listId && !task.archived_at);
      const after = before.map((task) => ({ ...withStatus(task, next.status, now), updated_at: now }));
      saveTasks(db, after);
      before.forEach((task, index) => releaseIfClosed(task, after[index]));
    }
    return next;
  })();
}

/** Deletes a list. Its cards go to another list of the board, which is required when it holds any. */
export function deleteList(listId: string, environmentId: string, moveTo: string | null): void {
  const db = tasksDb();
  db.transaction(() => {
    const list = getList(listId, environmentId);
    if (boardLists(list.board_id).length <= 1) throw httpError('A board needs at least one list.', 409);
    const cards = readTasks(db).filter((task) => task.list_id === listId)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    if (cards.length) {
      if (!moveTo || moveTo === listId) throw httpError('Choose the list that receives the cards of this one.', 409);
      const target = getList(moveTo, environmentId);
      if (target.board_id !== list.board_id) throw httpError('Choose a list of the same board.', 400);
      const now = new Date().toISOString();
      const start = nextPosition();
      const moved = cards.map((task, index) => ({ ...moveInto(task, target, now), position: start + index * STEP, updated_at: now }));
      saveTasks(db, moved);
      cards.forEach((task, index) => releaseIfClosed(task, moved[index]));
    }
    db.prepare('DELETE FROM task_lists WHERE list_id = ?').run(listId);
  })();
}
