import { newId } from '../storage/ids';
import { getDb, readStorageSync, writeStorageSync } from '../storage/db';
import { ensureStorageReady, type StoredCalendarEvent } from '../storage/storage.service';
import { computeSchedule, type GhostPlacement, type ScheduleOptions, type Schedule } from './scheduler';
import { inScope, notFound, scopedCalendarIds } from './scope';

export type PlanPreview = Pick<Schedule, 'planned' | 'unplaced'>;

/** Slots found for the tasks of the chosen boards. Nothing is saved until `applyPlan`. */
export async function previewPlan(options: ScheduleOptions & { boardIds: string[] }): Promise<PlanPreview> {
  const { planned, unplaced } = await computeSchedule(options);
  return { planned, unplaced };
}

/**
 * Turns previewed slots into calendar events linked to their task. With `replan`, the upcoming events generated
 * earlier for the to-do tasks of these boards are replaced; events already started or past are always kept.
 */
export async function applyPlan(
  { calendarId, boardIds, items, replan }: { calendarId: string; boardIds: string[]; items: GhostPlacement[]; replan: boolean },
  environmentId?: string,
): Promise<{ created: StoredCalendarEvent[]; removed: number }> {
  ensureStorageReady();
  const db = getDb();
  return db.transaction(() => {
    const current = readStorageSync(db);
    if (!scopedCalendarIds(current.calendar.calendars, environmentId).has(calendarId)) throw notFound('Calendar not found');
    const tasks = new Map(current.calendar.tasks
      .filter((task) => inScope(task.environment_id, environmentId) && !!task.board_id && boardIds.includes(task.board_id))
      .map((task) => [task.task_id, task]));
    const now = new Date();
    const kept = current.calendar.events.filter((event) => !(replan && event.task_id && tasks.get(event.task_id)?.status === 'todo'
      && new Date(event.start_at) > now));

    const created = items.map((item): StoredCalendarEvent => {
      const task = tasks.get(item.task_id);
      if (!task) throw notFound('Task not found');
      if (task.status !== 'todo' || task.archived_at) {
        throw Object.assign(new Error(`“${task.title}” is no longer to do. Preview the plan again.`), { statusCode: 409 });
      }
      return {
        event_id: newId(), calendar_id: calendarId, tag_ids: [], color: task.color, title: task.title, description: task.notes,
        location: task.location, location_lat: task.location_lat, location_lon: task.location_lon,
        all_day: false, allows_overlap: task.allows_overlap, start_at: item.suggested_start, end_at: item.suggested_end,
        recurrence_days: [], recurrence_start: null, recurrence_end: null, recurrence_timezone: null,
        task_id: task.task_id, created_at: now.toISOString(), updated_at: now.toISOString(),
      };
    });
    writeStorageSync(db, { ...current, calendar: { ...current.calendar, events: [...kept, ...created] } });
    return { created, removed: current.calendar.events.length - kept.length };
  })();
}
