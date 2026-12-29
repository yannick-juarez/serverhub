import type { CalendarEvent } from "../../api/calendar";
import { toLocalDateStr } from "../../components/planning/text";

function zonedDateTimeToIso(date: string, time: string, timeZone: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const targetWallTime = Date.UTC(year, month - 1, day, hour, minute);
  let instant = targetWallTime;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  for (let iteration = 0; iteration < 2; iteration += 1) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(instant))
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, Number(part.value)]),
    );
    const representedWallTime = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    instant += targetWallTime - representedWallTime;
  }
  return new Date(instant).toISOString();
}

export function expandRecurringEvents(events: CalendarEvent[], rangeStart: Date, rangeEnd: Date): CalendarEvent[] {
  const visibleStart = toLocalDateStr(rangeStart);
  const visibleEnd = toLocalDateStr(rangeEnd);
  return events.flatMap((event) => {
    if (event.recurrence_days.length === 0 || !event.recurrence_start || !event.recurrence_end) return [event];
    const startDate = event.recurrence_start > visibleStart ? event.recurrence_start : visibleStart;
    const endDate = event.recurrence_end < visibleEnd ? event.recurrence_end : visibleEnd;
    if (startDate > endDate) return [];
    const timeZone = event.recurrence_timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    const durationMs = new Date(event.end_at).getTime() - new Date(event.start_at).getTime();
    const recurrenceTime = event.all_day ? "00:00" : new Intl.DateTimeFormat("en-GB", {
      timeZone, hourCycle: "h23", hour: "2-digit", minute: "2-digit",
    }).format(new Date(event.start_at)).replace(" h ", ":");
    const cursor = new Date(`${startDate}T00:00:00Z`);
    const occurrences: CalendarEvent[] = [];
    while (cursor.toISOString().slice(0, 10) <= endDate) {
      const date = cursor.toISOString().slice(0, 10);
      if (event.recurrence_days.includes(cursor.getUTCDay())) {
        const occurrenceStart = event.all_day ? `${date}T00:00:00.000Z` : zonedDateTimeToIso(date, recurrenceTime, timeZone);
        const occurrenceEnd = event.all_day ? `${date}T23:59:59.000Z`
          : new Date(new Date(occurrenceStart).getTime() + durationMs).toISOString();
        occurrences.push({ ...event, start_at: occurrenceStart, end_at: occurrenceEnd, occurrence_id: `${event.event_id}-${date}` });
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return occurrences;
  });
}
