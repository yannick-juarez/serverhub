import type { CalendarEvent, GhostPlacement, Task, TaskStatus } from "../../api/calendar";
import { taskPlacements } from "../../components/planning/slots";

export function buildTaskBoard(tasks: Task[], events: CalendarEvent[], ghosts: GhostPlacement[], now: number) {
  const taskMap = new Map(tasks.map((task) => [task.task_id, task]));
  const eventMap = new Map(events.map((event) => [event.event_id, event]));
  const placements = new Map<string, GhostPlacement>();
  for (const ghost of taskPlacements(events, ghosts)) {
    if (new Date(ghost.suggested_end).getTime() <= now) continue;
    const previous = placements.get(ghost.task_id);
    if (!previous || ghost.suggested_start < previous.suggested_start) placements.set(ghost.task_id, ghost);
  }
  function blockedReason(task: Task): string | null {
    if (task.dependencies.some((id) => taskMap.get(id)?.status !== "done")) return "Prerequisites not completed";
    if (task.dependency_event_ids.some((id) => {
      const event = eventMap.get(id);
      return !event || new Date(event.start_at).getTime() > now;
    })) return "Waiting for an event";
    return null;
  }
  function requirements(task: Task): { met: number; total: number } | null {
    const total = task.dependencies.length + task.dependency_event_ids.length;
    if (!total) return null;
    return { total, met: task.dependencies.filter((id) => taskMap.get(id)?.status === "done").length
      + task.dependency_event_ids.filter((id) => { const event = eventMap.get(id); return event && new Date(event.start_at).getTime() <= now; }).length };
  }
  function scheduledStart(task: Task): string | null {
    return task.type === "fixed" ? task.start_at : placements.get(task.task_id)?.suggested_start ?? null;
  }
  function deadline(task: Task): string | null {
    return (task.deadline_event_id ? eventMap.get(task.deadline_event_id)?.start_at : null) ?? task.deadline;
  }
  function comparePending(a: Task, b: Task): number {
    const blocked = Number(Boolean(blockedReason(a))) - Number(Boolean(blockedReason(b)));
    if (blocked) return blocked;
    const aStart = scheduledStart(a);
    const bStart = scheduledStart(b);
    if (aStart && bStart && aStart !== bStart) return aStart.localeCompare(bStart);
    if (Boolean(aStart) !== Boolean(bStart)) return aStart ? -1 : 1;
    return b.priority - a.priority || (deadline(a) ?? "9999").localeCompare(deadline(b) ?? "9999")
      || a.created_at.localeCompare(b.created_at) || a.task_id.localeCompare(b.task_id);
  }
  const byStatus: Record<TaskStatus, Task[]> = { todo: [], in_progress: [], done: [], failed: [] };
  for (const task of tasks) byStatus[task.status].push(task);
  byStatus.todo.sort(comparePending);
  byStatus.in_progress.sort((a, b) => (a.started_at ?? a.updated_at).localeCompare(b.started_at ?? b.updated_at));
  byStatus.done.sort((a, b) => (b.completed_at ?? b.updated_at).localeCompare(a.completed_at ?? a.updated_at));
  byStatus.failed.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  return { byStatus, blockedReason, requirements, scheduledStart, deadline };
}
