import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CalendarEvent, GhostPlacement, Task } from '../src/api/calendar';
import { buildTaskBoard } from '../src/apps/tasks/focus';
import TaskBoard from '../src/apps/tasks/FocusView';

const now = Date.parse('2026-12-04T12:00:00Z');
function task(id: string, patch: Partial<Task> = {}): Task {
  return {
    task_id: id, title: id, calendar_id: null, color: null, notes: null,
    location: null, location_lat: null, location_lon: null, type: 'dynamic', status: 'todo',
    started_at: null, completed_at: null, start_at: null, end_at: null,
    all_day: false, allows_overlap: false, duration_minutes: 30, deadline: null,
    deadline_event_id: null, mask_id: null, dependencies: [], dependency_event_ids: [],
    priority: 0, target_count: null, current_count: null, recurrence_days: [],
    recurrence_time: null, recurrence_start: null, recurrence_end: null, recurrence_timezone: null,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...patch,
  };
}
function placement(id: string, start: string, end = '2026-12-04T18:00:00Z'): GhostPlacement {
  return { task_id: id, suggested_start: start, suggested_end: end };
}
function event(id: string, start: string): CalendarEvent {
  return {
    event_id: id, calendar_id: 'calendar', tag_ids: [], color: null, title: id, description: null,
    location: null, location_lat: null, location_lon: null, all_day: false, allows_overlap: false,
    start_at: start, end_at: start, recurrence_days: [], recurrence_start: null, recurrence_end: null,
    recurrence_timezone: null, created_at: start, updated_at: start,
  };
}

test('orders available tasks by the actual schedule before priority, keeping unplanned tasks visible', () => {
  const tasks = [task('late', { priority: 10 }), task('early'), task('unplanned', { priority: 10 })];
  const board = buildTaskBoard(tasks, [], [
    placement('late', '2026-12-04T15:00:00Z'), placement('early', '2026-12-04T13:00:00Z'),
  ], now);
  assert.deepEqual(board.byStatus.todo.map((item) => item.task_id), ['early', 'late', 'unplanned']);
  assert.equal(board.scheduledStart(tasks[2]), null);
});

test('never recommends task dependants until completed, including missing prerequisites', () => {
  const tasks = [
    task('active', { status: 'in_progress' }),
    task('blocked', { dependencies: ['active'] }),
    task('missing', { dependencies: ['absent'] }),
    task('done', { status: 'done' }),
    task('ready', { dependencies: ['done'] }),
  ];
  const board = buildTaskBoard(tasks, [], [], now);
  assert.ok(board.blockedReason(tasks[1]));
  assert.ok(board.blockedReason(tasks[2]));
  assert.equal(board.blockedReason(tasks[4]), null);
  assert.equal(board.byStatus.todo[0].task_id, 'ready');
});

test('blocks future or missing event prerequisites and resolves event-linked deadlines', () => {
  const tasks = [
    task('future', { dependency_event_ids: ['future'] }),
    task('missing', { dependency_event_ids: ['missing'] }),
    task('ready', { dependency_event_ids: ['past'], deadline_event_id: 'future', deadline: '2027-01-01T00:00:00Z' }),
  ];
  const board = buildTaskBoard(tasks, [
    event('past', '2026-12-04T11:00:00Z'), event('future', '2026-12-04T13:00:00Z'),
  ], [], now);
  assert.ok(board.blockedReason(tasks[0]));
  assert.ok(board.blockedReason(tasks[1]));
  assert.equal(board.blockedReason(tasks[2]), null);
  assert.equal(board.deadline(tasks[2]), '2026-12-04T13:00:00Z');
});

test('uses the earliest unexpired recurrence and preserves status-specific order', () => {
  const tasks = [
    task('recurring'),
    task('fixed', { type: 'fixed', start_at: '2026-12-04T14:00:00Z' }),
    task('active-new', { status: 'in_progress', started_at: '2026-12-04T11:00:00Z' }),
    task('active-old', { status: 'in_progress', started_at: '2026-12-04T10:00:00Z' }),
    task('done-old', { status: 'done', completed_at: '2026-12-03T10:00:00Z' }),
    task('done-new', { status: 'done', completed_at: '2026-12-04T10:00:00Z' }),
    task('failed', { status: 'failed' }),
  ];
  const board = buildTaskBoard(tasks, [], [
    placement('recurring', '2026-12-05T13:00:00Z', '2026-12-05T14:00:00Z'),
    placement('recurring', '2026-12-03T13:00:00Z', '2026-12-03T14:00:00Z'),
    placement('recurring', '2026-12-04T13:00:00Z'),
  ], now);
  assert.equal(board.scheduledStart(tasks[0]), '2026-12-04T13:00:00Z');
  assert.equal(board.scheduledStart(tasks[1]), '2026-12-04T14:00:00Z');
  assert.deepEqual(board.byStatus.in_progress.map((item) => item.task_id), ['active-old', 'active-new']);
  assert.deepEqual(board.byStatus.done.map((item) => item.task_id), ['done-new', 'done-old']);
  assert.equal(board.byStatus.failed.length, 1);
});

test('keeps a compact current focus drop zone while hiding the empty status column', () => {
  for (const tasks of [
    [],
    [task('waiting')],
  ]) {
    const markup = renderToStaticMarkup(createElement(TaskBoard, {
      tasks, events: [], ghosts: [], boards: [], onEdit: () => {}, onStart: async () => {},
    }));
    assert.match(markup, /aria-label="Current focus"/);
    assert.match(markup, /In progress now · 0/);
    assert.match(markup, /xl:grid-cols-\[1fr_3fr\]/);
    assert.doesNotMatch(markup, /aria-label="In progress"/);
    assert.match(markup, /aria-label="Next task"/);
    assert.match(markup, /lg:grid-cols-2/);
    assert.doesNotMatch(markup, /xl:grid-cols-2|lg:grid-cols-3/);
  }
});

test('shows both in-progress sections when a visible task is active', () => {
  const markup = renderToStaticMarkup(createElement(TaskBoard, {
    tasks: [task('active', { status: 'in_progress' })], events: [], ghosts: [], boards: [], onEdit: () => {}, onStart: async () => {},
  }));
  assert.match(markup, /aria-label="Current focus"/);
  assert.match(markup, /In progress now · 1/);
  assert.match(markup, /aria-label="In progress"/);
  assert.equal((markup.match(/>active<\/h3>/g) ?? []).length, 2);
  assert.match(markup, /xl:grid-cols-2/);
});

test('only the next task is draggable and offers an accessible start action', () => {
  const markup = renderToStaticMarkup(createElement(TaskBoard, {
    tasks: [task('next', { type: 'fixed', start_at: '2099-12-04T14:00:00Z' }), task('unplanned')],
    events: [], ghosts: [], boards: [], onEdit: () => {}, onStart: async () => {},
  }));
  assert.equal((markup.match(/draggable="true"/g) ?? []).length, 1);
  assert.match(markup, /<\/button><button[^>]*>Start task<\/button><\/div>/);
  assert.doesNotMatch(markup, /Drop the next task|Drag this task|Based on automatic scheduling/);
});
