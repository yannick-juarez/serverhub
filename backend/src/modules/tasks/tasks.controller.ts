import type { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import { computeGhostPlacements } from '../calendar/scheduler';
import { listMembers } from '../environments/environments.service';
import { newId } from '../storage/ids';
import type { TaskChecklist, TaskStatus } from '../storage/storage.service';
import * as boards from './boards.service';
import * as tasks from './tasks.service';

type Body = Record<string, unknown>;
const { httpError } = boards;

// ─── Input ────────────────────────────────────────────────────────────────────

const STATUSES: TaskStatus[] = ['todo', 'in_progress', 'done', 'failed'];
const isStatus = (value: unknown): value is TaskStatus => STATUSES.includes(value as TaskStatus);
const bad = (message: string) => httpError(message, 400);

function name(value: unknown, what: string, max = 120): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw bad(`${what} is required.`);
  if (text.length > max) throw bad(`${what} is limited to ${max} characters.`);
  return text;
}

function color(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw bad('Colors are six-digit hex values.');
  return value;
}

/** Undefined stays undefined, so an absent field is left unchanged. */
function optional<T>(value: unknown, read: (value: unknown) => T): T | undefined {
  return value === undefined ? undefined : read(value);
}
function nullable<T>(value: unknown, read: (value: unknown) => T): T | null | undefined {
  return value === undefined ? undefined : value === null ? null : read(value);
}
const text = (field: string, max = 500) => (value: unknown): string => {
  if (typeof value !== 'string' || value.length > max) throw bad(`${field} must be a text of at most ${max} characters.`);
  return value;
};
const number = (field: string, min = -Infinity, max = Infinity) => (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw bad(`${field} is not a valid number.`);
  return value;
};
const flag = (field: string) => (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw bad(`${field} must be true or false.`);
  return value;
};
const ids = (field: string) => (value: unknown): string[] => {
  if (!Array.isArray(value) || !value.every((id) => typeof id === 'string')) throw bad(`${field} must be a list of ids.`);
  return [...new Set(value as string[])];
};
const date = (field: string) => (value: unknown): string => {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw bad(`${field} must be a date.`);
  return value;
};

function checklists(value: unknown): TaskChecklist[] {
  if (!Array.isArray(value) || value.length > 30) throw bad('checklists must be a list of at most 30 checklists.');
  return (value as Body[]).map((checklist) => {
    const items = checklist?.items;
    if (!Array.isArray(items) || items.length > 200) throw bad('A checklist holds at most 200 items.');
    return {
      id: typeof checklist.id === 'string' && checklist.id ? checklist.id : newId(),
      name: name(checklist.name, 'The checklist name'),
      items: (items as Body[]).map((item) => ({
        id: typeof item?.id === 'string' && item.id ? item.id : newId(),
        text: name(item?.text, 'The item text', 500), done: item?.done === true,
      })),
    };
  });
}

function readTaskFields(body: Body): tasks.TaskPatch {
  if (body.status !== undefined && !isStatus(body.status)) throw bad('Unknown status.');
  const fields: tasks.TaskPatch = {
    title: optional(body.title, (value) => name(value, 'A title', 500)),
    notes: nullable(body.notes, text('notes', 20_000)),
    calendar_id: nullable(body.calendar_id, text('calendar_id')),
    color: nullable(body.color, color),
    location: nullable(body.location, text('location')),
    location_lat: nullable(body.location_lat, number('location_lat', -90, 90)),
    location_lon: nullable(body.location_lon, number('location_lon', -180, 180)),
    status: body.status as TaskStatus | undefined,
    start_at: nullable(body.start_at, date('start_at')),
    end_at: nullable(body.end_at, date('end_at')),
    all_day: optional(body.all_day, flag('all_day')),
    allows_overlap: optional(body.allows_overlap, flag('allows_overlap')),
    duration_minutes: nullable(body.duration_minutes, number('duration_minutes', 1)),
    deadline: nullable(body.deadline, date('deadline')),
    deadline_event_id: nullable(body.deadline_event_id, text('deadline_event_id')),
    mask_id: nullable(body.mask_id, text('mask_id')),
    dependencies: optional(body.dependencies, ids('dependencies')),
    dependency_event_ids: optional(body.dependency_event_ids, ids('dependency_event_ids')),
    priority: optional(body.priority, number('priority', 0, 10)),
    target_count: nullable(body.target_count, number('target_count', 0)),
    current_count: nullable(body.current_count, number('current_count', 0)),
    recurrence_days: optional(body.recurrence_days, (value) => {
      if (!Array.isArray(value)) throw bad('recurrence_days must be a list of days.');
      return (value as number[]).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
    }),
    recurrence_time: nullable(body.recurrence_time, text('recurrence_time', 5)),
    recurrence_start: nullable(body.recurrence_start, text('recurrence_start', 10)),
    recurrence_end: nullable(body.recurrence_end, text('recurrence_end', 10)),
    recurrence_timezone: nullable(body.recurrence_timezone, text('recurrence_timezone', 100)),
    list_id: optional(body.list_id, text('list_id')),
    label_ids: optional(body.label_ids, ids('label_ids')),
    assignee_ids: optional(body.assignee_ids, ids('assignee_ids')),
    checklists: optional(body.checklists, checklists),
    archived: optional(body.archived, flag('archived')),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as tasks.TaskPatch;
}

const actorOf = (req: Request): string => req.user?.username ?? 'system';

// ─── Tasks ────────────────────────────────────────────────────────────────────

export async function handleListTasks(req: Request, res: Response): Promise<void> {
  const counts = tasks.commentCounts();
  const data = (await tasks.listTasks(environmentIdOf(req), { archived: req.query.archived === '1' }))
    .map((task) => ({ ...task, comment_count: counts.get(task.task_id) ?? 0 }));
  res.json({ success: true, data });
}

export async function handleCreateTask(req: Request, res: Response): Promise<void> {
  const { archived: _archived, ...fields } = readTaskFields(req.body as Body);
  if (!fields.title) throw bad('A title is required.');
  const data = await tasks.createTask({
    calendar_id: null, color: null, notes: null, location: null, location_lat: null, location_lon: null, status: 'todo',
    started_at: null, completed_at: null, start_at: null, end_at: null, all_day: false, allows_overlap: false,
    duration_minutes: null, deadline: null, deadline_event_id: null, mask_id: null, dependencies: [], dependency_event_ids: [],
    priority: 0, target_count: null, current_count: null, recurrence_days: [], recurrence_time: null, recurrence_start: null,
    recurrence_end: null, recurrence_timezone: null, ...fields, type: 'dynamic', title: fields.title,
  }, environmentIdOf(req), actorOf(req));
  res.status(201).json({ success: true, data });
}

export async function handleUpdateTask(req: Request, res: Response): Promise<void> {
  const data = await tasks.updateTask(req.params.taskId, readTaskFields(req.body as Body), environmentIdOf(req), actorOf(req));
  res.json({ success: true, data });
}

export async function handleMoveTask(req: Request, res: Response): Promise<void> {
  const { list_id, before_task_id } = req.body as Body;
  const data = await tasks.moveTask(req.params.taskId, text('list_id')(list_id),
    typeof before_task_id === 'string' ? before_task_id : null, environmentIdOf(req), actorOf(req));
  res.json({ success: true, data });
}

export async function handleDuplicateTask(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: await tasks.duplicateTask(req.params.taskId, environmentIdOf(req), actorOf(req)) });
}

export async function handleStartTask(req: Request, res: Response): Promise<void> {
  const { replace_task_id: replace } = req.body as Body;
  if (replace !== undefined && (typeof replace !== 'string' || !replace)) throw bad('replace_task_id must be a task ID');
  res.json({ success: true, data: await tasks.startTask(req.params.taskId, replace as string | undefined, environmentIdOf(req), actorOf(req)) });
}

export async function handleDeleteTask(req: Request, res: Response): Promise<void> {
  await tasks.deleteTask(req.params.taskId, environmentIdOf(req));
  res.json({ success: true, message: 'Task deleted' });
}

export async function handleGetHistory(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: tasks.getHistory(req.params.taskId, environmentIdOf(req)) });
}

export async function handleAddComment(req: Request, res: Response): Promise<void> {
  const body = name((req.body as Body).body, 'A comment', 5000);
  res.status(201).json({ success: true, data: tasks.addComment(req.params.taskId, actorOf(req), body, environmentIdOf(req)) });
}

export async function handleDeleteComment(req: Request, res: Response): Promise<void> {
  tasks.deleteComment(req.params.commentId, req.user!, environmentIdOf(req));
  res.json({ success: true, message: 'Comment deleted' });
}

export async function handleGetSchedule(req: Request, res: Response): Promise<void> {
  const timezone = typeof req.query.timezone === 'string' ? req.query.timezone : 'UTC';
  res.json({ success: true, data: await computeGhostPlacements(timezone, environmentIdOf(req)) });
}

export async function handleListMembers(req: Request, res: Response): Promise<void> {
  const data = listMembers(req.user!, environmentIdOf(req)).map((member) => ({ user_id: member.userId, username: member.username }));
  res.json({ success: true, data });
}

// ─── Boards ───────────────────────────────────────────────────────────────────

function readList(body: Body): boards.ListInput {
  if (!isStatus(body?.status)) throw bad('Unknown status.');
  return { name: name(body.name, 'A list name'), status: body.status, wip_limit: nullable(body.wip_limit, number('wip_limit', 1, 999)) ?? null };
}

export async function handleListBoards(req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: boards.listBoards(environmentIdOf(req)) });
}

export async function handleCreateBoard(req: Request, res: Response): Promise<void> {
  const body = req.body as Body;
  const lists = Array.isArray(body.lists) && body.lists.length ? (body.lists as Body[]).slice(0, 20).map(readList) : undefined;
  const data = boards.createBoard(environmentIdOf(req), {
    name: name(body.name, 'A board name'), color: color(body.color), description: nullable(body.description, text('description', 2000)) ?? null,
  }, lists);
  res.status(201).json({ success: true, data });
}

export async function handleUpdateBoard(req: Request, res: Response): Promise<void> {
  const body = req.body as Body;
  const data = boards.updateBoard(req.params.boardId, environmentIdOf(req), {
    name: optional(body.name, (value) => name(value, 'A board name')), color: optional(body.color, color),
    description: nullable(body.description, text('description', 2000)), archived: optional(body.archived, flag('archived')),
  });
  res.json({ success: true, data });
}

export async function handleDeleteBoard(req: Request, res: Response): Promise<void> {
  boards.deleteBoard(req.params.boardId, environmentIdOf(req));
  res.json({ success: true, message: 'Board deleted' });
}

export async function handleCreateList(req: Request, res: Response): Promise<void> {
  res.status(201).json({ success: true, data: boards.createList(req.params.boardId, environmentIdOf(req), readList(req.body as Body)) });
}

export async function handleReorderLists(req: Request, res: Response): Promise<void> {
  const data = boards.reorderLists(req.params.boardId, environmentIdOf(req), ids('list_ids')((req.body as Body).list_ids));
  res.json({ success: true, data });
}

export async function handleUpdateList(req: Request, res: Response): Promise<void> {
  const body = req.body as Body;
  if (body.status !== undefined && !isStatus(body.status)) throw bad('Unknown status.');
  const data = tasks.updateList(req.params.listId, environmentIdOf(req), {
    name: optional(body.name, (value) => name(value, 'A list name')), status: body.status as TaskStatus | undefined,
    color: nullable(body.color, color), wip_limit: nullable(body.wip_limit, number('wip_limit', 1, 999)),
  });
  res.json({ success: true, data });
}

export async function handleDeleteList(req: Request, res: Response): Promise<void> {
  tasks.deleteList(req.params.listId, environmentIdOf(req), typeof req.query.move_to === 'string' ? req.query.move_to : null);
  res.json({ success: true, message: 'List deleted' });
}

export async function handleCreateLabel(req: Request, res: Response): Promise<void> {
  const body = req.body as Body;
  const data = boards.createLabel(req.params.boardId, environmentIdOf(req), { name: name(body.name, 'A label name', 60), color: color(body.color) });
  res.status(201).json({ success: true, data });
}

export async function handleUpdateLabel(req: Request, res: Response): Promise<void> {
  const body = req.body as Body;
  const data = boards.updateLabel(req.params.labelId, environmentIdOf(req), {
    name: optional(body.name, (value) => name(value, 'A label name', 60)), color: optional(body.color, color),
  });
  res.json({ success: true, data });
}

export async function handleDeleteLabel(req: Request, res: Response): Promise<void> {
  boards.deleteLabel(req.params.labelId, environmentIdOf(req));
  res.json({ success: true, message: 'Label deleted' });
}
