import { getDb, readTasks, saveTasks } from '../storage/db';
import { newId } from '../storage/ids';
import { ensureStorageReady, type StoredTask, type TaskStatus } from '../storage/storage.service';

export type TaskList = {
  list_id: string;
  board_id: string;
  name: string;
  /** What being in this list means for a task: it is what the scheduler of Planning reads. */
  status: TaskStatus;
  color: string | null;
  wip_limit: number | null;
  position: number;
};
export type TaskLabel = { label_id: string; board_id: string; name: string; color: string };
export type TaskBoard = {
  board_id: string;
  environment_id: string;
  name: string;
  description: string | null;
  color: string;
  position: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};
export type FullTaskBoard = TaskBoard & { lists: TaskList[]; labels: TaskLabel[] };
export type ListInput = Pick<TaskList, 'name' | 'status'> & Partial<Pick<TaskList, 'color' | 'wip_limit'>>;

const DEFAULT_LISTS: ListInput[] = [
  { name: 'To do', status: 'todo' },
  { name: 'In progress', status: 'in_progress' },
  { name: 'Done', status: 'done' },
];
const DEFAULT_LABELS = [
  { name: 'Urgent', color: '#ef4444' }, { name: 'Improvement', color: '#22c55e' }, { name: 'Idea', color: '#a855f7' },
];
const STEP = 1024;

export function httpError(message: string, statusCode: number): Error {
  return Object.assign(new Error(message), { statusCode });
}

let readyDb: ReturnType<typeof getDb> | undefined;

/** The database, seeded once per connection (seeding reads the whole storage). */
export function tasksDb(): ReturnType<typeof getDb> {
  const db = getDb();
  if (readyDb !== db) {
    ensureStorageReady();
    readyDb = db;
  }
  return db;
}

// ─── Reading ──────────────────────────────────────────────────────────────────

export function archivedBoardIds(): Set<string> {
  return new Set((tasksDb().prepare('SELECT board_id FROM task_boards WHERE archived_at IS NOT NULL').all() as { board_id: string }[])
    .map((row) => row.board_id));
}

export function boardLists(boardId: string): TaskList[] {
  return tasksDb().prepare('SELECT * FROM task_lists WHERE board_id = ? ORDER BY position, rowid').all(boardId) as TaskList[];
}

export function boardLabels(boardId: string): TaskLabel[] {
  return tasksDb().prepare('SELECT * FROM task_labels WHERE board_id = ? ORDER BY rowid').all(boardId) as TaskLabel[];
}

export function getBoard(boardId: string, environmentId: string): FullTaskBoard {
  const board = tasksDb().prepare('SELECT * FROM task_boards WHERE board_id = ? AND environment_id = ?')
    .get(boardId, environmentId) as TaskBoard | undefined;
  if (!board) throw httpError('Board not found', 404);
  return { ...board, lists: boardLists(boardId), labels: boardLabels(boardId) };
}

/** A list, provided its board belongs to the environment (any environment when undefined). */
export function getList(listId: string, environmentId?: string): TaskList {
  const list = tasksDb().prepare(`SELECT l.* FROM task_lists l JOIN task_boards b ON b.board_id = l.board_id
    WHERE l.list_id = ? AND (? IS NULL OR b.environment_id = ?)`).get(listId, environmentId ?? null, environmentId ?? null) as TaskList | undefined;
  if (!list) throw httpError('List not found', 404);
  return list;
}

export function listBoards(environmentId: string): FullTaskBoard[] {
  ensureBoard(environmentId);
  const boards = tasksDb().prepare('SELECT * FROM task_boards WHERE environment_id = ? ORDER BY position, rowid').all(environmentId) as TaskBoard[];
  return boards.map((board) => ({ ...board, lists: boardLists(board.board_id), labels: boardLabels(board.board_id) }));
}

// ─── Default board ────────────────────────────────────────────────────────────

/**
 * Every environment has an open board, and every task is on one: tasks created before boards existed join the first
 * board, in the list matching their status. Returns that board's id.
 */
export function ensureBoard(environmentId: string): string {
  const db = tasksDb();
  return db.transaction(() => {
    const first = db.prepare('SELECT board_id FROM task_boards WHERE environment_id = ? AND archived_at IS NULL ORDER BY position, rowid LIMIT 1')
      .get(environmentId) as { board_id: string } | undefined;
    const boardId = first?.board_id ?? insertBoard(environmentId, { name: 'My tasks', color: '#3b82f6' }, DEFAULT_LISTS);
    const strays = db.prepare('SELECT 1 FROM calendar_tasks WHERE environment_id = ? AND board_id IS NULL LIMIT 1').get(environmentId);
    if (strays) adoptTasks(environmentId, boardId);
    return boardId;
  })();
}

function adoptTasks(environmentId: string, boardId: string): void {
  const db = tasksDb();
  const strays = readTasks(db).filter((task) => task.environment_id === environmentId && !task.board_id)
    .sort((a, b) => b.priority - a.priority || a.created_at.localeCompare(b.created_at));
  if (strays.some((task) => task.status === 'failed') && !boardLists(boardId).some((list) => list.status === 'failed')) {
    insertList(boardId, { name: 'Failed', status: 'failed' });
  }
  const lists = boardLists(boardId);
  if (!lists.length) { insertList(boardId, DEFAULT_LISTS[0]); lists.push(...boardLists(boardId)); }
  saveTasks(db, strays.map((task, index) => ({
    ...task, board_id: boardId, position: nextPosition() + index * STEP,
    list_id: (lists.find((list) => list.status === task.status) ?? lists[0]).list_id,
  })));
}

/** Position after every card there is, whatever the list. */
export function nextPosition(): number {
  return (tasksDb().prepare('SELECT COALESCE(MAX(position), 0) AS last FROM calendar_tasks').get() as { last: number }).last + STEP;
}

/** Position before every card there is. */
export function firstPosition(): number {
  return (tasksDb().prepare('SELECT COALESCE(MIN(position), 0) AS first FROM calendar_tasks').get() as { first: number }).first - STEP;
}

// ─── Boards ───────────────────────────────────────────────────────────────────

function insertBoard(environmentId: string, input: { name: string; color: string; description?: string | null }, lists: ListInput[]): string {
  const db = tasksDb();
  const boardId = newId();
  const now = new Date().toISOString();
  const { last } = db.prepare('SELECT COALESCE(MAX(position), 0) AS last FROM task_boards WHERE environment_id = ?').get(environmentId) as { last: number };
  db.prepare(`INSERT INTO task_boards (board_id, environment_id, name, description, color, position, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(boardId, environmentId, input.name, input.description ?? null, input.color, last + STEP, now, now);
  for (const list of lists) insertList(boardId, list);
  for (const label of DEFAULT_LABELS) insertLabel(boardId, label);
  return boardId;
}

export function createBoard(
  environmentId: string, input: { name: string; color: string; description?: string | null }, lists: ListInput[] = DEFAULT_LISTS,
): FullTaskBoard {
  const boardId = tasksDb().transaction(() => insertBoard(environmentId, input, lists))();
  return getBoard(boardId, environmentId);
}

export function updateBoard(
  boardId: string, environmentId: string,
  patch: Partial<{ name: string; color: string; description: string | null; archived: boolean }>,
): FullTaskBoard {
  const board = getBoard(boardId, environmentId);
  const now = new Date().toISOString();
  const archivedAt = patch.archived === undefined ? board.archived_at : patch.archived ? board.archived_at ?? now : null;
  tasksDb().prepare('UPDATE task_boards SET name = ?, color = ?, description = ?, archived_at = ?, updated_at = ? WHERE board_id = ?')
    .run(patch.name ?? board.name, patch.color ?? board.color, patch.description === undefined ? board.description : patch.description,
      archivedAt, now, boardId);
  return getBoard(boardId, environmentId);
}

/** Deletes a board with its cards, their comments, and the upcoming events generated from them. */
export function deleteBoard(boardId: string, environmentId: string): void {
  getBoard(boardId, environmentId);
  const db = tasksDb();
  db.transaction(() => {
    removeTasks(readTasks(db).filter((task) => task.board_id === boardId).map((task) => task.task_id));
    db.prepare('DELETE FROM task_boards WHERE board_id = ?').run(boardId);
  })();
}

// ─── Lists ────────────────────────────────────────────────────────────────────

function insertList(boardId: string, input: ListInput): string {
  const listId = newId();
  const { last } = tasksDb().prepare('SELECT COALESCE(MAX(position), 0) AS last FROM task_lists WHERE board_id = ?').get(boardId) as { last: number };
  tasksDb().prepare('INSERT INTO task_lists (list_id, board_id, name, status, color, wip_limit, position) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(listId, boardId, input.name, input.status, input.color ?? null, input.wip_limit ?? null, last + STEP);
  return listId;
}

export function createList(boardId: string, environmentId: string, input: ListInput): TaskList {
  getBoard(boardId, environmentId);
  return getList(insertList(boardId, input), environmentId);
}

export function saveList(list: TaskList): void {
  tasksDb().prepare('UPDATE task_lists SET name = ?, status = ?, color = ?, wip_limit = ? WHERE list_id = ?')
    .run(list.name, list.status, list.color, list.wip_limit, list.list_id);
}

export function reorderLists(boardId: string, environmentId: string, listIds: string[]): TaskList[] {
  const current = getBoard(boardId, environmentId).lists.map((list) => list.list_id);
  if (listIds.length !== current.length || new Set(listIds).size !== current.length || listIds.some((id) => !current.includes(id))) {
    throw httpError('The lists of this board have changed. Refresh and try again.', 409);
  }
  const db = tasksDb();
  db.transaction(() => {
    const update = db.prepare('UPDATE task_lists SET position = ? WHERE list_id = ?');
    listIds.forEach((id, index) => update.run((index + 1) * STEP, id));
  })();
  return boardLists(boardId);
}

// ─── Labels ───────────────────────────────────────────────────────────────────

function insertLabel(boardId: string, input: { name: string; color: string }): string {
  const labelId = newId();
  tasksDb().prepare('INSERT INTO task_labels (label_id, board_id, name, color) VALUES (?, ?, ?, ?)').run(labelId, boardId, input.name, input.color);
  return labelId;
}

function getLabel(labelId: string, environmentId: string): TaskLabel {
  const label = tasksDb().prepare(`SELECT l.* FROM task_labels l JOIN task_boards b ON b.board_id = l.board_id
    WHERE l.label_id = ? AND b.environment_id = ?`).get(labelId, environmentId) as TaskLabel | undefined;
  if (!label) throw httpError('Label not found', 404);
  return label;
}

export function createLabel(boardId: string, environmentId: string, input: { name: string; color: string }): TaskLabel {
  getBoard(boardId, environmentId);
  return getLabel(insertLabel(boardId, input), environmentId);
}

export function updateLabel(labelId: string, environmentId: string, patch: { name?: string; color?: string }): TaskLabel {
  const label = getLabel(labelId, environmentId);
  tasksDb().prepare('UPDATE task_labels SET name = ?, color = ? WHERE label_id = ?').run(patch.name ?? label.name, patch.color ?? label.color, labelId);
  return getLabel(labelId, environmentId);
}

export function deleteLabel(labelId: string, environmentId: string): void {
  const label = getLabel(labelId, environmentId);
  const db = tasksDb();
  db.transaction(() => {
    saveTasks(db, readTasks(db).filter((task) => task.board_id === label.board_id && task.label_ids?.includes(labelId))
      .map((task) => ({ ...task, label_ids: task.label_ids?.filter((id) => id !== labelId) })));
    db.prepare('DELETE FROM task_labels WHERE label_id = ?').run(labelId);
  })();
}

// ─── Removing cards ───────────────────────────────────────────────────────────

/** Frees the upcoming slots Planning generated for tasks that no longer need them. */
export function releasePlannedEvents(taskIds: string[]): void {
  const remove = tasksDb().prepare('DELETE FROM calendar_events WHERE task_id = ? AND julianday(start_at) > julianday(?)');
  const now = new Date().toISOString();
  for (const id of taskIds) remove.run(id, now);
}

export function removeTasks(taskIds: string[]): void {
  if (!taskIds.length) return;
  const db = tasksDb();
  releasePlannedEvents(taskIds);
  const removed = new Set(taskIds);
  for (const table of ['calendar_tasks', 'task_comments', 'task_activity']) {
    const remove = db.prepare(`DELETE FROM ${table} WHERE task_id = ?`);
    for (const id of taskIds) remove.run(id);
  }
  // A prerequisite that no longer exists would block its dependants for good.
  saveTasks(db, readTasks(db).filter((task: StoredTask) => task.dependencies.some((id) => removed.has(id)))
    .map((task) => ({ ...task, dependencies: task.dependencies.filter((id) => !removed.has(id)) })));
}
