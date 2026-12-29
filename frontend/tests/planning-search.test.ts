import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Calendar, CalendarEvent, CalendarTag, GhostPlacement, Task } from '../src/api/calendar';
import { searchPlanning } from '../src/apps/calendar/search';

const now = new Date('2026-12-09T12:00:00Z');
const event = (id: string, start: string, end: string, patch: Partial<CalendarEvent> = {}) => ({
  event_id: id, calendar_id: 'work', tag_ids: [], title: id, description: null, location: null, all_day: false,
  start_at: start, end_at: end, recurrence_days: [], recurrence_start: null, recurrence_end: null, recurrence_timezone: null, ...patch,
}) as unknown as CalendarEvent;
const task = (id: string, patch: Partial<Task> = {}) => ({
  task_id: id, title: id, calendar_id: null, notes: null, location: null, status: 'todo', started_at: null, completed_at: null,
  start_at: null, end_at: null, ...patch,
}) as unknown as Task;
const source = (patch: Partial<Parameters<typeof searchPlanning>[1]> = {}) => ({
  events: [], tasks: [], ghosts: [] as GhostPlacement[], calendars: [{ calendar_id: 'work', name: 'Bureau' }] as Calendar[],
  tags: [{ tag_id: 't', name: 'Client' }] as CalendarTag[], hiddenCalendars: new Set<string>(), selectedTagIds: [], ...patch,
});
const ids = (results: ReturnType<typeof searchPlanning>) => results.map((item) => item.kind === 'event' ? item.event.event_id : item.task.task_id);

test('matches every word across fields, ignoring case and accents', () => {
  const events = [event('Réunion', '2026-12-10T09:00:00Z', '2026-12-10T10:00:00Z', { location: 'Genève', tag_ids: ['t'] }),
    event('Other', '2026-12-10T09:00:00Z', '2026-12-10T10:00:00Z')];
  assert.deepEqual(ids(searchPlanning('GENEVE reunion', source({ events }), now)), ['Réunion']);
  assert.deepEqual(ids(searchPlanning('client bureau', source({ events }), now)), ['Réunion']);
  assert.deepEqual(searchPlanning('reunion lausanne', source({ events }), now), []);
  assert.deepEqual(searchPlanning('   ', source({ events }), now), []);
});

test('orders upcoming, then past from the latest, then unscheduled tasks', () => {
  const results = searchPlanning('x', source({
    events: [event('x old', '2025-01-01T09:00:00Z', '2025-01-01T10:00:00Z'), event('x later', '2027-03-01T09:00:00Z', '2027-03-01T10:00:00Z'),
      event('x recent', '2026-12-01T09:00:00Z', '2026-12-01T10:00:00Z')],
    tasks: [task('x loose'), task('x planned'), task('x done', { status: 'done', completed_at: '2026-12-05T10:00:00Z' })],
    ghosts: [{ task_id: 'x planned', suggested_start: '2026-12-11T09:00:00Z', suggested_end: '2026-12-11T10:00:00Z' }] as GhostPlacement[],
  }), now);
  assert.deepEqual(ids(results), ['x planned', 'x later', 'x done', 'x recent', 'x old', 'x loose']);
  assert.deepEqual(results.map((item) => item.group), ['Upcoming', 'Upcoming', 'Past', 'Past', 'Past', 'Unscheduled']);
});

test('shows a recurring event once, at its next or last occurrence', () => {
  const weekly = (id: string, from: string, to: string) => event(id, `${from}T09:00:00Z`, `${from}T10:00:00Z`,
    { recurrence_days: [1], recurrence_start: from, recurrence_end: to, recurrence_timezone: 'UTC' });
  const results = searchPlanning('gym', source({ events: [weekly('gym now', '2026-01-05', '2027-12-27'), weekly('gym ended', '2026-01-05', '2026-02-04'),
    weekly('gym future', '2027-05-03', '2027-06-28')] }), now);
  assert.deepEqual(results.map((item) => [ids([item])[0], item.start?.slice(0, 10), item.group]),
    [['gym now', '2026-12-14', 'Upcoming'], ['gym future', '2027-05-03', 'Upcoming'], ['gym ended', '2026-02-02', 'Past']]);
});

test('leaves out hidden calendars and events without the selected tags', () => {
  const events = [event('x a', '2026-12-10T09:00:00Z', '2026-12-10T10:00:00Z', { tag_ids: ['t'] }), event('x b', '2026-12-10T09:00:00Z', '2026-12-10T10:00:00Z')];
  assert.deepEqual(ids(searchPlanning('x', source({ events, selectedTagIds: ['t'] }), now)), ['x a']);
  assert.deepEqual(searchPlanning('x', source({ events, tasks: [task('x c', { calendar_id: 'work' })], hiddenCalendars: new Set(['work']) }), now), []);
});
