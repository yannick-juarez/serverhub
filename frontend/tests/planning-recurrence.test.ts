import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CalendarEvent } from '../src/api/calendar';
import { expandRecurringEvents } from '../src/apps/calendar/recurrence';

function event(id: string, start: string, end: string, patch: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    event_id: id, calendar_id: 'calendar', tag_ids: [], color: null, title: id, description: null,
    location: null, location_lat: null, location_lon: null, all_day: false, allows_overlap: false,
    start_at: start, end_at: end, recurrence_days: [], recurrence_start: null, recurrence_end: null,
    recurrence_timezone: null, created_at: start, updated_at: start, ...patch,
  };
}

test('repeats a recurring event on its days, within its own period and the range shown', () => {
  const repeating = event('weekly', '2026-12-02T09:00:00Z', '2026-12-02T10:00:00Z', {
    recurrence_days: [3], recurrence_start: '2026-12-02', recurrence_end: '2027-01-31', recurrence_timezone: 'UTC',
  });
  const expired = { ...repeating, event_id: 'expired', recurrence_end: '2026-12-02' };
  const single = event('single', '2026-12-09T13:00:00Z', '2026-12-09T14:00:00Z');
  const expand = (item: CalendarEvent) => expandRecurringEvents([item], new Date('2026-12-01'), new Date('2026-12-31')).map((occurrence) => occurrence.start_at.slice(0, 10));
  assert.deepEqual(expand(repeating), ['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23', '2026-12-30']);
  assert.deepEqual(expand(expired), ['2026-12-02']);
  assert.deepEqual(expand(single), ['2026-12-09']);
});
