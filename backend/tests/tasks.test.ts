import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { StoredTask } from '../src/modules/storage/storage.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-tasks-test-'));
process.chdir(temporaryDirectory);

let boards: typeof import('../src/modules/tasks/boards.service');
let tasks: typeof import('../src/modules/tasks/tasks.service');
let calendar: typeof import('../src/modules/calendar/calendar.service');
let scheduler: typeof import('../src/modules/calendar/scheduler');
let plan: typeof import('../src/modules/calendar/plan.service');
let database: typeof import('../src/modules/storage/db');

before(async () => {
  boards = await import('../src/modules/tasks/boards.service');
  tasks = await import('../src/modules/tasks/tasks.service');
  calendar = await import('../src/modules/calendar/calendar.service');
  scheduler = await import('../src/modules/calendar/scheduler');
  plan = await import('../src/modules/calendar/plan.service');
  database = await import('../src/modules/storage/db');
});

after(() => {
  database?.closeDb();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

function input(patch: Partial<StoredTask> = {}): Omit<StoredTask, 'task_id' | 'created_at' | 'updated_at'> {
  return {
    title: 'Card', notes: null, calendar_id: null, color: null, location: null, location_lat: null, location_lon: null,
    type: 'dynamic', status: 'todo', started_at: null, completed_at: null, start_at: null, end_at: null, all_day: false,
    allows_overlap: false, duration_minutes: 60, deadline: null, deadline_event_id: null, mask_id: null, dependencies: [],
    dependency_event_ids: [], priority: 0, target_count: null, current_count: null, recurrence_days: [], recurrence_time: null,
    recurrence_start: null, recurrence_end: null, recurrence_timezone: null, ...patch,
  };
}
const newBoard = (environment: string) => {
  const board = boards.createBoard(environment, { name: 'Board', color: '#3b82f6' });
  return { board, todo: board.lists[0], doing: board.lists[1], done: board.lists[2] };
};
const read = async (id: string, environment: string) => (await tasks.listTasks(environment, { archived: true })).find((task) => task.task_id === id)!;

test('tasks created before boards join the default board, in the list of their status', async () => {
  const old = await Promise.all((['todo', 'in_progress', 'done', 'failed'] as const)
    .map((status) => tasks.createTask(input({ status, environment_id: 'legacy' }))));
  assert.ok(old.every((task) => task.board_id === null));
  const [board] = boards.listBoards('legacy');
  assert.deepEqual(board.lists.map((list) => list.status), ['todo', 'in_progress', 'done', 'failed']);
  for (const task of old) {
    const adopted = await read(task.task_id, 'legacy');
    assert.equal(adopted.board_id, board.board_id);
    assert.equal(board.lists.find((list) => list.list_id === adopted.list_id)?.status, task.status);
    assert.equal(adopted.created_at, task.created_at);
  }
  assert.equal(boards.listBoards('legacy').length, 1);
});

test('moving a card sets its status, order and times', async () => {
  const { todo, done } = newBoard('move');
  const [a, b, c] = [await tasks.createTask(input({ list_id: todo.list_id }), 'move'), await tasks.createTask(input({ list_id: todo.list_id }), 'move'),
    await tasks.createTask(input({ list_id: todo.list_id, target_count: 3, current_count: 1 }), 'move')];
  const ordered = await tasks.moveTask(c.task_id, todo.list_id, a.task_id, 'move');
  assert.deepEqual(ordered.map((task) => task.task_id), [c.task_id, a.task_id, b.task_id]);
  assert.equal((await read(c.task_id, 'move')).status, 'todo');
  await tasks.moveTask(c.task_id, done.list_id, null, 'move', 'alice');
  const finished = await read(c.task_id, 'move');
  assert.equal(finished.status, 'done');
  assert.equal(finished.current_count, 3);
  assert.ok(finished.completed_at);
  assert.equal(tasks.getHistory(c.task_id, 'move').activity[0].detail, 'To do → Done');
  await tasks.moveTask(c.task_id, todo.list_id, null, 'move');
  const reopened = await read(c.task_id, 'move');
  assert.deepEqual([reopened.status, reopened.current_count, reopened.completed_at], ['todo', 0, null]);
});

test('a status changed outside the board moves the card, and stays put without a matching list', async () => {
  const { todo, doing } = newBoard('follow');
  const card = await tasks.createTask(input({ list_id: todo.list_id }), 'follow');
  assert.equal((await tasks.startTask(card.task_id, undefined, 'follow')).started.list_id, doing.list_id);
  const failed = await tasks.updateTask(card.task_id, { status: 'failed' }, 'follow');
  assert.deepEqual([failed.status, failed.list_id], ['failed', doing.list_id]);
});

test('lists: changing the meaning updates the cards, deleting requires a destination', async () => {
  const { board, todo, doing, done } = newBoard('lists');
  const card = await tasks.createTask(input({ list_id: doing.list_id }), 'lists');
  tasks.updateList(doing.list_id, 'lists', { status: 'todo', name: 'Later' });
  assert.equal((await read(card.task_id, 'lists')).status, 'todo');
  assert.throws(() => tasks.deleteList(doing.list_id, 'lists', null), { statusCode: 409 });
  tasks.deleteList(doing.list_id, 'lists', done.list_id);
  assert.deepEqual([(await read(card.task_id, 'lists')).status, (await read(card.task_id, 'lists')).list_id], ['done', done.list_id]);
  assert.throws(() => boards.reorderLists(board.board_id, 'lists', [done.list_id]), { statusCode: 409 });
  assert.deepEqual(boards.reorderLists(board.board_id, 'lists', [done.list_id, todo.list_id]).map((list) => list.list_id), [done.list_id, todo.list_id]);
});

test('environments cannot reach each other boards and cards', async () => {
  const mine = newBoard('mine');
  const theirs = newBoard('theirs');
  const card = await tasks.createTask(input({ list_id: mine.todo.list_id }), 'mine');
  await assert.rejects(tasks.moveTask(card.task_id, theirs.todo.list_id, null, 'mine'), { statusCode: 404 });
  await assert.rejects(tasks.updateTask(card.task_id, { title: 'x' }, 'theirs'), { statusCode: 404 });
  await assert.rejects(tasks.createTask(input({ list_id: theirs.todo.list_id }), 'mine'), { statusCode: 404 });
  assert.throws(() => boards.deleteBoard(mine.board.board_id, 'theirs'), { statusCode: 404 });
  assert.throws(() => tasks.getHistory(card.task_id, 'theirs'), { statusCode: 404 });
});

test('labels, checklists and comments survive a reopen, and other storage writes keep them', async () => {
  const { board, todo } = newBoard('card');
  const label = board.labels[0];
  const card = await tasks.createTask(input({ list_id: todo.list_id, label_ids: [label.label_id, 'unknown'] }), 'card');
  assert.deepEqual(card.label_ids, [label.label_id]);
  await tasks.updateTask(card.task_id, { checklists: [{ id: 'a', name: 'Steps', items: [{ id: 'b', text: 'One', done: true }] }] }, 'card');
  const comment = tasks.addComment(card.task_id, 'alice', 'Hello', 'card');
  await calendar.createCalendar({ name: 'Any', color: '#000000', description: null }, 'card');
  database.closeDb();
  const saved = await read(card.task_id, 'card');
  assert.equal(saved.checklists?.[0].items[0].done, true);
  assert.equal(tasks.getHistory(card.task_id, 'card').comments.length, 1);
  assert.throws(() => tasks.deleteComment(comment.comment_id, { username: 'bob', is_admin: false }, 'card'), { statusCode: 403 });
  boards.deleteLabel(label.label_id, 'card');
  assert.deepEqual((await read(card.task_id, 'card')).label_ids, []);
});

test('prerequisites reject cycles and forget deleted cards', async () => {
  const first = await tasks.createTask(input(), 'deps');
  const second = await tasks.createTask(input({ dependencies: [first.task_id] }), 'deps');
  await assert.rejects(tasks.updateTask(first.task_id, { dependencies: [second.task_id] }, 'deps'), { statusCode: 400 });
  await tasks.deleteTask(first.task_id, 'deps');
  assert.deepEqual((await read(second.task_id, 'deps')).dependencies, []);
});

test('generates a plan from the chosen boards, then replans it without duplicates', async () => {
  const environment = 'plan';
  const target = await calendar.createCalendar({ name: 'Work', color: '#3b82f6', description: null }, environment);
  const one = newBoard(environment);
  const other = newBoard(environment);
  const first = await tasks.createTask(input({ title: 'First', list_id: one.todo.list_id }), environment);
  const second = await tasks.createTask(input({ title: 'Second', list_id: one.todo.list_id, dependencies: [first.task_id] }), environment);
  const vague = await tasks.createTask(input({ title: 'No estimate', list_id: one.todo.list_id, duration_minutes: null }), environment);
  const outside = await tasks.createTask(input({ title: 'Other board', list_id: other.todo.list_id }), environment);
  const blocked = await tasks.createTask(input({ list_id: one.todo.list_id, dependencies: [outside.task_id] }), environment);
  const options = { environmentId: environment, boardIds: [one.board.board_id], timeZone: 'Europe/Paris' };

  const preview = await plan.previewPlan(options);
  assert.deepEqual(preview.planned.map((item) => item.task_id), [first.task_id, second.task_id]);
  assert.ok(preview.planned[0].suggested_end <= preview.planned[1].suggested_start);
  assert.deepEqual(preview.unplaced, [{ task_id: vague.task_id, reason: 'no_duration' }, { task_id: blocked.task_id, reason: 'prerequisites' }]);
  assert.equal((await calendar.listEvents(environment)).length, 0);
  assert.equal((await plan.previewPlan({ ...options, defaultDurationMinutes: 30 })).planned.length, 3);

  const apply = (items: typeof preview.planned, replan = false) =>
    plan.applyPlan({ calendarId: target.calendar_id, boardIds: options.boardIds, items, replan }, environment);
  assert.equal((await apply(preview.planned)).created.length, 2);
  database.closeDb();
  assert.deepEqual((await calendar.listEvents(environment)).map((event) => event.task_id).sort(), [first.task_id, second.task_id].sort());

  // Planned tasks are no longer suggested, nor planned twice, unless asked to replan.
  assert.deepEqual((await scheduler.computeGhostPlacements('UTC', environment)).map((item) => item.task_id).sort(),
    [outside.task_id, blocked.task_id].sort());
  assert.equal((await plan.previewPlan(options)).planned.length, 0);
  const again = await plan.previewPlan({ ...options, replan: true });
  assert.deepEqual(again.planned.map((item) => item.task_id), [first.task_id, second.task_id]);
  assert.equal((await apply(again.planned, true)).removed, 2);
  assert.equal((await calendar.listEvents(environment)).length, 2);

  // Finishing a task frees its upcoming slot; a stale preview is refused.
  await tasks.updateTask(first.task_id, { status: 'done' }, environment);
  assert.deepEqual((await calendar.listEvents(environment)).map((event) => event.task_id), [second.task_id]);
  await assert.rejects(apply(again.planned, true), { statusCode: 409 });
  await assert.rejects(plan.applyPlan({ calendarId: target.calendar_id, boardIds: options.boardIds, items: again.planned, replan: false }, 'mine'), { statusCode: 404 });
});

test('the daily hours follow the time zone of the user', async () => {
  const { board, todo } = newBoard('hours');
  await tasks.createTask(input({ list_id: todo.list_id }), 'hours');
  const { planned } = await plan.previewPlan({
    environmentId: 'hours', boardIds: [board.board_id], timeZone: 'Asia/Tokyo', dayStart: '09:00', dayEnd: '10:00',
  });
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit' }).format(new Date(planned[0].suggested_start));
  assert.equal(hour, '09:00');
});

test('archived cards leave Planning, and deleting a board removes its cards', async () => {
  const { board, todo } = newBoard('archive');
  const card = await tasks.createTask(input({ list_id: todo.list_id }), 'archive');
  await tasks.updateTask(card.task_id, { archived: true }, 'archive');
  assert.equal((await scheduler.computeGhostPlacements('UTC', 'archive')).length, 0);
  assert.equal((await tasks.listTasks('archive')).length, 0);
  await tasks.updateTask(card.task_id, { archived: false }, 'archive');
  assert.equal((await tasks.listTasks('archive')).length, 1);
  boards.updateBoard(board.board_id, 'archive', { archived: true });
  assert.equal((await tasks.listTasks('archive')).length, 0);
  boards.deleteBoard(board.board_id, 'archive');
  assert.equal((await tasks.listTasks('archive', { archived: true })).length, 0);
});
