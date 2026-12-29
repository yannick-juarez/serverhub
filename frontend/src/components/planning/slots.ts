import type { CalendarEvent, GhostPlacement } from "../../api/calendar";

/** Where tasks sit in the calendar: the events generated from them, and the slots suggested for the others. */
export function taskPlacements(events: CalendarEvent[], ghosts: GhostPlacement[]): GhostPlacement[] {
  return [...ghosts, ...events.flatMap((event) => event.task_id
    ? [{ task_id: event.task_id, suggested_start: event.start_at, suggested_end: event.end_at }] : [])];
}
