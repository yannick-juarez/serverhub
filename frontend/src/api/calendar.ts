import { apiRequest } from "./http";
import { taskRecords, type GhostPlacement } from "./tasks";

export type Calendar = {
  calendar_id: string;
  name: string;
  color: string;
  description: string | null;
  created_at: string;
  updated_at: string;
};

export type CalendarEvent = {
  event_id: string;
  calendar_id: string;
  tag_ids: string[];
  color: string | null;
  title: string;
  description: string | null;
  location: string | null;
  location_lat: number | null;
  location_lon: number | null;
  all_day: boolean;
  allows_overlap: boolean;
  start_at: string;
  end_at: string;
  recurrence_days: number[];
  recurrence_start: string | null;
  recurrence_end: string | null;
  recurrence_timezone: string | null;
  occurrence_id?: string;
  /** The task this event was generated from. */
  task_id?: string | null;
  created_at: string;
  updated_at: string;
};

type Envelope<T> = { success: boolean; data?: T };

function unwrap<T>(raw: unknown): T {
  const r = raw as Envelope<T>;
  return (r.data ?? raw) as T;
}

// ─── Calendars ────────────────────────────────────────────────────────────────

export async function fetchCalendars(): Promise<Calendar[]> {
  const raw = await apiRequest<Envelope<Calendar[]>>("/calendar/calendars");
  const data = unwrap<Calendar[]>(raw);
  return Array.isArray(data) ? data : [];
}

export async function createCalendar(payload: {
  name: string;
  color: string;
  description?: string;
}): Promise<Calendar> {
  const raw = await apiRequest<Envelope<Calendar>>("/calendar/calendars", {
    method: "POST",
    body: payload,
  });
  return unwrap<Calendar>(raw);
}

export async function updateCalendar(
  calendarId: string,
  patch: Partial<{ name: string; color: string; description: string | null }>,
): Promise<Calendar> {
  const raw = await apiRequest<Envelope<Calendar>>(`/calendar/calendars/${calendarId}`, {
    method: "PATCH",
    body: patch,
  });
  return unwrap<Calendar>(raw);
}

export async function deleteCalendar(calendarId: string): Promise<void> {
  await apiRequest<unknown>(`/calendar/calendars/${calendarId}`, { method: "DELETE" });
}

export type CalendarTag = {
  tag_id: string;
  name: string;
  color: string;
  created_at: string;
  updated_at: string;
};

export async function fetchTags(): Promise<CalendarTag[]> {
  return unwrap<CalendarTag[]>(await apiRequest<Envelope<CalendarTag[]>>("/calendar/tags"));
}

export async function createTag(payload: { name: string; color: string }): Promise<CalendarTag> {
  return unwrap<CalendarTag>(await apiRequest<Envelope<CalendarTag>>("/calendar/tags", { method: "POST", body: payload }));
}

export async function updateTag(tagId: string, patch: { name?: string; color?: string }): Promise<CalendarTag> {
  return unwrap<CalendarTag>(await apiRequest<Envelope<CalendarTag>>(`/calendar/tags/${tagId}`, { method: "PATCH", body: patch }));
}

export async function deleteTag(tagId: string): Promise<void> {
  await apiRequest<unknown>(`/calendar/tags/${tagId}`, { method: "DELETE" });
}

// ─── Events ───────────────────────────────────────────────────────────────────

export async function fetchEvents(): Promise<CalendarEvent[]> {
  const raw = await apiRequest<Envelope<CalendarEvent[]>>("/calendar/events");
  const data = unwrap<CalendarEvent[]>(raw);
  return Array.isArray(data) ? data : [];
}

export async function createEvent(payload: {
  calendar_id: string;
  tag_ids?: string[];
  color?: string | null;
  title: string;
  description?: string;
  location?: string;
  location_lat?: number | null;
  location_lon?: number | null;
  all_day: boolean;
  allows_overlap: boolean;
  start_at: string;
  end_at: string;
  recurrence_days: number[];
  recurrence_start: string | null;
  recurrence_end: string | null;
  recurrence_timezone: string | null;
}): Promise<CalendarEvent> {
  const raw = await apiRequest<Envelope<CalendarEvent>>("/calendar/events", {
    method: "POST",
    body: payload,
  });
  return unwrap<CalendarEvent>(raw);
}

export async function updateEvent(
  eventId: string,
  patch: Partial<{
    calendar_id: string;
    tag_ids: string[];
    color: string | null;
    title: string;
    description: string | null;
    location: string | null;
    location_lat: number | null;
    location_lon: number | null;
    all_day: boolean;
    allows_overlap: boolean;
    start_at: string;
    end_at: string;
    recurrence_days: number[];
    recurrence_start: string | null;
    recurrence_end: string | null;
    recurrence_timezone: string | null;
  }>,
): Promise<CalendarEvent> {
  const raw = await apiRequest<Envelope<CalendarEvent>>(`/calendar/events/${eventId}`, {
    method: "PATCH",
    body: patch,
  });
  return unwrap<CalendarEvent>(raw);
}

export async function deleteEvent(eventId: string): Promise<void> {
  await apiRequest<unknown>(`/calendar/events/${eventId}`, { method: "DELETE" });
}

// ─── Tasks ────────────────────────────────────────────────────────────────────
// Planning reads and edits tasks through its own routes, so it works where the Tasks app is disabled.

export type { GhostPlacement, Task, TaskBoard, TaskStatus } from "./tasks";

export const { fetchTasks, createTask, updateTask, duplicateTask, deleteTask, fetchBoards } = taskRecords("/calendar/tasks");

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export async function fetchGhostPlacements(): Promise<GhostPlacement[]> {
  return unwrap(await apiRequest(`/calendar/tasks/ghost-placements?timezone=${encodeURIComponent(timeZone())}`));
}

export type PlanOptions = {
  board_ids: string[];
  horizon_days: number;
  /** For cards without an estimate; null leaves them out. */
  default_duration_minutes: number | null;
  day_start: string;
  day_end: string;
  /** Replaces the upcoming events generated earlier. */
  replan: boolean;
};
export type UnplacedReason = "no_duration" | "prerequisites" | "deadline" | "no_slot";
export type PlanPreview = { planned: GhostPlacement[]; unplaced: { task_id: string; reason: UnplacedReason }[] };

export async function previewPlan(options: PlanOptions): Promise<PlanPreview> {
  return unwrap(await apiRequest("/calendar/plan/preview", { method: "POST", body: { ...options, timezone: timeZone() } }));
}

export async function applyPlan(payload: { calendar_id: string; board_ids: string[]; items: GhostPlacement[]; replan: boolean }): Promise<{ created: CalendarEvent[]; removed: number }> {
  return unwrap(await apiRequest("/calendar/plan/apply", { method: "POST", body: payload }));
}

// ─── Masks ────────────────────────────────────────────────────────────────────

export type MaskSlot = { day: number; start: string; end: string };
export type MaskDateRange = { start_date: string; end_date: string; start: string; end: string };
export type MaskOperation = { op: 'add' | 'subtract'; mask_id: string };

export type Mask = {
  mask_id: string;
  name: string;
  type: 'native' | 'custom';
  slots: MaskSlot[];
  date_ranges: MaskDateRange[];
  operations: MaskOperation[];
  created_at: string;
  updated_at: string;
};

export async function fetchMasks(): Promise<Mask[]> {
  const raw = await apiRequest<Envelope<Mask[]>>("/calendar/masks");
  const data = unwrap<Mask[]>(raw);
  return Array.isArray(data) ? data : [];
}

export async function createMask(payload: Omit<Mask, 'mask_id' | 'created_at' | 'updated_at'>): Promise<Mask> {
  const raw = await apiRequest<Envelope<Mask>>("/calendar/masks", { method: "POST", body: payload });
  return unwrap<Mask>(raw);
}

export async function updateMask(maskId: string, patch: Partial<Omit<Mask, 'mask_id' | 'created_at' | 'updated_at'>>): Promise<Mask> {
  const raw = await apiRequest<Envelope<Mask>>(`/calendar/masks/${maskId}`, { method: "PATCH", body: patch });
  return unwrap<Mask>(raw);
}

export async function deleteMask(maskId: string): Promise<void> {
  await apiRequest<unknown>(`/calendar/masks/${maskId}`, { method: "DELETE" });
}

// ─── Geocode ──────────────────────────────────────────────────────────────────

export type GeocodeResult = {
  display_name: string;
  lat: number;
  lon: number;
  type: string;
};

export async function geocodeLocation(q: string): Promise<GeocodeResult[]> {
  const raw = await apiRequest<Envelope<GeocodeResult[]>>(`/calendar/geocode?q=${encodeURIComponent(q)}`);
  const data = unwrap<GeocodeResult[]>(raw);
  return Array.isArray(data) ? data : [];
}
