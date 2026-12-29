import { useCallback, useEffect, useRef, useState } from "react";
import { PlusIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import type { Calendar, CalendarEvent, Mask } from "../../api/calendar";
import { tasksApi, type Checklist, type Task, type TaskActivity, type TaskBoard, type TaskChanges, type TaskComment, type TaskMember } from "../../api/tasks";
import { STATUS_LABELS } from "../../components/planning/constants";
import TaskForm, { type TaskFields } from "../../components/planning/TaskForm";
import Button from "../../ui/Button";
import MultiSelect from "../../ui/MultiSelect";
import Select from "../../ui/Select";
import { MemberBadge } from "./CardTile";
import { formatDate, type Slot } from "./model";

const areaClass = "w-full resize-y rounded-md border border-white/10 bg-white/5 px-3 py-2 text-[13px] text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-white/30";
const ACTIVITY: Record<string, string> = {
  created: "created the task", moved: "moved the task", status: "changed the status", renamed: "renamed the task", archived: "archived the task", restored: "restored the task",
};

function ChecklistEditor({ checklist, onChange, onDelete }: { checklist: Checklist; onChange: (next: Checklist) => void; onDelete: () => void }) {
  const [text, setText] = useState("");
  const done = checklist.items.filter((item) => item.done).length;
  const add = () => {
    if (!text.trim()) return;
    onChange({ ...checklist, items: [...checklist.items, { id: crypto.randomUUID?.() ?? `${Date.now()}`, text: text.trim(), done: false }] });
    setText("");
  };
  return <section aria-label={checklist.name} className="space-y-2">
    <div className="flex items-center gap-2">
      <h3 className="min-w-0 flex-1 truncate text-xs font-semibold text-gray-100">{checklist.name}</h3>
      <span className="text-xs tabular-nums text-gray-500">{done}/{checklist.items.length}</span>
      <button type="button" aria-label={`Delete checklist ${checklist.name}`} title="Delete checklist" onClick={onDelete} className="p-1 text-gray-500 hover:text-red-300">
        <TrashIcon className="h-4 w-4" />
      </button>
    </div>
    <div className="h-1 overflow-hidden rounded-full bg-white/10">
      <div className="h-full bg-emerald-500 transition-[width]" style={{ width: `${checklist.items.length ? done / checklist.items.length * 100 : 0}%` }} />
    </div>
    <ul>
      {checklist.items.map((item) => <li key={item.id} className="group flex items-start gap-2 rounded px-1 py-1 hover:bg-white/5">
        <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2">
          <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-white" checked={item.done}
            onChange={() => onChange({ ...checklist, items: checklist.items.map((other) => other.id === item.id ? { ...other, done: !other.done } : other) })} />
          <span className={`min-w-0 break-words text-[13px] ${item.done ? "text-gray-500 line-through" : "text-gray-200"}`}>{item.text}</span>
        </label>
        <button type="button" aria-label={`Remove ${item.text}`} onClick={() => onChange({ ...checklist, items: checklist.items.filter((other) => other.id !== item.id) })}
          className="p-0.5 text-gray-500 opacity-0 hover:text-white focus-visible:opacity-100 group-hover:opacity-100">
          <XMarkIcon className="h-3.5 w-3.5" />
        </button>
      </li>)}
    </ul>
    <input aria-label={`Add an item to ${checklist.name}`} placeholder="Add an item, then Enter" value={text} maxLength={500}
      onChange={(event) => setText(event.target.value)} onBlur={add}
      onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }}
      className="w-full rounded-md border border-white/10 bg-transparent px-2.5 py-1.5 text-[13px] text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-white/30" />
  </section>;
}

/** What a card adds to a task. */
type CardFields = Pick<Task, "list_id" | "label_ids" | "assignee_ids">;
type Props = {
  /** Without a task, the form creates one in this column. */
  task?: Task;
  listId?: string;
  tasks: Task[];
  boards: TaskBoard[];
  members: TaskMember[];
  calendars: Calendar[];
  events: CalendarEvent[];
  masks: Mask[];
  username: string;
  slot?: Slot;
  blocked: string | null;
  onCreate: (fields: TaskFields) => Promise<unknown>;
  /** Rejects when the change is not saved; the page has reported it. */
  onChange: (patch: TaskChanges) => Promise<unknown>;
  onMove: (listId: string) => void;
  onEditLabels: () => void;
  onDuplicate: () => void;
  onDelete: () => Promise<void>;
  onCommentCount: (count: number) => void;
  onOpenPlanning?: () => void;
  onClose: () => void;
};

/**
 * A task beside its board: the task form, plus what the board adds. The form has a Save button; column, labels, members,
 * checklists and comments of an existing task save themselves.
 */
export default function TaskPanel({ task, listId, tasks, boards, members, calendars, events, masks, username, slot, blocked, onCreate, onChange, onMove, onEditLabels, onDuplicate, onDelete, onCommentCount, onOpenPlanning, onClose }: Props) {
  const [draft, setDraft] = useState<CardFields>({ list_id: listId ?? null, label_ids: [], assignee_ids: [] });
  /** The task as the form opened with it: only what was changed there is saved. */
  const opened = useRef(task);
  const card: CardFields = task ?? draft;
  const board = boards.find((item) => item.lists.some((list) => list.list_id === card.list_id));
  const save = (patch: TaskChanges) => { void onChange(patch).catch(() => undefined); };
  const setCard = (patch: Partial<CardFields>) => { if (task) save(patch); else setDraft((previous) => ({ ...previous, ...patch })); };

  async function submit(fields: TaskFields) {
    if (!task || !opened.current) { await onCreate({ ...fields, ...draft, status: undefined }); return; }
    const before = opened.current as unknown as Record<string, unknown>;
    const changed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]))) as TaskChanges;
    if (Object.keys(changed).length) await onChange(changed);
  }

  return <TaskForm initial={task} tasks={tasks} masks={masks} calendars={calendars} events={events} onSave={submit} onClose={onClose}
    onDelete={task ? onDelete : undefined}
    cardFields={<div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Select className="w-full" showLabel label="Column" value={card.list_id} onChange={(id) => {
          if (id === card.list_id) return;
          if (task) { onMove(id); return; }
          const same = board?.lists.some((list) => list.list_id === id);
          setDraft({ ...draft, list_id: id, label_ids: same ? draft.label_ids : [] });
        }} options={boards.filter((item) => !item.archived_at || item === board)
          .flatMap((item) => item.lists.map((list) => ({ value: list.list_id, label: list.name, group: item.name })))} />
        <MultiSelect className="w-full" showLabel label="Members" placeholder="Nobody" value={card.assignee_ids} onChange={(assignee_ids) => setCard({ assignee_ids })}
          options={members.map((member) => ({ value: member.user_id, label: member.username }))} bulkActions={false} />
      </div>
      <div className="flex items-end gap-2">
        <MultiSelect className="w-full min-w-0 flex-1" showLabel label="Labels" placeholder="None" value={card.label_ids} onChange={(label_ids) => setCard({ label_ids })}
          options={(board?.labels ?? []).map((label) => ({ value: label.label_id, label: label.name, color: label.color }))} bulkActions={false} />
        <Button variant="secondary" className="shrink-0" onClick={onEditLabels}>Edit labels</Button>
      </div>
      {task && (blocked || task.status === "todo") && <p className="flex justify-between gap-3 text-xs text-gray-400">
        {blocked ? <span className="text-amber-200">{blocked}</span>
          : slot ? <span>{slot.planned ? "Planned" : "Suggested slot"}: <span className="text-gray-200">{formatDate(slot.start)}</span></span>
            : <span>{task.duration_minutes == null ? "Without a duration, it is not planned." : "No free slot found."}</span>}
        {onOpenPlanning && <button type="button" className="shrink-0 underline hover:text-white" onClick={onOpenPlanning}>Open Planning</button>}
      </p>}
    </div>}>
    {task && <TaskCard task={task} username={username} save={save} onCommentCount={onCommentCount} onDuplicate={onDuplicate} />}
  </TaskForm>;
}

/** Checklists, comments and activity of a task. */
function TaskCard({ task, username, save, onCommentCount, onDuplicate }: {
  task: Task; username: string; save: (patch: TaskChanges) => void; onCommentCount: (count: number) => void; onDuplicate: () => void;
}) {
  const [comment, setComment] = useState("");
  const [posting, setPosting] = useState(false);
  const [history, setHistory] = useState<{ comments: TaskComment[]; activity: TaskActivity[] } | null>(null);
  const [historyError, setHistoryError] = useState(false);

  const loadHistory = useCallback(() => tasksApi.fetchHistory(task.task_id)
    .then((result) => { setHistory(result); setHistoryError(false); }).catch(() => setHistoryError(true)), [task.task_id]);
  // Moves and renames add to the activity.
  useEffect(() => { void loadHistory(); }, [loadHistory, task.updated_at, task.comment_count]);

  async function postComment() {
    if (!comment.trim() || posting) return;
    setPosting(true);
    try {
      await tasksApi.addComment(task.task_id, comment.trim());
      setComment("");
      onCommentCount((history?.comments.length ?? 0) + 1);
      await loadHistory();
    } catch { setHistoryError(true); } finally { setPosting(false); }
  }
  async function removeComment(commentId: string) {
    try {
      await tasksApi.deleteComment(commentId);
      onCommentCount(Math.max(0, (history?.comments.length ?? 1) - 1));
      await loadHistory();
    } catch { setHistoryError(true); }
  }

  const setChecklist = (id: string, next: Checklist | null) =>
    save({ checklists: next ? task.checklists.map((item) => item.id === id ? next : item) : task.checklists.filter((item) => item.id !== id) });

  return <div className="mt-5 space-y-5 border-t border-white/10 pt-5">
    {task.checklists.map((checklist) => <ChecklistEditor key={checklist.id} checklist={checklist}
      onChange={(next) => setChecklist(checklist.id, next)} onDelete={() => setChecklist(checklist.id, null)} />)}
    <Button size="sm" variant="secondary" onClick={() => save({ checklists: [...task.checklists, {
      id: crypto.randomUUID?.() ?? `${Date.now()}`, name: task.checklists.length ? `Checklist ${task.checklists.length + 1}` : "Checklist", items: [],
    }] })}><PlusIcon className="h-3.5 w-3.5" />Add checklist</Button>
    <section aria-label="Comments and activity" className="space-y-3">
      <h3 className="text-xs font-semibold text-gray-100">Comments and activity</h3>
      <textarea aria-label="Write a comment" rows={2} maxLength={5000} value={comment} placeholder="Write a comment" onChange={(event) => setComment(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void postComment(); } }} className={areaClass} />
      {comment.trim() && <Button size="sm" loading={posting} onClick={() => void postComment()}>Add comment</Button>}
      {historyError && <p role="alert" className="text-xs text-red-300">The comments could not be updated. <button type="button" className="underline" onClick={() => void loadHistory()}>Retry</button></p>}
      <ul className="space-y-3">
        {history?.comments.map((item) => <li key={item.comment_id} className="flex gap-2.5">
          <MemberBadge name={item.author} />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-gray-500"><span className="font-semibold text-gray-200">{item.author}</span> {formatDate(item.created_at)}
              {item.author.toLowerCase() === username && <button type="button" onClick={() => void removeComment(item.comment_id)} className="ml-2 underline hover:text-white">Delete</button>}
            </p>
            <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] text-gray-200">{item.body}</p>
          </div>
        </li>)}
        {history?.activity.map((item) => <li key={item.activity_id} className="text-xs text-gray-500">
          <span className="text-gray-300">{item.actor}</span> {ACTIVITY[item.action] ?? item.action}
          {item.detail && item.action !== "created" ? `: ${STATUS_LABELS[item.detail as Task["status"]] ?? item.detail}` : ""} · {formatDate(item.created_at)}
        </li>)}
      </ul>
    </section>
    <div className="flex flex-wrap gap-2 border-t border-white/10 pt-4">
      <Button size="sm" variant="secondary" onClick={onDuplicate}>Duplicate</Button>
      <Button size="sm" variant="secondary" onClick={() => save({ archived: !task.archived_at })}>{task.archived_at ? "Restore" : "Archive"}</Button>
    </div>
  </div>;
}
