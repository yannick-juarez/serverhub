import { newId } from '../storage/ids';
import {
  readStorage,
  updateStorage,
  type StoredCalendar,
  type StoredCalendarTag,
  type StoredCalendarEvent,
  type StoredMask,
  type StorageData,
} from '../storage/storage.service';
import { inScope, isMaskVisible, notFound, scopedCalendarIds } from './scope';

// ─── Calendars ────────────────────────────────────────────────────────────────

export async function listCalendars(environmentId?: string): Promise<StoredCalendar[]> {
  const storage = await readStorage();
  return storage.calendar.calendars.filter((calendar) => inScope(calendar.environment_id, environmentId));
}

export async function createCalendar(
  payload: Omit<StoredCalendar, 'calendar_id' | 'created_at' | 'updated_at'>,
  environmentId?: string,
): Promise<StoredCalendar> {
  const now = new Date().toISOString();
  const created: StoredCalendar = {
    calendar_id: newId(),
    created_at: now,
    updated_at: now,
    ...payload,
    environment_id: environmentId ?? payload.environment_id ?? null,
  };

  await updateStorage((current) => ({
    ...current,
    calendar: {
      ...current.calendar,
      calendars: [...current.calendar.calendars, created],
    },
  }));

  return created;
}

export async function updateCalendar(
  calendarId: string,
  patch: Partial<Omit<StoredCalendar, 'calendar_id' | 'created_at' | 'updated_at'>>,
  environmentId?: string,
): Promise<StoredCalendar> {
  let updated: StoredCalendar | null = null;

  await updateStorage((current) => {
    const calendars = current.calendar.calendars.map((cal) => {
      if (cal.calendar_id !== calendarId || !inScope(cal.environment_id, environmentId)) return cal;
      updated = { ...cal, ...patch, environment_id: cal.environment_id, updated_at: new Date().toISOString() };
      return updated;
    });

    return { ...current, calendar: { ...current.calendar, calendars } };
  });

  if (!updated) throw notFound('Calendar not found');
  return updated;
}

export async function deleteCalendar(calendarId: string, environmentId?: string): Promise<void> {
  await updateStorage((current) => {
    if (!scopedCalendarIds(current.calendar.calendars, environmentId).has(calendarId)) return current;
    return {
      ...current,
      calendar: {
        ...current.calendar,
        calendars: current.calendar.calendars.filter((c) => c.calendar_id !== calendarId),
        events: current.calendar.events.filter((e) => e.calendar_id !== calendarId),
      },
    };
  });
}

// ─── Events ───────────────────────────────────────────────────────────────────

function validateTagFields(payload: { name?: unknown; color?: unknown }, creating = false): { name?: string; color?: string } {
  const fields: { name?: string; color?: string } = {};
  if (creating || payload.name !== undefined) {
    if (typeof payload.name !== 'string' || !payload.name.trim()) {
      throw Object.assign(new Error('A tag name is required'), { statusCode: 400 });
    }
    fields.name = payload.name.trim();
  }
  if (creating || payload.color !== undefined) {
    if (typeof payload.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(payload.color)) {
      throw Object.assign(new Error('Tag color must be a six-digit hex color'), { statusCode: 400 });
    }
    fields.color = payload.color;
  }
  return fields;
}

function validateEventTags(storage: StorageData, value: unknown, calendarId: string): string[] {
  if (!Array.isArray(value) || !value.every((id): id is string => typeof id === 'string')) {
    throw Object.assign(new Error('tag_ids must be an array of tag IDs'), { statusCode: 400 });
  }
  const calendar = storage.calendar.calendars.find((item) => item.calendar_id === calendarId);
  const visibleIds = new Set(storage.calendar.tags
    .filter((tag) => (tag.environment_id ?? null) === (calendar?.environment_id ?? null))
    .map((tag) => tag.tag_id));
  if (value.some((id) => !visibleIds.has(id))) throw notFound('Tag not found');
  return [...new Set(value)];
}

export async function listTags(environmentId?: string): Promise<StoredCalendarTag[]> {
  const storage = await readStorage();
  return storage.calendar.tags.filter((tag) => inScope(tag.environment_id, environmentId));
}

export async function createTag(payload: { name: string; color: string }, environmentId?: string): Promise<StoredCalendarTag> {
  validateTagFields(payload, true);
  const now = new Date().toISOString();
  const created: StoredCalendarTag = {
    tag_id: newId(), environment_id: environmentId ?? null,
    name: payload.name.trim(), color: payload.color, created_at: now, updated_at: now,
  };
  await updateStorage((current) => ({
    ...current, calendar: { ...current.calendar, tags: [...current.calendar.tags, created] },
  }));
  return created;
}

export async function updateTag(tagId: string, patch: { name?: string; color?: string }, environmentId?: string): Promise<StoredCalendarTag> {
  const fields = validateTagFields(patch);
  let updated: StoredCalendarTag | null = null;
  await updateStorage((current) => {
    const tags = current.calendar.tags.map((tag) => {
      if (tag.tag_id !== tagId || !inScope(tag.environment_id, environmentId)) return tag;
      updated = { ...tag, ...fields, updated_at: new Date().toISOString() };
      return updated;
    });
    if (!updated) throw notFound('Tag not found');
    return { ...current, calendar: { ...current.calendar, tags } };
  });
  if (!updated) throw notFound('Tag not found');
  return updated;
}

export async function deleteTag(tagId: string, environmentId?: string): Promise<void> {
  await updateStorage((current) => {
    if (!current.calendar.tags.some((tag) => tag.tag_id === tagId && inScope(tag.environment_id, environmentId))) {
      throw notFound('Tag not found');
    }
    return {
      ...current,
      calendar: {
        ...current.calendar,
        tags: current.calendar.tags.filter((tag) => tag.tag_id !== tagId),
        events: current.calendar.events.map((event) => event.tag_ids.includes(tagId)
          ? { ...event, tag_ids: event.tag_ids.filter((id) => id !== tagId), updated_at: new Date().toISOString() }
          : event),
      },
    };
  });
}

export async function listEvents(environmentId?: string): Promise<StoredCalendarEvent[]> {
  const storage = await readStorage();
  if (environmentId === undefined) return storage.calendar.events;
  const calendarIds = scopedCalendarIds(storage.calendar.calendars, environmentId);
  return storage.calendar.events.filter((event) => calendarIds.has(event.calendar_id));
}

export async function createEvent(
  payload: Omit<StoredCalendarEvent, 'event_id' | 'created_at' | 'updated_at' | 'tag_ids'> & { tag_ids?: string[] },
  environmentId?: string,
): Promise<StoredCalendarEvent> {
  const now = new Date().toISOString();
  const created: StoredCalendarEvent = {
    event_id: newId(),
    created_at: now,
    updated_at: now,
    ...payload,
    tag_ids: [],
  };

  await updateStorage((current) => {
    if (environmentId !== undefined && !scopedCalendarIds(current.calendar.calendars, environmentId).has(payload.calendar_id)) {
      throw notFound('Calendar not found');
    }
    created.tag_ids = validateEventTags(current, payload.tag_ids === undefined ? [] : payload.tag_ids, payload.calendar_id);
    return {
      ...current,
      calendar: {
        ...current.calendar,
        events: [...current.calendar.events, created],
      },
    };
  });

  return created;
}

export async function updateEvent(
  eventId: string,
  patch: Partial<Omit<StoredCalendarEvent, 'event_id' | 'created_at' | 'updated_at'>>,
  environmentId?: string,
): Promise<StoredCalendarEvent> {
  let updated: StoredCalendarEvent | null = null;
  const fields = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));

  await updateStorage((current) => {
    const calendarIds = environmentId === undefined ? null : scopedCalendarIds(current.calendar.calendars, environmentId);
    if (calendarIds && patch.calendar_id && !calendarIds.has(patch.calendar_id)) throw notFound('Calendar not found');
    const events = current.calendar.events.map((ev) => {
      if (ev.event_id !== eventId || (calendarIds && !calendarIds.has(ev.calendar_id))) return ev;
      const tag_ids = validateEventTags(current, patch.tag_ids === undefined ? ev.tag_ids : patch.tag_ids, patch.calendar_id ?? ev.calendar_id);
      updated = { ...ev, ...fields, tag_ids, updated_at: new Date().toISOString() };
      return updated;
    });

    return { ...current, calendar: { ...current.calendar, events } };
  });

  if (!updated) throw notFound('Event not found');
  return updated;
}

export async function deleteEvent(eventId: string, environmentId?: string): Promise<void> {
  await updateStorage((current) => {
    const calendarIds = scopedCalendarIds(current.calendar.calendars, environmentId);
    return {
      ...current,
      calendar: {
        ...current.calendar,
        events: current.calendar.events.filter((e) => e.event_id !== eventId || !calendarIds.has(e.calendar_id)),
      },
    };
  });
}

// ─── Masks ────────────────────────────────────────────────────────────────────

export async function listMasks(environmentId?: string): Promise<StoredMask[]> {
  const storage = await readStorage();
  return (storage.calendar.masks ?? []).filter((mask) => isMaskVisible(mask, environmentId));
}

export async function createMask(
  payload: Omit<StoredMask, 'mask_id' | 'created_at' | 'updated_at'>,
  environmentId?: string,
): Promise<StoredMask> {
  const now = new Date().toISOString();
  const created: StoredMask = {
    mask_id: newId(),
    created_at: now,
    updated_at: now,
    ...payload,
    ...(environmentId !== undefined ? { environment_id: environmentId, type: 'custom' as const } : {}),
  };

  await updateStorage((current) => ({
    ...current,
    calendar: {
      ...current.calendar,
      masks: [...(current.calendar.masks ?? []), created],
    },
  }));

  return created;
}

export async function updateMask(
  maskId: string,
  patch: Partial<Omit<StoredMask, 'mask_id' | 'created_at' | 'updated_at'>>,
  environmentId?: string,
): Promise<StoredMask> {
  let updated: StoredMask | null = null;

  await updateStorage((current) => {
    const masks = (current.calendar.masks ?? []).map((m) => {
      // Native masks are shared by every environment and cannot be changed from inside one.
      if (m.mask_id !== maskId || !inScope(m.environment_id, environmentId)) return m;
      updated = { ...m, ...patch, environment_id: m.environment_id, updated_at: new Date().toISOString() };
      return updated;
    });
    return { ...current, calendar: { ...current.calendar, masks } };
  });

  if (!updated) throw notFound('Mask not found');
  return updated;
}

export async function deleteMask(maskId: string, environmentId?: string): Promise<void> {
  await updateStorage((current) => ({
    ...current,
    calendar: {
      ...current.calendar,
      masks: (current.calendar.masks ?? []).filter((m) => m.mask_id !== maskId || !inScope(m.environment_id, environmentId)),
    },
  }));
}
