import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { StoredTask } from '../src/modules/storage/storage.service';

/** Tasks in Graph: triggers run saved graphs, actions write only then. */
const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-graphs-tasks-'));
process.chdir(temporaryDirectory);

let boards: typeof import('../src/modules/tasks/boards.service');
let tasks: typeof import('../src/modules/tasks/tasks.service');
let calendar: typeof import('../src/modules/calendar/calendar.service');
let store: typeof import('../src/modules/graphs/graphs.store');
let engine: typeof import('../src/modules/graphs/graphs.engine');
let sinks: typeof import('../src/modules/graphs/graphs.sinks');
let automations: typeof import('../src/modules/graphs/graphs.automations');
let database: typeof import('../src/modules/storage/db');
let environments: typeof import('../src/modules/environments/environments.service');
let stop: () => void;
let userId: string;

before(async () => {
  database = await import('../src/modules/storage/db');
  environments = await import('../src/modules/environments/environments.service');
  const { createUser } = await import('../src/modules/users/users.service');
  boards = await import('../src/modules/tasks/boards.service');
  tasks = await import('../src/modules/tasks/tasks.service');
  calendar = await import('../src/modules/calendar/calendar.service');
  store = await import('../src/modules/graphs/graphs.store');
  engine = await import('../src/modules/graphs/graphs.engine');
  sinks = await import('../src/modules/graphs/graphs.sinks');
  automations = await import('../src/modules/graphs/graphs.automations');
  environments.getPrimaryEnvironmentId();
  await createUser('owner', 'password', 'none');
  stop = automations.startTaskAutomations();
});
after(() => {
  stop?.();
  database?.closeDb();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

const actor = { username: 'owner', is_admin: false };
function setup(apps: string[] | null = null) {
  const environment = environments.createEnvironment(actor, { name: 'Env', apps, description: '', color: '#3b82f6', banner: null }).id;
  userId = [...environments.getMemberNames(environment).keys()][0];
  const board = boards.createBoard(environment, { name: 'Board', color: '#3b82f6' });
  const [todo, doing, done] = board.lists;
  return { environment, board, todo, doing, done };
}
const input = (patch: Partial<StoredTask>): Parameters<typeof tasks.createTask>[0] => ({
  title: 'Card', notes: null, calendar_id: null, color: null, location: null, location_lat: null, location_lon: null, type: 'dynamic', status: 'todo',
  started_at: null, completed_at: null, start_at: null, end_at: null, all_day: false, allows_overlap: false, duration_minutes: null, deadline: null,
  deadline_event_id: null, mask_id: null, dependencies: [], dependency_event_ids: [], priority: 0, target_count: null, current_count: null,
  recurrence_days: [], recurrence_time: null, recurrence_start: null, recurrence_end: null, recurrence_timezone: null, ...patch,
});
type Step = [kind: string, config: Record<string, unknown>];
/** A graph whose steps follow each other. */
const chain = (environment: string, steps: Step[], name = 'Auto') => store.createGraph(environment, 'owner', { name, document: {
  nodes: steps.map(([kind, config], index) => ({ id: `n${index}`, kind, x: 0, y: 0, config })),
  edges: steps.slice(1).map((_, index) => ({ id: `e${index}`, from: `n${index}`, fromPin: 'rows', to: `n${index + 1}`, toPin: 'rows' })),
} });
const all = (environment: string) => tasks.listTasks(environment, { archived: true });
const read = async (id: string, environment: string) => (await all(environment)).find((task) => task.task_id === id)!;

test('a trigger runs its graph: filter, label, member and comment on the task moved', async () => {
  const { environment, board, todo, done } = setup();
  const label = board.labels[0];
  chain(environment, [
    ['tasks.on-move', { active: true, boardId: board.board_id, toListId: done.list_id }],
    ['transform.filter', { column: 'title', operator: 'contains', value: 'ship' }],
    ['tasks.label', { mode: 'add', labelId: label.label_id }],
    ['tasks.assign', { mode: 'add', memberId: userId }],
    ['tasks.comment', { text: '{title}: {previous_list} to {list} by {by}' }],
  ], 'Shipping');
  const ship = await tasks.createTask(input({ title: 'Ship it', list_id: todo.list_id }), environment, 'owner');
  const other = await tasks.createTask(input({ title: 'Other', list_id: todo.list_id }), environment, 'owner');
  for (const task of [ship, other]) await tasks.moveTask(task.task_id, done.list_id, null, environment, 'owner');
  await automations.automationsSettled();
  const moved = await read(ship.task_id, environment);
  assert.deepEqual(moved.label_ids, [label.label_id]);
  assert.deepEqual(moved.assignee_ids, [userId]);
  const { comments } = tasks.getHistory(ship.task_id, environment);
  assert.equal(comments[0].body, 'Ship it: To do to Done by owner');
  assert.equal(comments[0].author, 'Automation: Shipping');
  assert.deepEqual((await read(other.task_id, environment)).label_ids, []);
  const [state] = automations.boardAutomations(environment, board.board_id);
  assert.equal(state.lastRun?.error, null);
});

test('an inactive trigger does nothing, and running a graph in the editor only previews', async () => {
  const { environment, board, todo, doing } = setup();
  const graph = chain(environment, [['tasks.on-create', { boardId: board.board_id }], ['tasks.move', { listId: doing.list_id }]]);
  const task = await tasks.createTask(input({ list_id: todo.list_id }), environment);
  await automations.automationsSettled();
  const run = await engine.runGraph(graph.document, { environmentId: environment, apps: null });
  assert.equal(run.nodes.n1.status, 'ok');
  assert.match(run.nodes.n1.warnings!.join(), /Preview only/);
  assert.equal((run.values.get('n1') as { rows: { list: string }[] }).rows[0].list, 'In progress');
  assert.equal((await read(task.task_id, environment)).list_id, todo.list_id);
});

test('automations trigger others but never loop', async () => {
  const { environment, board, todo, doing, done } = setup();
  chain(environment, [['tasks.on-create', { active: true, listId: todo.list_id }], ['tasks.create', { listId: todo.list_id, title: 'Again {title}' }]]);
  const there = { active: true, boardId: board.board_id };
  chain(environment, [['tasks.on-move', { ...there, toListId: doing.list_id }], ['tasks.move', { listId: done.list_id }]]);
  chain(environment, [['tasks.on-move', { ...there, toListId: done.list_id }], ['tasks.move', { listId: doing.list_id }]]);
  const task = await tasks.createTask(input({ title: 'One', list_id: todo.list_id }), environment);
  await automations.automationsSettled();
  assert.deepEqual((await all(environment)).map((item) => item.title).sort(), ['Again One', 'One']);
  await tasks.moveTask(task.task_id, doing.list_id, null, environment);
  await automations.automationsSettled();
  assert.equal((await read(task.task_id, environment)).list_id, doing.list_id);
});

test('requirements met: fires for the task waiting, once its last requirement is done', async () => {
  const { environment, board, todo, doing, done } = setup();
  chain(environment, [['tasks.on-ready', { active: true, boardId: board.board_id }], ['tasks.move', { listId: doing.list_id }]]);
  const [a, b] = await Promise.all(['A', 'B'].map((title) => tasks.createTask(input({ title, list_id: todo.list_id }), environment)));
  const c = await tasks.createTask(input({ title: 'C', list_id: todo.list_id, dependencies: [a.task_id, b.task_id] }), environment);
  await tasks.moveTask(a.task_id, done.list_id, null, environment);
  await automations.automationsSettled();
  assert.equal((await read(c.task_id, environment)).status, 'todo');
  await tasks.updateTask(b.task_id, { status: 'done' }, environment);
  await automations.automationsSettled();
  assert.equal((await read(c.task_id, environment)).status, 'in_progress');
});

test('a deadline given by a Planning event fires once, before the event', async () => {
  const { environment, board, todo } = setup();
  chain(environment, [['tasks.on-deadline', { active: true, before: 3600 }], ['tasks.update', { priority: 9 }]]);
  const now = Date.now();
  const cal = await calendar.createCalendar({ name: 'C', color: '#3b82f6', description: '' } as Parameters<typeof calendar.createCalendar>[0], environment);
  const event = await calendar.createEvent({
    calendar_id: cal.calendar_id, title: 'Launch', description: '', location: '', start_at: new Date(now + 2 * 3600e3).toISOString(),
    end_at: new Date(now + 3 * 3600e3).toISOString(), all_day: false, color: null, allows_overlap: false, location_lat: null, location_lon: null,
    recurrence_days: [], recurrence_start: null, recurrence_end: null, recurrence_timezone: null, tag_ids: [],
  } as unknown as Parameters<typeof calendar.createEvent>[0], environment);
  const task = await tasks.createTask(input({ list_id: todo.list_id, deadline_event_id: event.event_id }), environment);
  await automations.checkTimedTriggers(now);
  assert.equal((await read(task.task_id, environment)).priority, 0);
  await automations.checkTimedTriggers(now + 1.5 * 3600e3);
  assert.equal((await read(task.task_id, environment)).priority, 9);
  await tasks.updateTask(task.task_id, { priority: 1 }, environment);
  await automations.checkTimedTriggers(now + 1.6 * 3600e3);
  assert.equal((await read(task.task_id, environment)).priority, 1);
  assert.equal(automations.boardAutomations(environment, board.board_id).length, 1);
});

test('only what the trigger feeds may write; errors are kept; disabled apps stop everything', async () => {
  const { environment, board, todo, doing } = setup();
  store.createGraph(environment, 'owner', { name: 'Two', document: {
    nodes: [
      { id: 'on', kind: 'tasks.on-create', x: 0, y: 0, config: { active: true } }, { id: 'label', kind: 'tasks.label', x: 0, y: 0, config: { labelId: 'gone' } },
      { id: 'list', kind: 'tasks.list', x: 0, y: 0, config: {} }, { id: 'archive', kind: 'tasks.archive', x: 0, y: 0, config: {} },
    ],
    edges: [{ id: 'a', from: 'on', fromPin: 'rows', to: 'label', toPin: 'rows' }, { id: 'b', from: 'list', fromPin: 'rows', to: 'archive', toPin: 'rows' }],
  } });
  const task = await tasks.createTask(input({ list_id: todo.list_id }), environment);
  await automations.automationsSettled();
  assert.equal((await read(task.task_id, environment)).archived_at, null);
  assert.match(automations.boardAutomations(environment, board.board_id)[0].lastRun!.error!, /label no longer exists/);

  const off = setup(['calendar']); // Without Tasks. Graph itself always comes with an environment.
  chain(off.environment, [['tasks.on-create', { active: true }], ['tasks.move', { listId: off.doing.list_id }]]);
  const still = await tasks.createTask(input({ list_id: off.todo.list_id }), off.environment);
  await automations.automationsSettled();
  assert.equal((await read(still.task_id, off.environment)).status, 'todo');
  assert.ok(doing);
});

test('a board opens in one graph, created off the first time, and can be switched on', () => {
  const { environment, board } = setup();
  const first = automations.openBoardGraph(environment, 'owner', board.board_id);
  assert.equal(first.created, true);
  assert.deepEqual(automations.openBoardGraph(environment, 'owner', board.board_id), { graphId: first.graphId, created: false });
  const list = automations.boardAutomations(environment, board.board_id);
  assert.ok(list.length === 2 && list.every((item) => !item.active));
  automations.setAutomationActive(environment, first.graphId, list[0].nodeId, true);
  assert.equal(automations.boardAutomations(environment, board.board_id).filter((item) => item.active).length, 1);
  assert.throws(() => automations.openBoardGraph(setup().environment, 'owner', board.board_id), /not found/i);
});

test('a Tasks output adds one task per row, updates it, and never brings back a deleted one', async () => {
  const { environment, board, todo, doing } = setup();
  const { syncTasks } = await import('../src/modules/graphs/graphs.taskSync');
  const graph = store.createGraph(environment, 'owner', { name: 'Mail', document: { nodes: [{ id: 'out', kind: 'output.tasks', x: 0, y: 0, config: { boardId: board.board_id } }], edges: [] } });
  const columns = ['key', 'title', 'notes', 'column', 'deadline', 'priority', 'duration', 'location', 'labels', 'members', 'requires'];
  const sync = (rows: Record<string, unknown>[], update = true) =>
    syncTasks(graph, 'out', environment, { type: 'tasks', columns, rows }, { boardId: board.board_id, listId: '', update });
  chain(environment, [['tasks.on-create', { active: true }], ['tasks.update', { priority: 7 }]]);

  const rows = [
    { key: '1', title: 'Reply to Ada', notes: 'Hello', labels: [board.labels[0].name.toUpperCase(), 'nope'], members: ['owner'], requires: ['2'], deadline: '2031-05-01T10:00:00Z' },
    { key: '2', title: 'Call Bob', column: 'in progress', duration: 45 }, { key: '2', title: 'Same key' },
  ];
  const first = await sync(rows);
  assert.deepEqual([first.created, first.updated, first.failed.length], [2, 0, 0]);
  assert.match(first.notes!.join(), /nope/);
  await automations.automationsSettled();
  const find = async (title: string) => (await all(environment)).find((task) => task.title === title)!;
  const [reply, call] = [await find('Reply to Ada'), await find('Call Bob')];
  assert.equal(reply.list_id, todo.list_id);
  assert.equal(call.list_id, doing.list_id);
  assert.deepEqual([reply.label_ids, reply.assignee_ids, reply.dependencies, reply.priority], [[board.labels[0].label_id], [userId], [call.task_id], 7]);

  // Nothing new: nothing changes. Then a moved task keeps its column while its text follows the source.
  assert.deepEqual([(await sync(rows)).created, (await sync(rows)).updated], [0, 0]);
  await tasks.moveTask(reply.task_id, doing.list_id, null, environment);
  assert.equal((await sync([{ ...rows[0], title: 'Reply to Ada again' }], false)).updated, 0);
  assert.equal((await sync([{ ...rows[0], title: 'Reply to Ada again' }])).updated, 1);
  assert.equal((await read(reply.task_id, environment)).list_id, doing.list_id);
  await tasks.deleteTask(call.task_id, environment);
  const last = await sync(rows.slice(1, 2));
  assert.equal(last.created, 0);
  assert.match(last.notes!.join(), /not added again/);
});

test('a Tasks output runs from a CSV file, by hand and on its own schedule; tasks cannot feed it', async () => {
  const { environment, board } = setup();
  const edge = (from: string, to: string) => ({ id: `${from}-${to}`, from, fromPin: 'rows', to, toPin: 'rows' });
  const interfaces = await import('../src/modules/interfaces/interfaces.service');
  const csv = 'id,subject,description,due_date,priority\n10,Broken printer,Second floor,2031-01-02,8\n11,New badge,,,\n';
  const file = interfaces.upload(environment, '/', [{ originalname: 'tickets.csv', size: csv.length, buffer: Buffer.from(csv) } as Express.Multer.File])[0].id;
  const tickets = store.createGraph(environment, 'owner', { name: 'Tickets', document: {
    nodes: [{ id: 'csv', kind: 'source.csv', x: 0, y: 0, config: { fileId: file } }, { id: 'out', kind: 'output.tasks', x: 0, y: 0, config: { boardId: board.board_id, auto: true } }],
    edges: [edge('csv', 'out')],
  } });
  await automations.syncTaskOutputs();
  const printer = (await all(environment)).find((task) => task.title === 'Broken printer')!;
  assert.deepEqual([printer.notes, printer.priority, printer.deadline?.slice(0, 4)], ['Second floor', 8, '2031']);
  assert.equal((await sinks.applyOutput({ environmentId: environment, apps: null, owner: 'owner' }, tickets.id, 'out')).created, 0);
  store.deleteGraph(environment, tickets.id);

  const looping = store.createGraph(environment, 'owner', { name: 'Loop', document: {
    nodes: [{ id: 'list', kind: 'tasks.list', x: 0, y: 0, config: {} }, { id: 'out', kind: 'output.tasks', x: 0, y: 0, config: { boardId: board.board_id, auto: true } }], edges: [edge('list', 'out')],
  } });
  await assert.rejects(sinks.applyOutput({ environmentId: environment, apps: null, owner: 'owner' }, looping.id, 'out'), /already tasks/);
  await automations.syncTaskOutputs();
  const [state] = automations.boardAutomations(environment, board.board_id);
  assert.ok(state.active);
  assert.match(state.lastRun!.error!, /already tasks/);
  automations.setAutomationActive(environment, looping.id, 'out', false);
  assert.equal(automations.boardAutomations(environment, board.board_id)[0].active, false);
  assert.equal((await all(environment)).length, 2);
});
