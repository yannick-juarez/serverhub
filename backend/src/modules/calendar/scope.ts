import type { StoredCalendar, StoredMask } from '../storage/storage.service';

// ─── Environment scoping ──────────────────────────────────────────────────────
// Every public function accepts an optional `environmentId`. When provided, only records of that environment are
// visible or mutable; when omitted (internal callers, tests), the whole storage is used.

export function notFound(message: string): Error {
  return Object.assign(new Error(message), { statusCode: 404 });
}

export function inScope(recordEnvironmentId: string | null | undefined, environmentId?: string): boolean {
  return environmentId === undefined || recordEnvironmentId === environmentId;
}

export function isMaskVisible(mask: StoredMask, environmentId?: string): boolean {
  return mask.type === 'native' || inScope(mask.environment_id, environmentId);
}

export function scopedCalendarIds(calendars: StoredCalendar[], environmentId?: string): Set<string> {
  return new Set(calendars.filter((calendar) => inScope(calendar.environment_id, environmentId)).map((calendar) => calendar.calendar_id));
}
