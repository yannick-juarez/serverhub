import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CalendarEvent, Task } from '../src/api/calendar';
import { buildFlow, executionOrder, NODE } from '../src/apps/tasks/graph';

const now = Date.parse('2030-01-01T00:00:00Z');
const task = (id: string, patch: Partial<Task> = {}) => ({ task_id: id, title: id, status: 'todo', dependencies: [], dependency_event_ids: [], deadline: null, deadline_event_id: null,
  priority: 0, created_at: `2029-01-01T00:00:0${id.length}Z`, completed_at: null, ...patch }) as unknown as Task;
const event = (id: string, start_at: string) => ({ event_id: id, title: id, start_at }) as CalendarEvent;
const flow = (tasks: Task[], events: CalendarEvent[] = [], shown = tasks, pinned: string[] = []) => buildFlow({ tasks, shown, events, pinned, slots: new Map(), now });

test('requirements come first, and what holds up something urgent comes before the rest', () => {
  const tasks = [task('later', { deadline: '2030-02-01T00:00:00Z' }), task('urgent', { deadline: '2030-01-05T00:00:00Z', dependencies: ['base'] }), task('base'), task('done', { status: 'done' })];
  assert.deepEqual(executionOrder(tasks, [], new Map()).map((item) => item.task_id), ['base', 'urgent', 'later']);
  const slots = new Map([['later', { start: '2030-01-02T08:00:00Z', planned: true }]]);
  assert.deepEqual(executionOrder(tasks, [], slots).map((item) => item.task_id), ['later', 'base', 'urgent']);
});

test('columns follow requirements and deadlines; unlinked tasks are apart; nothing overlaps', () => {
  const tasks = [task('a', { status: 'done' }), task('b', { dependencies: ['a'], deadline_event_id: 'demo' }), task('c', { dependencies: ['a', 'b'] }), task('d', { dependency_event_ids: ['demo'] }), task('x'), task('y')];
  const result = flow(tasks, [event('demo', '2030-01-10T00:00:00Z')]);
  const column = (key: string) => result.nodes.find((node) => node.key === key)!.x / (NODE.width + NODE.gapX);
  assert.deepEqual(['task:a', 'task:b', 'event:demo', 'task:c', 'task:d'].map(column), [0, 1, 2, 2, 3]);
  assert.deepEqual(result.links.filter((link) => link.met).map((link) => link.id).sort(), ['a>b', 'a>c']);
  assert.equal(result.lanes.length, 2);
  for (const [index, a] of result.nodes.entries()) for (const b of result.nodes.slice(index + 1)) {
    assert.ok(Math.abs(a.x - b.x) >= NODE.width || Math.abs(a.y - b.y) >= NODE.height, `${a.key} overlaps ${b.key}`);
  }
});

test('requirements of other boards are drawn, and an event both required and due does not hang', () => {
  const other = task('other');
  const mine = task('mine', { dependencies: ['other'], dependency_event_ids: ['demo'], deadline_event_id: 'demo' });
  const result = flow([other, mine], [event('demo', '2030-01-10T00:00:00Z'), event('free', '2030-01-11T00:00:00Z')], [mine], ['free']);
  assert.deepEqual(result.nodes.map((node) => node.key).sort(), ['event:demo', 'event:free', 'task:mine', 'task:other']);
  assert.deepEqual(flow([]).nodes, []);
});
