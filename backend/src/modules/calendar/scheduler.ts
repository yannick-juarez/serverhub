import { readStorage, type StoredMask, type StoredTask } from '../storage/storage.service';
import { archivedBoardIds } from '../tasks/boards.service';
import { inScope, isMaskVisible, scopedCalendarIds } from './scope';

// ─── Scheduling Engine ────────────────────────────────────────────────────────

type ResolvedInterval = { start: number; end: number };

function resolveMaskIntervals(
  maskId: string,
  date: string,
  dayOfWeek: number,
  allMasks: StoredMask[],
  depth = 0,
): ResolvedInterval[] {
  if (depth > 8) return []; // cycle guard
  const mask = allMasks.find((m) => m.mask_id === maskId);
  if (!mask) return [];

  let intervals = [
    ...mask.slots
      .filter((slot) => slot.day === dayOfWeek)
      .map((slot) => ({ start: timeToMinutes(slot.start), end: timeToMinutes(slot.end) })),
    ...(mask.date_ranges ?? [])
      .filter((range) => range.start_date <= date && range.end_date >= date)
      .map((range) => ({ start: timeToMinutes(range.start), end: timeToMinutes(range.end) })),
  ];
  intervals = mergeIntervals(intervals);

  for (const op of mask.operations) {
    const opIntervals = resolveMaskIntervals(op.mask_id, date, dayOfWeek, allMasks, depth + 1);
    if (op.op === 'add') {
      intervals = mergeIntervals([...intervals, ...opIntervals]);
    } else {
      intervals = subtractIntervals(intervals, opIntervals);
    }
  }

  return intervals;
}

function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function minutesToTime(minutes: number): string {
  if (minutes === 24 * 60) return '24:00';
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function validTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format();
    return timeZone;
  } catch {
    return 'UTC';
  }
}

function zonedParts(date: Date, timeZone: string): Record<string, number> {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  return Object.fromEntries(
    parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]),
  );
}

function dateInTimeZone(date: Date, timeZone: string): string {
  const parts = zonedParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

function timeInTimeZone(date: Date, timeZone: string): string {
  const parts = zonedParts(date, timeZone);
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

function zonedDateTime(date: string, time: string, timeZone: string): Date {
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const targetWallTime = Date.UTC(year, month - 1, day, hour, minute);
  let instant = targetWallTime;

  for (let iteration = 0; iteration < 2; iteration += 1) {
    const parts = zonedParts(new Date(instant), timeZone);
    const representedWallTime = Date.UTC(
      parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second,
    );
    instant += targetWallTime - representedWallTime;
  }

  return new Date(instant);
}

function maskWindowEnd(
  maskId: string,
  date: string,
  interval: ResolvedInterval,
  masks: StoredMask[],
  timeZone: string,
  requiredEnd: Date,
): Date {
  let end = zonedDateTime(date, minutesToTime(interval.end), timeZone);
  let endMinutes = interval.end;
  const cursor = new Date(`${date}T00:00:00Z`);
  // Join adjacent daily windows so a continuous night is not cut at midnight.
  while (endMinutes === 1440 && end < requiredEnd) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const nextDate = cursor.toISOString().slice(0, 10);
    const next = resolveMaskIntervals(maskId, nextDate, cursor.getUTCDay(), masks)
      .find((candidate) => candidate.start === 0);
    if (!next) break;
    endMinutes = next.end;
    end = zonedDateTime(nextDate, minutesToTime(endMinutes), timeZone);
  }
  return end;
}

function mergeIntervals(intervals: ResolvedInterval[]): ResolvedInterval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: ResolvedInterval[] = [];
  for (const interval of sorted) {
    if (merged.length && interval.start <= merged[merged.length - 1].end) {
      merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
}

function subtractIntervals(base: ResolvedInterval[], subtract: ResolvedInterval[]): ResolvedInterval[] {
  const result: ResolvedInterval[] = [];
  for (const interval of base) {
    let segments: ResolvedInterval[] = [{ ...interval }];
    for (const subtracted of subtract) {
      const next: { start: number; end: number }[] = [];
      for (const seg of segments) {
        if (subtracted.end <= seg.start || subtracted.start >= seg.end) {
          next.push(seg);
        } else {
          if (subtracted.start > seg.start) next.push({ start: seg.start, end: subtracted.start });
          if (subtracted.end < seg.end) next.push({ start: subtracted.end, end: seg.end });
        }
      }
      segments = next;
    }
    result.push(...segments);
  }
  return result;
}

export type GhostPlacement = {
  task_id: string;
  suggested_start: string; // ISO
  suggested_end: string;   // ISO
};

function remainingTaskDurationMinutes(task: StoredTask, defaultMinutes = 30): number {
  const unitDuration = task.duration_minutes ?? defaultMinutes;
  if (task.target_count == null || task.current_count == null) return unitDuration;
  return unitDuration * Math.max(0, task.target_count - task.current_count);
}

export type ScheduleOptions = {
  timeZone?: string;
  environmentId?: string;
  /** Only place the tasks of these boards; every task when omitted. */
  boardIds?: string[];
  /** How far ahead to look for a free slot. */
  horizonDays?: number;
  /** Duration given to tasks without an estimate; without it they are left out. */
  defaultDurationMinutes?: number | null;
  /** Daily hours, in the schedule's time zone, of the tasks that have no mask. */
  dayStart?: string;
  dayEnd?: string;
  /** Place again the tasks that already have upcoming generated events, as if those events were gone. */
  replan?: boolean;
};

export type UnplacedReason = 'no_duration' | 'prerequisites' | 'deadline' | 'no_slot';

export type Schedule = {
  /** Tasks in progress, from when they started to their expected end. */
  active: GhostPlacement[];
  planned: GhostPlacement[];
  unplaced: { task_id: string; reason: UnplacedReason }[];
};

export async function computeGhostPlacements(requestTimeZone = 'UTC', environmentId?: string): Promise<GhostPlacement[]> {
  const { active, planned } = await computeSchedule({ timeZone: requestTimeZone, environmentId });
  return [...active, ...planned];
}

/**
 * Finds a slot for every dynamic task still to do, in dependency order.
 * Planned prerequisite completion times unlock their dependants during the same pass.
 */
export async function computeSchedule({
  timeZone: requestTimeZone = 'UTC', environmentId, boardIds, horizonDays = 28, defaultDurationMinutes = null,
  dayStart = '08:00', dayEnd = '22:00', replan = false,
}: ScheduleOptions): Promise<Schedule> {
  const storage = await readStorage();
  const calendarIds = scopedCalendarIds(storage.calendar.calendars, environmentId);
  const scopedTasks = (storage.calendar.tasks ?? []).filter((task) => inScope(task.environment_id, environmentId));
  const archivedBoards = archivedBoardIds();
  const tasks = scopedTasks.filter((task) => !task.archived_at && !(task.board_id && archivedBoards.has(task.board_id)));
  const isSelected = (task: StoredTask) => !boardIds || (!!task.board_id && boardIds.includes(task.board_id));
  const events = (storage.calendar.events ?? []).filter((event) => environmentId === undefined || calendarIds.has(event.calendar_id));
  const masks = (storage.calendar.masks ?? []).filter((mask) => isMaskVisible(mask, environmentId));
  const horizonMs = horizonDays * 24 * 3600 * 1000;

  // An event-based dependency is "done" when the event's start time has passed
  const now = new Date();
  const passedEvents = new Set(events.filter((e) => new Date(e.start_at) <= now).map((e) => e.event_id));
  const completionTimes = new Map<string, Date>();

  // Events already generated from tasks: a task keeps its upcoming ones, unless it is being planned again.
  const replanned = new Set(replan ? tasks.filter((task) => task.status === 'todo' && isSelected(task)).map((task) => task.task_id) : []);
  const busyEvents = events.filter((event) => !(event.task_id && replanned.has(event.task_id) && new Date(event.start_at) > now));
  const plannedUntil = new Map<string, Date>();
  for (const event of busyEvents) {
    const end = new Date(event.end_at);
    if (!event.task_id || end <= now) continue;
    const previous = plannedUntil.get(event.task_id);
    if (!previous || previous < end) plannedUntil.set(event.task_id, end);
  }

  const activePlacements: Array<{ task: StoredTask; start: Date; end: Date }> = [];
  for (const task of scopedTasks) {
    if (task.status === 'done') completionTimes.set(task.task_id, now);
  }
  for (const task of tasks) {
    if (task.status === 'done') continue;
    const planned = plannedUntil.get(task.task_id);
    if (planned) completionTimes.set(task.task_id, planned);
    else if (task.type === 'fixed' && task.end_at) completionTimes.set(task.task_id, new Date(task.end_at));
    else if (task.type === 'dynamic' && task.status === 'in_progress' && task.duration_minutes != null) {
      const start = new Date(task.started_at ?? task.updated_at);
      const remainingDuration = remainingTaskDurationMinutes(task);
      const end = task.target_count == null
        ? new Date(start.getTime() + remainingDuration * 60 * 1000)
        : new Date(now.getTime() + remainingDuration * 60 * 1000);
      activePlacements.push({ task, start, end });
      completionTimes.set(task.task_id, end);
    }
  }

  const pending = new Map(
    tasks
      .filter((task) => task.type === 'dynamic' && task.status === 'todo' && isSelected(task) && !plannedUntil.has(task.task_id)
        && (task.duration_minutes ?? defaultDurationMinutes) != null)
      .map((task) => [task.task_id, task]),
  );

  const unplaced: Schedule['unplaced'] = tasks
    .filter((task) => task.type === 'dynamic' && task.status === 'todo' && isSelected(task) && !plannedUntil.has(task.task_id)
      && !pending.has(task.task_id))
    .map((task) => ({ task_id: task.task_id, reason: 'no_duration' }));

  // Resolve effective deadline: prefer event-linked deadline
  function effectiveDeadline(t: typeof tasks[number]): string | null {
    if (t.deadline_event_id) {
      const ev = events.find((e) => e.event_id === t.deadline_event_id);
      if (ev) return ev.start_at;
    }
    return t.deadline ?? null;
  }

  function distanceFromLastLocation(
    task: typeof tasks[number],
    lastLocation: { lat: number; lon: number } | null,
  ): number {
    if (!lastLocation || task.location_lat == null || task.location_lon == null) return Number.POSITIVE_INFINITY;
    const toRadians = (degrees: number) => degrees * Math.PI / 180;
    const latitudeDelta = toRadians(task.location_lat - lastLocation.lat);
    const longitudeDelta = toRadians(task.location_lon - lastLocation.lon);
    const startLatitude = toRadians(lastLocation.lat);
    const endLatitude = toRadians(task.location_lat);
    const haversine = Math.sin(latitudeDelta / 2) ** 2
      + Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(longitudeDelta / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
  }

  let lastLocation: { lat: number; lon: number } | null = null;

  function compareTasks(a: typeof tasks[number], b: typeof tasks[number]): number {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const da = effectiveDeadline(a);
    const db = effectiveDeadline(b);
    if (da && db) return da.localeCompare(db);
    if (da) return -1;
    if (db) return 1;
    const distanceDelta = distanceFromLastLocation(a, lastLocation) - distanceFromLastLocation(b, lastLocation);
    if (Number.isFinite(distanceDelta) && distanceDelta !== 0) return distanceDelta;
    if (a.created_at !== b.created_at) return a.created_at.localeCompare(b.created_at);
    return 0;
  }

  // Track occupied slots to avoid overlaps between ghost placements
  const occupied: { start: Date; end: Date }[] = [];

  // Also account for existing fixed and recurring events
  for (const ev of busyEvents) {
    if (ev.allows_overlap) continue;
    if (ev.recurrence_days.length > 0 && ev.recurrence_start && ev.recurrence_end) {
      const timeZone = validTimeZone(ev.recurrence_timezone || requestTimeZone);
      const horizonEnd = dateInTimeZone(new Date(now.getTime() + horizonMs), timeZone);
      const today = dateInTimeZone(now, timeZone);
      const rangeStart = ev.recurrence_start > today ? ev.recurrence_start : today;
      const rangeEnd = ev.recurrence_end < horizonEnd ? ev.recurrence_end : horizonEnd;
      const durationMs = new Date(ev.end_at).getTime() - new Date(ev.start_at).getTime();
      const recurrenceTime = ev.all_day ? '00:00' : timeInTimeZone(new Date(ev.start_at), timeZone);
      const cursor = new Date(`${rangeStart}T00:00:00Z`);

      while (cursor.toISOString().slice(0, 10) <= rangeEnd) {
        const date = cursor.toISOString().slice(0, 10);
        if (ev.recurrence_days.includes(cursor.getUTCDay())) {
          const start = zonedDateTime(date, recurrenceTime, timeZone);
          const end = ev.all_day
            ? zonedDateTime(date, '23:59', timeZone)
            : new Date(start.getTime() + durationMs);
          occupied.push({ start, end });
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
    } else {
      occupied.push({ start: new Date(ev.start_at), end: new Date(ev.end_at) });
    }
  }
  // Fixed tasks
  for (const t of tasks) {
    if (t.type === 'fixed' && !t.allows_overlap && t.start_at && t.end_at) {
      occupied.push({ start: new Date(t.start_at), end: new Date(t.end_at) });
    }
  }

  for (const active of activePlacements) {
    if (!active.task.allows_overlap) occupied.push({ start: active.start, end: active.end });
  }

  const active: GhostPlacement[] = activePlacements.map(({ task, start, end }) => ({
    task_id: task.task_id,
    suggested_start: start.toISOString(),
    suggested_end: end.toISOString(),
  }));

  const placements: GhostPlacement[] = [];
  const markUnplaced = (task: StoredTask, deadline: Date | null) =>
    unplaced.push({ task_id: task.task_id, reason: deadline ? 'deadline' : 'no_slot' });

  while (pending.size > 0) {
    const available = [...pending.values()]
      .filter((task) => task.dependencies.every((dependencyId) => completionTimes.has(dependencyId)))
      .filter((task) => (task.dependency_event_ids ?? []).every(
        (eventId) => passedEvents.has(eventId) || events.some((event) => event.event_id === eventId),
      ))
      .sort(compareTasks);

    if (available.length === 0) break;

    const task = available[0];
    pending.delete(task.task_id);
    const dependencyTimes = task.dependencies
      .map((dependencyId) => completionTimes.get(dependencyId)?.getTime() ?? now.getTime());
    const eventDependencyTimes = (task.dependency_event_ids ?? []).map((eventId) => {
      if (passedEvents.has(eventId)) return now.getTime();
      const event = events.find((candidate) => candidate.event_id === eventId);
      return event ? new Date(event.start_at).getTime() : now.getTime();
    });
    const taskReadyAt = new Date(Math.max(now.getTime(), ...dependencyTimes, ...eventDependencyTimes));
    const placementStartIndex = placements.length;
    const durationMinutes = remainingTaskDurationMinutes(task, defaultDurationMinutes ?? undefined);
    const durationMs = durationMinutes * 60 * 1000;
    const deadlineDate = effectiveDeadline(task) ? new Date(effectiveDeadline(task)!) : null;

    if (task.recurrence_days.length > 0 && task.recurrence_time) {
      const [hours, minutes] = task.recurrence_time.split(':').map(Number);
      const timeZone = validTimeZone(task.recurrence_timezone || requestTimeZone);
      const today = dateInTimeZone(taskReadyAt, timeZone);
      const rangeStart = task.recurrence_start && task.recurrence_start > today ? task.recurrence_start : today;
      const cursor = new Date(`${rangeStart}T00:00:00Z`);
      const defaultRangeEnd = new Date(cursor);
      defaultRangeEnd.setUTCDate(defaultRangeEnd.getUTCDate() + horizonDays);
      const horizonDate = defaultRangeEnd.toISOString().slice(0, 10);
      // Generating events stays inside the requested period; suggestions follow the whole recurrence.
      const rangeEnd = task.recurrence_end && !(boardIds && task.recurrence_end > horizonDate) ? task.recurrence_end : horizonDate;

      while (cursor.toISOString().slice(0, 10) <= rangeEnd) {
        const cursorDate = cursor.toISOString().slice(0, 10);
        const dayOfWeek = cursor.getUTCDay();
        if (task.recurrence_days.includes(dayOfWeek)) {
          const tryStart = zonedDateTime(cursorDate, task.recurrence_time, timeZone);
          const tryEnd = new Date(tryStart.getTime() + durationMs);
          const maskId = task.mask_id;
          const insideMask = !maskId || resolveMaskIntervals(maskId, cursorDate, dayOfWeek, masks).some((interval) =>
            interval.start <= hours * 60 + minutes
            && hours * 60 + minutes < interval.end
            && tryEnd <= maskWindowEnd(maskId, cursorDate, interval, masks, timeZone, tryEnd),
          );
          const beforeDeadline = !deadlineDate || tryEnd <= deadlineDate;
          const conflict = !task.allows_overlap && occupied.some((item) => tryStart < item.end && tryEnd > item.start);

          if (tryStart >= taskReadyAt && insideMask && beforeDeadline && !conflict) {
            placements.push({
              task_id: task.task_id,
              suggested_start: tryStart.toISOString(),
              suggested_end: tryEnd.toISOString(),
            });
            if (!task.allows_overlap) occupied.push({ start: tryStart, end: tryEnd });
          }
        }
        cursor.setUTCDate(cursor.getUTCDate() + 1);
      }
      const firstPlacement = placements.slice(placementStartIndex)
        .sort((left, right) => left.suggested_end.localeCompare(right.suggested_end))[0];
      if (firstPlacement) completionTimes.set(task.task_id, new Date(firstPlacement.suggested_end));
      else markUnplaced(task, deadlineDate);
      if (firstPlacement && task.location_lat != null && task.location_lon != null) {
        lastLocation = { lat: task.location_lat, lon: task.location_lon };
      }
      continue;
    }

    const searchEnd = new Date(now.getTime() + horizonMs);
    const schedulingTimeZone = validTimeZone(task.recurrence_timezone || requestTimeZone);
    let found: GhostPlacement | null = null;

    // Iterate day by day, slot by slot
    const cursor = new Date(taskReadyAt);
    cursor.setSeconds(0, 0);
    // Round up to next 30-min
    const mins = cursor.getMinutes();
    if (mins > 0 && mins <= 30) cursor.setMinutes(30);
    else if (mins > 30) { cursor.setMinutes(0); cursor.setHours(cursor.getHours() + 1); }

    while (cursor < searchEnd && !found) {
      const cursorDate = dateInTimeZone(cursor, schedulingTimeZone);
      const dayOfWeek = new Date(`${cursorDate}T00:00:00Z`).getUTCDay();

      if (task.mask_id) {
        const dayIntervals = resolveMaskIntervals(task.mask_id, cursorDate, dayOfWeek, masks);
        for (const interval of dayIntervals) {
          // Build absolute window for this slot on this day
          const slotStart = zonedDateTime(cursorDate, minutesToTime(interval.start), schedulingTimeZone);
          // Try fitting from max(cursor, slotStart)
          let tryStart = new Date(Math.max(cursor.getTime(), slotStart.getTime()));
          const daySlotEnd = zonedDateTime(cursorDate, minutesToTime(interval.end), schedulingTimeZone);
          if (tryStart >= daySlotEnd) continue;
          let slotEnd = maskWindowEnd(task.mask_id, cursorDate, interval, masks, schedulingTimeZone,
            new Date(tryStart.getTime() + durationMs));
          while (tryStart.getTime() + durationMs <= slotEnd.getTime()) {
            const tryEnd = new Date(tryStart.getTime() + durationMs);
            if (deadlineDate && tryEnd > deadlineDate) break;

            const conflict = !task.allows_overlap && occupied.some(
              (o) => tryStart < o.end && tryEnd > o.start,
            );

            if (!conflict) {
              found = {
                task_id: task.task_id,
                suggested_start: tryStart.toISOString(),
                suggested_end: tryEnd.toISOString(),
              };
              if (!task.allows_overlap) occupied.push({ start: tryStart, end: tryEnd });
              break;
            }
            // Advance past the conflicting slot
            const blocker = occupied.find((o) => tryStart < o.end && tryEnd > o.start);
            if (blocker) tryStart = new Date(blocker.end);
            else tryStart = new Date(tryStart.getTime() + 30 * 60 * 1000);
            if (tryStart >= daySlotEnd) break;
            slotEnd = maskWindowEnd(task.mask_id, cursorDate, interval, masks, schedulingTimeZone,
              new Date(tryStart.getTime() + durationMs));
          }
          if (found) break;
        }
      } else {
        // No mask: the daily hours, in the schedule's time zone
        const windowStart = zonedDateTime(cursorDate, dayStart, schedulingTimeZone);
        const windowEnd = zonedDateTime(cursorDate, dayEnd, schedulingTimeZone);

        let tryStart = new Date(Math.max(cursor.getTime(), windowStart.getTime()));
        while (tryStart.getTime() + durationMs <= windowEnd.getTime()) {
          const tryEnd = new Date(tryStart.getTime() + durationMs);
          if (deadlineDate && tryEnd > deadlineDate) break;

          const conflict = !task.allows_overlap && occupied.some((o) => tryStart < o.end && tryEnd > o.start);
          if (!conflict) {
            found = {
              task_id: task.task_id,
              suggested_start: tryStart.toISOString(),
              suggested_end: tryEnd.toISOString(),
            };
            if (!task.allows_overlap) occupied.push({ start: tryStart, end: tryEnd });
            break;
          }
          const blocker = occupied.find((o) => tryStart < o.end && tryEnd > o.start);
          if (blocker) tryStart = new Date(blocker.end);
          else tryStart = new Date(tryStart.getTime() + 30 * 60 * 1000);
        }
      }

      if (found) break;
      // Advance to next day 00:00
      const nextDate = new Date(`${cursorDate}T00:00:00Z`);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      cursor.setTime(zonedDateTime(nextDate.toISOString().slice(0, 10), '00:00', schedulingTimeZone).getTime());
    }

    if (found) {
      placements.push(found);
      completionTimes.set(task.task_id, new Date(found.suggested_end));
      if (task.location_lat != null && task.location_lon != null) {
        lastLocation = { lat: task.location_lat, lon: task.location_lon };
      }
    } else {
      markUnplaced(task, deadlineDate);
    }
  }

  for (const task of pending.values()) unplaced.push({ task_id: task.task_id, reason: 'prerequisites' });
  return { active, planned: placements, unplaced };
}
