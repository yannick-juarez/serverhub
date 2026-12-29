import type { Request, Response } from 'express';
import {
  createCalendar,
  createEvent,
  deleteCalendar,
  deleteEvent,
  listCalendars,
  listEvents,
  updateCalendar,
  updateEvent,
  listMasks,
  createMask,
  updateMask,
  deleteMask,
  listTags,
  createTag,
  updateTag,
  deleteTag,
} from './calendar.service';
import { computeGhostPlacements } from './scheduler';
import { applyPlan, previewPlan } from './plan.service';
import { environmentIdOf } from '../../middleware/environment';

// ─── Calendars ────────────────────────────────────────────────────────────────

export async function handleListCalendars(req: Request, res: Response): Promise<void> {
  const data = await listCalendars(environmentIdOf(req));
  res.json({ success: true, data });
}

export async function handleCreateCalendar(req: Request, res: Response): Promise<void> {
  const { name, color, description } = req.body as {
    name?: string;
    color?: string;
    description?: string;
  };

  if (!name || !color) {
    res.status(400).json({ success: false, error: 'Missing required fields: name, color' });
    return;
  }

  const created = await createCalendar({ name, color, description: description ?? null }, environmentIdOf(req));
  res.status(201).json({ success: true, data: created });
}

export async function handleUpdateCalendar(req: Request, res: Response): Promise<void> {
  const { calendarId } = req.params;
  const { name, color, description } = req.body as {
    name?: string;
    color?: string;
    description?: string | null;
  };

  const updated = await updateCalendar(calendarId, { name, color, description }, environmentIdOf(req));
  res.json({ success: true, data: updated });
}

export async function handleDeleteCalendar(req: Request, res: Response): Promise<void> {
  const { calendarId } = req.params;
  await deleteCalendar(calendarId, environmentIdOf(req));
  res.json({ success: true, message: 'Calendar deleted' });
}

// ─── Events ───────────────────────────────────────────────────────────────────

export async function handleListEvents(req: Request, res: Response): Promise<void> {
  const data = await listEvents(environmentIdOf(req));
  res.json({ success: true, data });
}

export async function handleListTags(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: await listTags(environmentIdOf(req)) });
}

export async function handleCreateTag(req: Request, res: Response): Promise<void> {
  const { name, color } = req.body as { name: string; color: string };
  const data = await createTag({ name, color }, environmentIdOf(req));
  res.status(201).json({ success: true, data });
}

export async function handleUpdateTag(req: Request, res: Response): Promise<void> {
  const { name, color } = req.body as { name?: string; color?: string };
  const data = await updateTag(req.params.tagId, { name, color }, environmentIdOf(req));
  res.json({ success: true, data });
}

export async function handleDeleteTag(req: Request, res: Response): Promise<void> {
  await deleteTag(req.params.tagId, environmentIdOf(req));
  res.json({ success: true, message: 'Tag deleted' });
}

export async function handleCreateEvent(req: Request, res: Response): Promise<void> {
  const { tag_ids } = req.body as { tag_ids?: string[] };
  const { calendar_id, color, title, description, location, location_lat, location_lon, all_day, allows_overlap, start_at, end_at, recurrence_days, recurrence_start, recurrence_end, recurrence_timezone } = req.body as {
    calendar_id?: string;
    color?: string | null;
    title?: string;
    description?: string;
    location?: string;
    location_lat?: number;
    location_lon?: number;
    all_day?: boolean;
    allows_overlap?: boolean;
    start_at?: string;
    end_at?: string;
    recurrence_days?: number[];
    recurrence_start?: string | null;
    recurrence_end?: string | null;
    recurrence_timezone?: string | null;
  };

  if (!calendar_id || !title || !start_at || !end_at) {
    res.status(400).json({ success: false, error: 'Missing required fields: calendar_id, title, start_at, end_at' });
    return;
  }

  const created = await createEvent({
    calendar_id,
    tag_ids,
    color: color ?? null,
    title,
    description: description ?? null,
    location: location ?? null,
    location_lat: location_lat ?? null,
    location_lon: location_lon ?? null,
    all_day: all_day ?? false,
    allows_overlap: allows_overlap ?? false,
    start_at,
    end_at,
    recurrence_days: Array.isArray(recurrence_days)
      ? recurrence_days.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
      : [],
    recurrence_start: recurrence_start ?? null,
    recurrence_end: recurrence_end ?? null,
    recurrence_timezone: recurrence_timezone ?? null,
  }, environmentIdOf(req));

  res.status(201).json({ success: true, data: created });
}

export async function handleUpdateEvent(req: Request, res: Response): Promise<void> {
  const { tag_ids } = req.body as { tag_ids?: string[] };
  const { eventId } = req.params;
  const { calendar_id, color, title, description, location, location_lat, location_lon, all_day, allows_overlap, start_at, end_at } = req.body as {
    calendar_id?: string;
    color?: string | null;
    title?: string;
    description?: string | null;
    location?: string | null;
    location_lat?: number | null;
    location_lon?: number | null;
    all_day?: boolean;
    allows_overlap?: boolean;
    start_at?: string;
    end_at?: string;
  };

  const { recurrence_days, recurrence_start, recurrence_end, recurrence_timezone } = req.body as {
    recurrence_days?: number[];
    recurrence_start?: string | null;
    recurrence_end?: string | null;
    recurrence_timezone?: string | null;
  };
  const updated = await updateEvent(eventId, {
    calendar_id, color, title, description, location, location_lat, location_lon, all_day, allows_overlap, start_at, end_at,
    tag_ids,
    recurrence_days, recurrence_start, recurrence_end, recurrence_timezone,
  }, environmentIdOf(req));
  res.json({ success: true, data: updated });
}

export async function handleDeleteEvent(req: Request, res: Response): Promise<void> {
  const { eventId } = req.params;
  await deleteEvent(eventId, environmentIdOf(req));
  res.json({ success: true, message: 'Event deleted' });
}

// ─── Planning tasks ───────────────────────────────────────────────────────────

export async function handleGetGhostPlacements(req: Request, res: Response): Promise<void> {
  const timezone = typeof req.query.timezone === 'string' ? req.query.timezone : 'UTC';
  const data = await computeGhostPlacements(timezone, environmentIdOf(req));
  res.json({ success: true, data });
}

const isTime = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isIds = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0 && value.every((id) => typeof id === 'string');

export async function handlePreviewPlan(req: Request, res: Response): Promise<void> {
  const body = req.body as Record<string, unknown>;
  const horizon = Number(body.horizon_days ?? 14);
  const duration = body.default_duration_minutes ?? null;
  const dayStart = body.day_start ?? '08:00';
  const dayEnd = body.day_end ?? '22:00';
  if (!isIds(body.board_ids)) {
    res.status(400).json({ success: false, error: 'Choose at least one board.' });
    return;
  }
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 90) {
    res.status(400).json({ success: false, error: 'horizon_days must be between 1 and 90.' });
    return;
  }
  if (duration !== null && !(Number.isInteger(duration) && (duration as number) >= 5 && (duration as number) <= 1440)) {
    res.status(400).json({ success: false, error: 'default_duration_minutes must be between 5 and 1440.' });
    return;
  }
  if (!isTime(dayStart) || !isTime(dayEnd) || dayStart >= dayEnd) {
    res.status(400).json({ success: false, error: 'The day must end after it starts.' });
    return;
  }
  const data = await previewPlan({
    timeZone: typeof body.timezone === 'string' ? body.timezone : 'UTC', environmentId: environmentIdOf(req), boardIds: body.board_ids,
    horizonDays: horizon, defaultDurationMinutes: duration as number | null, dayStart, dayEnd, replan: body.replan === true,
  });
  res.json({ success: true, data });
}

export async function handleApplyPlan(req: Request, res: Response): Promise<void> {
  const body = req.body as Record<string, unknown>;
  const items = Array.isArray(body.items) ? body.items as Array<Record<string, unknown>> : [];
  const valid = items.length <= 1000 && items.every((item) => item && typeof item.task_id === 'string'
    && Date.parse(String(item.suggested_start)) < Date.parse(String(item.suggested_end)));
  if (typeof body.calendar_id !== 'string' || !isIds(body.board_ids) || !items.length || !valid) {
    res.status(400).json({ success: false, error: 'A calendar, the boards and at least one valid slot are required.' });
    return;
  }
  const data = await applyPlan({
    calendarId: body.calendar_id, boardIds: body.board_ids, replan: body.replan === true,
    items: items.map((item) => ({
      task_id: item.task_id as string,
      suggested_start: new Date(String(item.suggested_start)).toISOString(), suggested_end: new Date(String(item.suggested_end)).toISOString(),
    })),
  }, environmentIdOf(req));
  res.status(201).json({ success: true, data });
}

// ─── Masks ────────────────────────────────────────────────────────────────────

export async function handleListMasks(req: Request, res: Response): Promise<void> {
  const data = await listMasks(environmentIdOf(req));
  res.json({ success: true, data });
}

export async function handleCreateMask(req: Request, res: Response): Promise<void> {
  const { name, type, slots, date_ranges, operations } = req.body as Record<string, unknown>;
  if (!name || !type) {
    res.status(400).json({ success: false, error: 'Missing required fields: name, type' });
    return;
  }
  const created = await createMask({
    name: name as string,
    type: type as 'native' | 'custom',
    slots: (slots as Parameters<typeof createMask>[0]['slots']) ?? [],
    date_ranges: (date_ranges as Parameters<typeof createMask>[0]['date_ranges']) ?? [],
    operations: (operations as Parameters<typeof createMask>[0]['operations']) ?? [],
  }, environmentIdOf(req));
  res.status(201).json({ success: true, data: created });
}

export async function handleUpdateMask(req: Request, res: Response): Promise<void> {
  const { maskId } = req.params;
  const updated = await updateMask(maskId, req.body as Parameters<typeof updateMask>[1], environmentIdOf(req));
  res.json({ success: true, data: updated });
}

export async function handleDeleteMask(req: Request, res: Response): Promise<void> {
  const { maskId } = req.params;
  await deleteMask(maskId, environmentIdOf(req));
  res.json({ success: true, message: 'Mask deleted' });
}

// ─── Geocode (Nominatim proxy) ────────────────────────────────────────────────

export async function handleGeocode(req: Request, res: Response): Promise<void> {
  const q = req.query.q as string | undefined;
  if (!q || !q.trim()) {
    res.status(400).json({ success: false, error: 'Missing query parameter: q' });
    return;
  }

  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q.trim())}`;
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'ServerHub/1.0 (self-hosted calendar app)',
      'Accept-Language': 'fr,en',
    },
  });

  if (!response.ok) {
    res.status(502).json({ success: false, error: 'Nominatim request failed' });
    return;
  }

  type NominatimResult = { lat: string; lon: string; display_name: string; type: string; importance: number };
  const raw = await response.json() as NominatimResult[];
  const data = raw.map((r) => ({
    display_name: r.display_name,
    lat: parseFloat(r.lat),
    lon: parseFloat(r.lon),
    type: r.type,
  }));

  res.json({ success: true, data });
}
