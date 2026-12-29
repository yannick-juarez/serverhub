import type { Calendar, CalendarEvent, CalendarTag, GhostPlacement, Task } from "../../api/calendar";
import { normalizeSearch, toLocalDateStr } from "../../components/planning/text";
import { expandRecurringEvents } from "./recurrence";

export type SearchGroup = "Upcoming" | "Past" | "Unscheduled";
export type SearchResult = { group: SearchGroup; start: string | null } & (
  | { kind: "event"; event: CalendarEvent }
  | { kind: "task"; task: Task }
);

type SearchSource = {
  events: CalendarEvent[];
  tasks: Task[];
  ghosts: GhostPlacement[];
  calendars: Calendar[];
  tags: CalendarTag[];
  hiddenCalendars: Set<string>;
  selectedTagIds: string[];
};

/** The occurrence to show for an event: the current or next one, otherwise the last. */
function nearestOccurrence(event: CalendarEvent, now: Date): CalendarEvent | undefined {
  if (!event.recurrence_days.length || !event.recurrence_start || !event.recurrence_end) return event;
  const around = (date: Date, before: number, after: number) => expandRecurringEvents([event],
    new Date(date.getFullYear(), date.getMonth(), date.getDate() - before), new Date(date.getFullYear(), date.getMonth(), date.getDate() + after));
  const first = new Date(`${event.recurrence_start}T00:00:00`);
  // Days repeat weekly: a week each way always holds an occurrence, unless the recurrence has ended.
  return around(first > now ? first : now, 7, 7).find((occurrence) => !isPast(occurrence, now))
    ?? around(new Date(`${event.recurrence_end}T00:00:00`), 7, 0).pop();
}

function isPast(event: CalendarEvent, now: Date): boolean {
  return event.all_day ? event.end_at.slice(0, 10) < toLocalDateStr(now) : new Date(event.end_at).getTime() < now.getTime();
}

const instant = (result: SearchResult): number => result.start === null ? 0
  : new Date(result.kind === "event" && result.event.all_day ? `${result.start.slice(0, 10)}T00:00:00` : result.start).getTime();

/**
 * Events and tasks holding every word of the query, on any date: upcoming ones first (soonest first),
 * then past ones (latest first), then unscheduled tasks. Hidden calendars and tag filters apply, as in the views.
 */
export function searchPlanning(query: string, source: SearchSource, now: Date): SearchResult[] {
  const words = normalizeSearch(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const calendarNames = new Map(source.calendars.map((calendar) => [calendar.calendar_id, calendar.name]));
  const tagNames = new Map(source.tags.map((tag) => [tag.tag_id, tag.name]));
  const matches = (...fields: (string | null | undefined)[]) => {
    const text = normalizeSearch(fields.filter(Boolean).join("\n"));
    return words.every((word) => text.includes(word));
  };
  const results: SearchResult[] = [];
  for (const event of source.events) {
    if (source.hiddenCalendars.has(event.calendar_id) || !source.selectedTagIds.every((id) => event.tag_ids.includes(id))) continue;
    if (!matches(event.title, event.description, event.location, calendarNames.get(event.calendar_id), ...event.tag_ids.map((id) => tagNames.get(id)))) continue;
    const occurrence = nearestOccurrence(event, now);
    if (occurrence) results.push({ kind: "event", event: occurrence, start: occurrence.start_at, group: isPast(occurrence, now) ? "Past" : "Upcoming" });
  }
  for (const task of source.tasks) {
    if (task.calendar_id && source.hiddenCalendars.has(task.calendar_id)) continue;
    if (!matches(task.title, task.notes, task.location, task.calendar_id && calendarNames.get(task.calendar_id))) continue;
    const closed = task.status === "done" || task.status === "failed";
    const planned = source.ghosts.filter((ghost) => ghost.task_id === task.task_id).map((ghost) => ghost.suggested_start).sort()[0];
    const start = closed ? task.completed_at ?? task.started_at ?? task.start_at
      : task.status === "in_progress" ? task.started_at ?? planned ?? task.start_at : task.start_at ?? planned ?? null;
    const past = closed || (task.status === "todo" && !!task.end_at && new Date(task.end_at).getTime() < now.getTime());
    results.push({ kind: "task", task, start, group: past ? "Past" : start === null ? "Unscheduled" : "Upcoming" });
  }
  const order: SearchGroup[] = ["Upcoming", "Past", "Unscheduled"];
  return results.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)
    || (a.group === "Past" ? instant(b) - instant(a) : instant(a) - instant(b)));
}
