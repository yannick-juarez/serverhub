import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { StoredTask } from '../src/modules/storage/storage.service';

const originalCwd = process.cwd();
const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'serverhub-calendar-test-'));
process.chdir(temporaryDirectory);

let storage: typeof import('../src/modules/storage/storage.service');
let calendar: typeof import('../src/modules/calendar/calendar.service')
  & typeof import('../src/modules/tasks/tasks.service') & typeof import('../src/modules/calendar/scheduler');
let closeDb: () => void;

before(async () => {
  storage = await import('../src/modules/storage/storage.service');
  calendar = {
    ...await import('../src/modules/calendar/calendar.service'),
    ...await import('../src/modules/tasks/tasks.service'),
    ...await import('../src/modules/calendar/scheduler'),
  };
  ({ closeDb } = await import('../src/modules/storage/db'));
});

after(() => {
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function resetCalendar(): Promise<void> {
  await storage.updateStorage((current) => ({
    ...current,
    calendar: {
      ...current.calendar,
      events: [],
      tasks: [],
      masks: current.calendar.masks.filter((mask) => mask.type === 'native'),
    },
  }));
}

function taskInput(patch: Partial<StoredTask> = {}): Omit<StoredTask, 'task_id' | 'created_at' | 'updated_at'> {
  return {
    title: 'Travail de nuit', notes: null, calendar_id: null, color: null,
    location: null, location_lat: null, location_lon: null,
    type: 'dynamic', status: 'todo', started_at: null, completed_at: null,
    start_at: null, end_at: null, all_day: false, allows_overlap: false,
    duration_minutes: 360, deadline: null, deadline_event_id: null,
    mask_id: 'native-night', dependencies: [], dependency_event_ids: [], priority: 0,
    target_count: null, current_count: null, recurrence_days: [], recurrence_time: null,
    recurrence_start: null, recurrence_end: null, recurrence_timezone: null,
    ...patch,
  };
}

test('adds the night primitive to existing storage and persists it once', async () => {
  const current = await storage.readStorage();
  await storage.writeStorage({
    ...current,
    calendar: { ...current.calendar, masks: current.calendar.masks.filter((mask) => mask.mask_id !== 'native-night') },
  });
  const updated = await storage.readStorage();
  const night = updated.calendar.masks.find((mask) => mask.mask_id === 'native-night');
  assert.ok(night);
  for (let day = 0; day < 7; day += 1) {
    assert.deepEqual(night.slots.filter((slot) => slot.day === day), [
      { day, start: '00:00', end: '06:00' },
    ]);
  }
  closeDb();
  assert.equal((await storage.readStorage()).calendar.masks.filter((mask) => mask.mask_id === 'native-night').length, 1);
});

test('migrates existing events without tags and persists tag assignments across database reopen', async () => {
  const { getDb } = await import('../src/modules/storage/db');
  const calendarId = (await calendar.listCalendars())[0].calendar_id;
  const event = await calendar.createEvent({
    calendar_id: calendarId, title: 'Existing event', color: null, description: null,
    location: null, location_lat: null, location_lon: null, all_day: false, allows_overlap: false,
    start_at: '2026-12-09T09:00:00Z', end_at: '2026-12-09T10:00:00Z',
    recurrence_days: [], recurrence_start: null, recurrence_end: null, recurrence_timezone: null,
  });
  getDb().exec('ALTER TABLE calendar_events DROP COLUMN tag_ids_json');
  closeDb();
  assert.deepEqual((await calendar.listEvents()).find((item) => item.event_id === event.event_id)?.tag_ids, []);

  const environmentId = (await calendar.listCalendars())[0].environment_id ?? undefined;
  const first = await calendar.createTag({ name: ' First ', color: '#3b82f6' }, environmentId);
  const second = await calendar.createTag({ name: 'Second', color: '#22c55e' }, environmentId);
  await calendar.updateEvent(event.event_id, { tag_ids: [first.tag_id, second.tag_id, first.tag_id] }, environmentId);
  closeDb();
  assert.deepEqual((await calendar.listEvents(environmentId)).find((item) => item.event_id === event.event_id)?.tag_ids, [first.tag_id, second.tag_id]);
  assert.equal((await calendar.listTags(environmentId)).find((tag) => tag.tag_id === first.tag_id)?.name, 'First');
  await calendar.deleteTag(first.tag_id, environmentId);
  closeDb();
  assert.deepEqual((await calendar.listEvents(environmentId)).find((item) => item.event_id === event.event_id)?.tag_ids, [second.tag_id]);
});

test('updates the old night primitive without modifying custom masks', async () => {
  const legacySlots = [0, 1, 2, 3, 4, 5, 6].flatMap((day) => [
    { day, start: '00:00', end: '06:00' }, { day, start: '23:00', end: '24:00' },
  ]);
  const custom = await calendar.createMask({
    name: 'Nuit personnalisée', type: 'custom', slots: legacySlots, date_ranges: [], operations: [],
  });
  await storage.updateStorage((current) => ({
    ...current,
    calendar: {
      ...current.calendar,
      masks: current.calendar.masks.map((mask) => mask.mask_id === 'native-night' ? { ...mask, slots: legacySlots } : mask),
    },
  }));
  const updated = await storage.readStorage();
  const night = updated.calendar.masks.find((mask) => mask.mask_id === 'native-night');
  assert.ok(night);
  assert.deepEqual(night.slots, [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '00:00', end: '06:00' })));
  assert.deepEqual(updated.calendar.masks.find((mask) => mask.mask_id === custom.mask_id), custom);
  closeDb();
  assert.deepEqual((await storage.readStorage()).calendar.masks.find((mask) => mask.mask_id === 'native-night'), night);
});

test('starts a task without advancing its counter and preserves its status on later edits', async () => {
  await resetCalendar();
  const task = await calendar.createTask(taskInput({ target_count: 5, current_count: 0 }));
  const { started, completed } = await calendar.startTask(task.task_id, undefined);
  assert.equal(started.status, 'in_progress');
  assert.equal(started.current_count, 0);
  assert.ok(started.started_at);
  assert.equal(started.completed_at, null);
  assert.equal(completed, null);
  assert.equal((await calendar.updateTask(task.task_id, { title: 'Edited' })).status, 'in_progress');
  assert.equal((await calendar.updateTask(task.task_id, { current_count: 1 })).status, 'in_progress');
  assert.equal((await calendar.updateTask(task.task_id, { current_count: 0 })).status, 'todo');
  await calendar.startTask(task.task_id, undefined);
  closeDb();
  assert.equal((await calendar.listTasks())[0].status, 'in_progress');
});

test('replaces only the chosen active task and marks all its units complete', async () => {
  await resetCalendar();
  const first = await calendar.createTask(taskInput({ target_count: 5, current_count: 2 }));
  const second = await calendar.createTask(taskInput({ status: 'in_progress' }));
  const next = await calendar.createTask(taskInput());
  const result = await calendar.startTask(next.task_id, first.task_id);
  assert.equal(result.started.status, 'in_progress');
  assert.equal(result.completed?.status, 'done');
  assert.equal(result.completed?.current_count, 5);
  assert.equal(result.completed?.started_at, first.started_at);
  assert.ok(result.completed?.completed_at);
  const saved = await calendar.listTasks();
  assert.equal(saved.find((task) => task.task_id === second.task_id)?.status, 'in_progress');
  closeDb();
  assert.equal((await calendar.listTasks()).find((task) => task.task_id === first.task_id)?.current_count, 5);
});

test('does not partially replace when tasks or prerequisites are stale', async () => {
  await resetCalendar();
  const active = await calendar.createTask(taskInput({ status: 'in_progress' }), 'one');
  const foreign = await calendar.createTask(taskInput({ status: 'in_progress' }), 'two');
  const blocked = await calendar.createTask(taskInput({ dependencies: [active.task_id] }), 'one');
  const ready = await calendar.createTask(taskInput(), 'one');
  await assert.rejects(calendar.startTask(blocked.task_id, active.task_id, 'one'), { statusCode: 409 });
  await assert.rejects(calendar.startTask(ready.task_id, foreign.task_id, 'one'), { statusCode: 404 });
  await assert.rejects(calendar.startTask(ready.task_id, blocked.task_id, 'one'), { statusCode: 409 });
  assert.equal((await calendar.listTasks('one')).find((task) => task.task_id === active.task_id)?.status, 'in_progress');
  assert.equal((await calendar.listTasks('one')).find((task) => task.task_id === ready.task_id)?.status, 'todo');
  await calendar.startTask(ready.task_id, undefined, 'one');
  await assert.rejects(calendar.startTask(ready.task_id, active.task_id, 'one'), { statusCode: 409 });
  assert.equal((await calendar.listTasks('one')).find((task) => task.task_id === active.task_id)?.status, 'in_progress');
});

test('only one simultaneous start can replace an active task', async () => {
  await resetCalendar();
  const active = await calendar.createTask(taskInput({ status: 'in_progress' }));
  const first = await calendar.createTask(taskInput());
  const second = await calendar.createTask(taskInput());
  const results = await Promise.allSettled([
    calendar.startTask(first.task_id, active.task_id),
    calendar.startTask(second.task_id, active.task_id),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  const saved = await calendar.listTasks();
  assert.equal(saved.filter((item) => item.status === 'in_progress').length, 1);
  assert.equal(saved.find((item) => item.task_id === active.task_id)?.status, 'done');
});

test('places a six-hour task from midnight to six in local time', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T20:00:00Z') });
  await resetCalendar();
  const task = await calendar.createTask(taskInput());
  assert.deepEqual(await calendar.computeGhostPlacements('Europe/Paris'), [{
    task_id: task.task_id,
    suggested_start: '2026-12-07T23:00:00.000Z',
    suggested_end: '2026-12-08T05:00:00.000Z',
  }]);
});

test('places a recurring night task within the single daily window', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T22:00:00Z') });
  await resetCalendar();
  const task = await calendar.createTask(taskInput({
    recurrence_days: [2], recurrence_time: '00:00',
    recurrence_start: '2026-12-08', recurrence_end: '2026-12-08', recurrence_timezone: 'UTC',
  }));
  assert.deepEqual(await calendar.computeGhostPlacements(), [{
    task_id: task.task_id,
    suggested_start: '2026-12-08T00:00:00.000Z',
    suggested_end: '2026-12-08T06:00:00.000Z',
  }]);
});

test('does not place tasks before midnight or longer than the night window', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T22:00:00Z') });
  await resetCalendar();
  await calendar.createTask(taskInput({ duration_minutes: 420 }));
  await calendar.createTask(taskInput({
    duration_minutes: 30, recurrence_days: [1], recurrence_time: '23:00',
    recurrence_start: '2026-12-07', recurrence_end: '2026-12-07', recurrence_timezone: 'UTC',
  }));
  assert.deepEqual(await calendar.computeGhostPlacements(), []);
});

test('respects interruptions in a composed mask after midnight', async (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-07T22:00:00Z') });
  await resetCalendar();
  const interruption = await calendar.createMask({
    name: 'Pause', type: 'custom',
    slots: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '02:00', end: '03:00' })),
    date_ranges: [], operations: [],
  });
  const mask = await calendar.createMask({
    name: 'Nuit avec pause', type: 'custom', slots: [], date_ranges: [],
    operations: [{ op: 'add', mask_id: 'native-night' }, { op: 'subtract', mask_id: interruption.mask_id }],
  });
  await calendar.createTask(taskInput({ mask_id: mask.mask_id }));
  await calendar.createTask(taskInput({
    mask_id: mask.mask_id, recurrence_days: [2], recurrence_time: '00:00',
    recurrence_start: '2026-12-08', recurrence_end: '2026-12-08', recurrence_timezone: 'UTC',
  }));
  assert.deepEqual(await calendar.computeGhostPlacements(), []);
});
