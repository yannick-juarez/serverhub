import { apiRequest } from "./http";

export type TaskStatus = "todo" | "in_progress" | "done" | "failed";
export type TaskType = "fixed" | "dynamic";
export type ChecklistItem = { id: string; text: string; done: boolean };
export type Checklist = { id: string; name: string; items: ChecklistItem[] };

export type Task = {
  task_id: string;
  calendar_id: string | null;
  color: string | null;
  title: string;
  notes: string | null;
  location: string | null;
  location_lat: number | null;
  location_lon: number | null;
  type: TaskType;
  status: TaskStatus;
  started_at: string | null;
  completed_at: string | null;
  // Fixed
  start_at: string | null;
  end_at: string | null;
  all_day: boolean;
  allows_overlap: boolean;
  // Dynamic
  /** Estimate; without one, the task is not scheduled. */
  duration_minutes: number | null;
  deadline: string | null;
  deadline_event_id: string | null;
  mask_id: string | null;
  dependencies: string[];
  dependency_event_ids: string[];
  priority: number;
  target_count: number | null;
  current_count: number | null;
  recurrence_days: number[];
  recurrence_time: string | null;
  recurrence_start: string | null;
  recurrence_end: string | null;
  recurrence_timezone: string | null;
  // Card
  board_id: string | null;
  list_id: string | null;
  position: number;
  label_ids: string[];
  assignee_ids: string[];
  checklists: Checklist[];
  archived_at: string | null;
  comment_count?: number;
  created_at: string;
  updated_at: string;
};

export type GhostPlacement = { task_id: string; suggested_start: string; suggested_end: string };

export type TaskList = {
  list_id: string;
  board_id: string;
  name: string;
  /** What being in this list means for a card. */
  status: TaskStatus;
  color: string | null;
  wip_limit: number | null;
  position: number;
};
export type TaskLabel = { label_id: string; board_id: string; name: string; color: string };
export type TaskBoard = {
  board_id: string;
  name: string;
  description: string | null;
  color: string;
  archived_at: string | null;
  updated_at: string;
  lists: TaskList[];
  labels: TaskLabel[];
};
export type TaskMember = { user_id: string; username: string };
export type TaskComment = { comment_id: string; task_id: string; author: string; body: string; created_at: string };
export type TaskActivity = { activity_id: number; actor: string; action: string; detail: string | null; created_at: string };

export type TaskChanges = Partial<Omit<Task, "task_id" | "created_at" | "updated_at" | "archived_at" | "comment_count">> & { archived?: boolean };

const call = <T>(path: string, method?: "POST" | "PATCH" | "PUT" | "DELETE", body?: Record<string, unknown>): Promise<T> =>
  apiRequest<T>(path, method ? { method, body } : {});

/** Tasks alone, without their boards: the same calls under the routes of Tasks and of Planning. */
export function taskRecords(base: string) {
  return {
    fetchTasks: (archived = false) => call<Task[]>(`${base}${archived ? "?archived=1" : ""}`),
    createTask: (payload: TaskChanges & { title: string }) => call<Task>(base, "POST", payload),
    updateTask: (taskId: string, patch: TaskChanges) => call<Task>(`${base}/${taskId}`, "PATCH", patch),
    startTask: (taskId: string, replaceTaskId?: string) => call<{ started: Task; completed: Task | null }>(
      `${base}/${taskId}/start`, "POST", replaceTaskId === undefined ? {} : { replace_task_id: replaceTaskId }),
    duplicateTask: (taskId: string) => call<Task>(`${base}/${taskId}/duplicate`, "POST", {}),
    deleteTask: (taskId: string) => apiRequest<unknown>(`${base}/${taskId}`, { method: "DELETE" }).then(() => undefined),
    fetchBoards: () => call<TaskBoard[]>(`${base}/boards`),
  };
}

export type ListFields = { name: string; status: TaskStatus; wip_limit?: number | null };

export const tasksApi = {
  ...taskRecords("/tasks"),
  /** Returns the whole destination list, in order. */
  moveTask: (taskId: string, listId: string, beforeTaskId: string | null) =>
    call<Task[]>(`/tasks/${taskId}/move`, "POST", { list_id: listId, before_task_id: beforeTaskId }),
  fetchSchedule: () => call<GhostPlacement[]>(
    `/tasks/schedule?timezone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC")}`),
  /** Changes whenever a task or board of the environment does. */
  fetchRevision: () => call<string>("/tasks/revision"),
  fetchMembers: () => call<TaskMember[]>("/tasks/members"),
  fetchHistory: (taskId: string) => call<{ comments: TaskComment[]; activity: TaskActivity[] }>(`/tasks/${taskId}/history`),
  addComment: (taskId: string, body: string) => call<TaskComment>(`/tasks/${taskId}/comments`, "POST", { body }),
  deleteComment: (commentId: string) => call<void>(`/tasks/comments/${commentId}`, "DELETE"),

  createBoard: (fields: { name: string; color: string; description?: string | null; lists?: ListFields[] }) => call<TaskBoard>("/tasks/boards", "POST", fields),
  updateBoard: (boardId: string, patch: { name?: string; color?: string; description?: string | null; archived?: boolean }) =>
    call<TaskBoard>(`/tasks/boards/${boardId}`, "PATCH", patch),
  deleteBoard: (boardId: string) => call<void>(`/tasks/boards/${boardId}`, "DELETE"),
  createList: (boardId: string, fields: ListFields) => call<TaskList>(`/tasks/boards/${boardId}/lists`, "POST", fields),
  updateList: (listId: string, patch: Partial<ListFields>) => call<TaskList>(`/tasks/lists/${listId}`, "PATCH", patch),
  reorderLists: (boardId: string, listIds: string[]) => call<TaskList[]>(`/tasks/boards/${boardId}/lists/order`, "PUT", { list_ids: listIds }),
  deleteList: (listId: string, moveTo: string | null) =>
    call<void>(`/tasks/lists/${listId}${moveTo ? `?move_to=${encodeURIComponent(moveTo)}` : ""}`, "DELETE"),
  createLabel: (boardId: string, fields: { name: string; color: string }) => call<TaskLabel>(`/tasks/boards/${boardId}/labels`, "POST", fields),
  updateLabel: (labelId: string, patch: { name?: string; color?: string }) => call<TaskLabel>(`/tasks/labels/${labelId}`, "PATCH", patch),
  deleteLabel: (labelId: string) => call<void>(`/tasks/labels/${labelId}`, "DELETE"),
};
