import type { CalendarEvent, GhostPlacement, Task, TaskBoard } from "../../api/calendar";
import { normalizeSearch } from "../../components/planning/text";

export type DueFilter = "overdue" | "week" | "none";
export type Filters = { query: string; labels: string[]; members: string[]; due: DueFilter | null };
export const NO_FILTERS: Filters = { query: "", labels: [], members: [], due: null };
export const isFiltering = (filters: Filters) => !!filters.query.trim() || !!filters.labels.length || !!filters.members.length || !!filters.due;

const DAY = 24 * 3600 * 1000;
export const isOpen = (task: Task) => task.status === "todo" || task.status === "in_progress";

/** When a card is due: the start of the event it is linked to, otherwise its own date. */
export function dueDate(task: Task, events: CalendarEvent[]): string | null {
  return (task.deadline_event_id ? events.find((event) => event.event_id === task.deadline_event_id)?.start_at : null) ?? task.deadline;
}

export type DueTone = "done" | "overdue" | "soon" | "later";
export function dueTone(task: Task, due: string, now: number): DueTone {
  if (!isOpen(task)) return "done";
  const left = new Date(due).getTime() - now;
  return left < 0 ? "overdue" : left < DAY ? "soon" : "later";
}

export function matchesFilters(task: Task, filters: Filters, events: CalendarEvent[], now: number): boolean {
  if (filters.labels.length && !filters.labels.some((id) => task.label_ids.includes(id))) return false;
  if (filters.members.length && !filters.members.some((id) => task.assignee_ids.includes(id))) return false;
  if (filters.due) {
    const due = dueDate(task, events);
    if (filters.due === "none") { if (due) return false; }
    else {
      if (!due || !isOpen(task)) return false;
      const left = new Date(due).getTime() - now;
      if (filters.due === "overdue" ? left >= 0 : left < 0 || left > 7 * DAY) return false;
    }
  }
  const text = normalizeSearch([task.title, task.notes, task.location, ...task.checklists.flatMap((list) => list.items.map((item) => item.text))]
    .filter(Boolean).join("\n"));
  return normalizeSearch(filters.query).split(/\s+/).every((word) => text.includes(word));
}

/** Open cards of a list, in order. */
export function cardsOf(tasks: Task[], listId: string): Task[] {
  return tasks.filter((task) => task.list_id === listId && !task.archived_at)
    .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
}

export function checklistProgress(task: Task): { done: number; total: number } | null {
  const items = task.checklists.flatMap((list) => list.items);
  return items.length ? { done: items.filter((item) => item.done).length, total: items.length } : null;
}

/** The card in its new place, before the server confirms. */
export function moveLocally(tasks: Task[], taskId: string, listId: string, beforeId: string | null, boards: TaskBoard[]): Task[] {
  const list = boards.flatMap((board) => board.lists).find((item) => item.list_id === listId);
  const task = tasks.find((item) => item.task_id === taskId);
  if (!list || !task) return tasks;
  const column = cardsOf(tasks, listId).filter((item) => item.task_id !== taskId);
  const index = beforeId ? column.findIndex((item) => item.task_id === beforeId) : -1;
  column.splice(index < 0 ? column.length : index, 0, { ...task, list_id: listId, board_id: list.board_id, status: list.status });
  const placed = new Map(column.map((item, order) => [item.task_id, { ...item, position: order + 1 }]));
  return tasks.map((item) => placed.get(item.task_id) ?? item);
}

export type Slot = { start: string; planned: boolean };
/** The next slot of each card: an event generated in Planning, otherwise the slot the scheduler suggests. */
export function nextSlots(events: CalendarEvent[], ghosts: GhostPlacement[], now: number): Map<string, Slot> {
  const slots = new Map<string, Slot>();
  const add = (id: string, start: string, end: string, planned: boolean) => {
    if (new Date(end).getTime() <= now) return;
    const previous = slots.get(id);
    if (!previous || (planned && !previous.planned) || (planned === previous.planned && start < previous.start)) slots.set(id, { start, planned });
  };
  for (const ghost of ghosts) add(ghost.task_id, ghost.suggested_start, ghost.suggested_end, false);
  for (const event of events) if (event.task_id) add(event.task_id, event.start_at, event.end_at, true);
  return slots;
}

export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60}` : ""}`;
}

export function formatDate(iso: string, withTime = true): string {
  const date = new Date(iso);
  const midnight = date.getHours() === 0 && date.getMinutes() === 0;
  return date.toLocaleString("en-GB", {
    day: "numeric", month: "short", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    ...(withTime && !midnight ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

/** Look shared by every task card: board, graph and focus. */
export const cardClass = "rounded-xl border text-left text-xs outline-none transition focus-visible:ring-2 focus-visible:ring-white/30";
export const cardTone = (selected: boolean) => selected ? "border-white/30 bg-white/[0.08]" : "border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.05]";
