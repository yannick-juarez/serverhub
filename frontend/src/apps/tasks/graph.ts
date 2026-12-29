import type { CalendarEvent, Task } from "../../api/calendar";
import { dueDate, isOpen, type Slot } from "./model";

/** The dependency graph of tasks: what must happen before what, laid out from left to right, and the order to work in. */
export type FlowNode = { key: string; x: number; y: number; order: number | null } & (
  { kind: "task"; task: Task } | { kind: "event"; event: CalendarEvent });
/** `from` comes before `to`. A deadline goes from the task to the event it must be done for. */
export type FlowLink = { id: string; from: string; to: string; kind: "requirement" | "deadline"; met: boolean };
export type Flow = { nodes: FlowNode[]; links: FlowLink[]; lanes: { title: string; y: number }[]; width: number; height: number };

export const NODE = { width: 232, height: 96, gapX: 88, gapY: 20 };
const LANE = 40;
const FREE_COLUMNS = 4;

export const taskKey = (id: string) => `task:${id}`;
export const eventKey = (id: string) => `event:${id}`;

const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/**
 * Open tasks in the order to do them: never before what they require, then those in progress, then the earliest planned slot,
 * then the closest deadline. A task inherits the deadline of what waits for it, so what holds up something urgent comes first.
 */
export function executionOrder(tasks: Task[], events: CalendarEvent[], slots: Map<string, Slot>): Task[] {
  const open = new Map(tasks.filter(isOpen).map((task) => [task.task_id, task]));
  const waiting = new Map<string, string[]>();
  for (const task of open.values()) for (const id of task.dependencies) if (open.has(id)) waiting.set(id, [...waiting.get(id) ?? [], task.task_id]);
  const urgency = new Map<string, string>();
  const urgencyOf = (id: string, seen: Set<string> = new Set()): string => {
    const known = urgency.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return "9999";
    seen.add(id);
    const result = [dueDate(open.get(id)!, events) ?? "9999", ...(waiting.get(id) ?? []).map((next) => urgencyOf(next, seen))].sort(byText)[0];
    urgency.set(id, result);
    return result;
  };
  const compare = (a: Task, b: Task) => Number(b.status === "in_progress") - Number(a.status === "in_progress")
    || byText(slots.get(a.task_id)?.start ?? "9999", slots.get(b.task_id)?.start ?? "9999")
    || byText(urgencyOf(a.task_id), urgencyOf(b.task_id)) || b.priority - a.priority || byText(a.created_at, b.created_at) || byText(a.task_id, b.task_id);
  const left = [...open.values()].sort(compare);
  const result: Task[] = [];
  const placed = new Set<string>();
  while (left.length) {
    const ready = left.findIndex((task) => task.dependencies.every((id) => !open.has(id) || placed.has(id)));
    const [task] = left.splice(Math.max(0, ready), 1);
    placed.add(task.task_id);
    result.push(task);
  }
  return result;
}

/** @param shown tasks to draw. What they are linked to is drawn too. @param pinned events to draw even without a link yet. */
export function buildFlow({ tasks, shown, events, pinned, slots, now }: {
  tasks: Task[]; shown: Task[]; events: CalendarEvent[]; pinned: string[]; slots: Map<string, Slot>; now: number;
}): Flow {
  const taskById = new Map(tasks.map((task) => [task.task_id, task]));
  const eventById = new Map(events.map((event) => [event.event_id, event]));
  const drawnTasks = new Map(shown.map((task) => [task.task_id, task]));
  const drawnEvents = new Set(pinned.filter((id) => eventById.has(id)));
  const links: FlowLink[] = [];
  for (const task of shown) {
    for (const id of task.dependencies) {
      const required = taskById.get(id);
      if (!required) continue;
      drawnTasks.set(id, required);
      links.push({ id: `${id}>${task.task_id}`, from: taskKey(id), to: taskKey(task.task_id), kind: "requirement", met: required.status === "done" });
    }
    for (const id of task.dependency_event_ids) {
      const event = eventById.get(id);
      if (!event) continue;
      drawnEvents.add(id);
      links.push({ id: `${id}>${task.task_id}`, from: eventKey(id), to: taskKey(task.task_id), kind: "requirement", met: Date.parse(event.start_at) <= now });
    }
    if (task.deadline_event_id && eventById.has(task.deadline_event_id)) {
      drawnEvents.add(task.deadline_event_id);
      links.push({ id: `${task.task_id}>${task.deadline_event_id}`, from: taskKey(task.task_id), to: eventKey(task.deadline_event_id), kind: "deadline", met: task.status === "done" });
    }
  }

  const order = new Map(executionOrder([...drawnTasks.values()], events, slots).map((task, index) => [taskKey(task.task_id), index + 1]));
  const items = new Map<string, Omit<FlowNode, "x" | "y">>();
  for (const [id, task] of drawnTasks) items.set(taskKey(id), { key: taskKey(id), kind: "task", task, order: order.get(taskKey(id)) ?? null } as Omit<FlowNode, "x" | "y">);
  for (const id of drawnEvents) items.set(eventKey(id), { key: eventKey(id), kind: "event", event: eventById.get(id)!, order: null } as Omit<FlowNode, "x" | "y">);
  /** Chronological: when something happens, closed tasks first. */
  const when = (key: string): string => {
    if (key.startsWith("event:")) return eventById.get(key.slice(6))!.start_at;
    const task = taskById.get(key.slice(5)) ?? drawnTasks.get(key.slice(5))!;
    return isOpen(task) ? slots.get(task.task_id)?.start ?? dueDate(task, events) ?? "9999" : task.completed_at ?? "0";
  };
  const chronological = (a: string, b: string) => (order.get(a) ?? 0) - (order.get(b) ?? 0) || byText(when(a), when(b)) || byText(a, b);

  // Groups of tasks linked together.
  const before = new Map<string, string[]>();
  const near = new Map<string, string[]>();
  for (const link of links) {
    before.set(link.to, [...before.get(link.to) ?? [], link.from]);
    near.set(link.to, [...near.get(link.to) ?? [], link.from]);
    near.set(link.from, [...near.get(link.from) ?? [], link.to]);
  }
  const groups: string[][] = [];
  const seen = new Set<string>();
  for (const key of items.keys()) {
    if (seen.has(key) || !near.has(key)) continue;
    const group = [key];
    seen.add(key);
    for (let index = 0; index < group.length; index += 1) for (const next of near.get(group[index]) ?? []) if (!seen.has(next)) { seen.add(next); group.push(next); }
    groups.push(group);
  }
  const first = (group: string[]) => Math.min(...group.map((key) => order.get(key) ?? Infinity));
  groups.sort((a, b) => { const [left, right] = [first(a), first(b)]; return left === right ? chronological(a[0], b[0]) : left - right; });

  // Column: the longest way there. An event may be both required and a deadline of the same task: that loop is cut.
  const levels = new Map<string, number>();
  const levelOf = (key: string, path: Set<string>): number => {
    const known = levels.get(key);
    if (known !== undefined) return known;
    path.add(key);
    const level = Math.max(-1, ...(before.get(key) ?? []).filter((previous) => !path.has(previous)).map((previous) => levelOf(previous, path))) + 1;
    path.delete(key);
    levels.set(key, level);
    return level;
  };

  const nodes: FlowNode[] = [];
  const lanes: Flow["lanes"] = [];
  let top = 0;
  const place = (key: string, column: number, y: number) => { nodes.push({ ...items.get(key)!, x: column * (NODE.width + NODE.gapX), y } as FlowNode); };
  for (const [index, group] of groups.entries()) {
    const columns: string[][] = [];
    for (const key of group) (columns[levelOf(key, new Set())] ??= []).push(key);
    const tallest = Math.max(...columns.map((column) => column?.length ?? 0));
    lanes.push({ title: `Sequence ${index + 1}`, y: top });
    top += LANE;
    const rows = new Map<string, number>();
    columns.forEach((column, level) => {
      const middle = (key: string) => {
        const placed = (before.get(key) ?? []).map((id) => rows.get(id)).filter((row) => row !== undefined);
        return placed.length ? placed.reduce((sum, row) => sum + row, 0) / placed.length : 0;
      };
      column.sort((a, b) => middle(a) - middle(b) || chronological(a, b));
      column.forEach((key, row) => {
        const position = row + (tallest - column.length) / 2;
        rows.set(key, position);
        place(key, level, top + position * (NODE.height + NODE.gapY));
      });
    });
    top += tallest * (NODE.height + NODE.gapY) + NODE.gapY;
  }
  const free = [...items.keys()].filter((key) => !near.has(key)).sort(chronological);
  if (free.length) {
    if (groups.length) { lanes.push({ title: "Not linked, in chronological order", y: top }); top += LANE; }
    free.forEach((key, index) => place(key, index % FREE_COLUMNS, top + Math.floor(index / FREE_COLUMNS) * (NODE.height + NODE.gapY)));
    top += Math.ceil(free.length / FREE_COLUMNS) * (NODE.height + NODE.gapY);
  }
  return { nodes, links, lanes, width: Math.max(0, ...nodes.map((node) => node.x + NODE.width)), height: Math.max(0, top - NODE.gapY) };
}
