import type { Calendar, CalendarEvent } from '../../api/calendar';
import type { GraphEventSource } from '../../api/graphs';

/**
 * Graph sources are read-only calendars keyed `graph:<graphId>:<nodeId>`; their events use that key as calendar_id
 * and `<key>|<row key>` as event_id, so they never reach the calendar API.
 */
export const graphCalendarKey = (source: Pick<GraphEventSource, 'graphId' | 'nodeId'>): string => `graph:${source.graphId}:${source.nodeId}`;
export const isGraphCalendar = (calendarId: string | null | undefined): boolean => !!calendarId?.startsWith('graph:');
export const isGraphEvent = (event: Pick<CalendarEvent, 'calendar_id'>): boolean => isGraphCalendar(event.calendar_id);
export const GRAPH_COLOR = '#8b5cf6';
/** The unique key of a graph event (`<calendar>|<key>`), used to save local edits of an editable live calendar. */
export const graphEventKey = (eventId: string): string => eventId.slice(eventId.indexOf('|') + 1);

const text = (value: unknown): string => value === null || value === undefined ? '' : String(value).trim();
const coordinate = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

/** A source as a calendar, so the views find its name and colour like any other. */
export function graphCalendar(source: GraphEventSource): Calendar {
  return { calendar_id: graphCalendarKey(source), name: source.name, color: GRAPH_COLOR, description: 'Computed live by a graph: read-only',
    created_at: source.updatedAt, updated_at: source.updatedAt };
}

/**
 * Turns the bound rows of an Events output into events the views can show, with the same defaults as a sync:
 * no valid end means one hour after the start, or the end of the day for all-day events. Rows without a valid start are dropped.
 */
export function graphRowsToEvents(source: GraphEventSource, rows: Record<string, unknown>[]): { events: CalendarEvent[]; overridden: Set<string> } {
  const calendarId = graphCalendarKey(source);
  const seen = new Set<string>();
  const overridden = new Set<string>();
  const events = rows.flatMap((row, position): CalendarEvent[] => {
    // Bind → Event already parsed dates into ISO strings and "all day" into a boolean.
    const start = new Date(text(row.start));
    if (!text(row.start) || !Number.isFinite(start.getTime())) return [];
    const allDay = row.allDay === true;
    let end = text(row.end) ? new Date(text(row.end)) : null;
    if (!end || !Number.isFinite(end.getTime()) || end <= start) {
      end = allDay ? new Date(start.getTime() + 24 * 3600_000 - 1) : new Date(start.getTime() + 3600_000);
    }
    let key = text(row.key) || `#${position}`;
    while (seen.has(key)) key = `${key}#${position}`;
    seen.add(key);
    // Rows edited in Planning (editable live calendar) carry `overridden` and may hold a colour and coordinates.
    if (row.overridden === true) overridden.add(`${calendarId}|${key}`);
    const color = text(row.color);
    return [{
      event_id: `${calendarId}|${key}`, calendar_id: calendarId, tag_ids: [], color: /^#[0-9a-f]{6}$/i.test(color) ? color : null,
      title: text(row.title).slice(0, 300) || 'Untitled event',
      description: text(row.description) || null, location: text(row.location) || null, location_lat: coordinate(row.locationLat), location_lon: coordinate(row.locationLon),
      all_day: allDay, allows_overlap: true,
      start_at: start.toISOString(), end_at: end.toISOString(),
      recurrence_days: [], recurrence_start: null, recurrence_end: null, recurrence_timezone: null,
      created_at: source.updatedAt, updated_at: source.updatedAt,
    }];
  });
  return { events, overridden };
}
