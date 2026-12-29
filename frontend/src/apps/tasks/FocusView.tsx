import { useRef, useState } from "react";
import type { CalendarEvent, GhostPlacement, Task, TaskBoard, TaskStatus } from "../../api/calendar";
import ConfirmDialog from "../../ui/ConfirmDialog";
import Button from "../../ui/Button";
import { LockClosedIcon } from "@heroicons/react/24/outline";
import Pill from "../../ui/Pill";
import ProgressBar from "../../ui/ProgressBar";
import { STATUS_DOTS } from "../../components/planning/constants";
import { DuePill } from "./CardTile";
import { buildTaskBoard } from "./focus";
import { cardClass, cardTone, formatDuration } from "./model";

type Props = {
  tasks: Task[];
  events: CalendarEvent[];
  ghosts: GhostPlacement[];
  boards: TaskBoard[];
  onEdit: (task: Task) => void;
  onStart: (task: Task, replaceTaskId?: string) => Promise<void>;
};

const SECTIONS: { status: TaskStatus; label: string }[] = [
  { status: "in_progress", label: "In progress" },
  { status: "todo", label: "To do" },
  { status: "done", label: "Completed" },
  { status: "failed", label: "Failed" },
];

function formatDate(value: string): string {
  return new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** What to do now, across every board: the tasks in progress, the next scheduled one, then all of them by status. */
export default function FocusView({ tasks, events, ghosts, boards, onEdit, onStart }: Props) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const [pendingTask, setPendingTask] = useState<Task | null>(null);
  const [choice, setChoice] = useState<"add" | "replace">("add");
  const [replaceTaskId, setReplaceTaskId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const now = Date.now();
  const board = buildTaskBoard(tasks, events, ghosts, now);
  const current = board.byStatus.in_progress;
  const next = board.byStatus.todo.find((task) => !board.blockedReason(task) && board.scheduledStart(task));

  async function start(task: Task, replaceId?: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await onStart(task, replaceId);
      setPendingTask(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to start task.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function requestStart(task: Task) {
    if (busyRef.current) return;
    setError(null);
    if (current.length === 0) {
      void start(task);
      return;
    }
    setChoice("add");
    setReplaceTaskId(current[0].task_id);
    setPendingTask(task);
  }

  function card(task: Task, prominent = false, draggable = false) {
    const parent = boards.find((item) => item.board_id === task.board_id);
    const blocked = task.status === "todo" ? board.blockedReason(task) : null;
    const start = board.scheduledStart(task);
    const deadline = board.deadline(task);
    const duration = task.duration_minutes;
    return (
      <div key={task.task_id} className={draggable ? `relative ${cardClass} ${cardTone(false)}` : undefined}>
      <button type="button" onClick={() => onEdit(task)} draggable={draggable && !busy}
        onDragStart={draggable ? (event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", task.task_id);
          setDraggingId(task.task_id);
        } : undefined}
        onDragEnd={draggable ? () => { setDraggingId(null); setDropActive(false); } : undefined}
        className={`flex w-full flex-col gap-2.5 ${prominent ? "p-4" : "p-3"} ${draggable ? "cursor-grab rounded-xl text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-white/30 active:cursor-grabbing" : `${cardClass} ${cardTone(false)}`}`}>
        <span className="flex w-full items-baseline justify-between gap-3">
          <h3 className={`min-w-0 break-words font-semibold text-gray-100 ${prominent ? "text-lg leading-snug" : "text-[13px]"}`}>{task.title}</h3>
          {duration != null && <span className="shrink-0 tabular-nums text-gray-400">{formatDuration(duration)}{task.target_count != null ? " / unit" : ""}</span>}
        </span>
        <span className="-mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-gray-500">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: task.color ?? parent?.color ?? "#6b7280" }} />
          {[parent?.name ?? "No board",
            task.status === "in_progress" && task.started_at && `since ${formatDate(task.started_at)}`,
            task.status === "todo" && (start ? `scheduled ${formatDate(start)}` : !blocked && "no scheduled time slot"),
            task.status === "done" && task.completed_at && `completed ${formatDate(task.completed_at)}`, task.location].filter(Boolean).join(" · ")}
        </span>
        {task.notes && <p className="line-clamp-2 whitespace-pre-wrap text-xs text-gray-400">{task.notes}</p>}
        {task.target_count != null && <ProgressBar className="w-full" size="sm" label="Units" value={task.current_count ?? 0} max={task.target_count} detail={`${task.current_count ?? 0} / ${task.target_count}`} />}
        <span className={`flex flex-wrap items-center gap-1 empty:hidden ${draggable ? "min-h-8 pr-28" : ""}`}>
          {deadline && <DuePill task={task} due={deadline} event={events.find((event) => event.event_id === task.deadline_event_id)?.title} now={now} />}
          {task.priority > 0 && <Pill>Priority {task.priority}/10</Pill>}
          {blocked && <Pill tone="amber" icon={<LockClosedIcon />}>{blocked}</Pill>}
        </span>
      </button>
      {draggable && <Button className="absolute bottom-4 right-4" disabled={busy} onClick={() => requestStart(task)}>Start task</Button>}
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-black p-4">
      <div className={`mb-5 grid gap-5 border-b border-white/10 pb-5 ${current.length ? "xl:grid-cols-2" : "xl:grid-cols-[1fr_3fr]"}`}>
        <section aria-label="Current focus"
          onDragOver={(event) => {
            if (draggingId && draggingId === next?.task_id && !busy) {
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropActive(true);
            }
          }}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropActive(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDropActive(false);
            if (next && draggingId === next.task_id && event.dataTransfer.getData("text/plain") === next.task_id) {
              requestStart(next);
            }
            setDraggingId(null);
          }}
          className={`min-w-0 rounded-xl transition-colors ${dropActive ? "ring-1 ring-inset ring-white/60 bg-white/10" : ""}`}>
          <h2 className="mb-3 text-sm font-medium text-gray-200">In progress now · {current.length}</h2>
          <div className="grid gap-3">
            {current.length ? current.map((task) => card(task, true))
              : <p className="py-3 text-sm text-white/40">No tasks in progress</p>}
          </div>
        </section>
        <section aria-label="Next task" className="min-w-0">
          <h2 className="mb-3 text-sm font-medium text-gray-200">Up next</h2>
          {next ? card(next, true, true) : <p className="py-6 text-white/40">No available scheduled task</p>}
        </section>
      </div>
      {error && !pendingTask && <p role="alert" className="mb-4 text-sm text-red-400">{error}</p>}
      <div className={`grid items-start gap-5 ${current.length || board.byStatus.failed.length > 0 ? "lg:grid-cols-3" : "lg:grid-cols-2"}`}>
        {SECTIONS.map(({ status, label }) => {
          const items = board.byStatus[status];
          if ((status === "failed" || status === "in_progress") && !items.length) return null;
          return (
            <section key={status} aria-label={label} className="min-w-0 rounded-xl border border-white/10 bg-white/[0.02]">
              <h2 className="flex items-center gap-2 border-b border-white/10 px-3 py-2 text-xs font-medium text-gray-200">
                <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: STATUS_DOTS[status] }} />{label}
                <span className="ml-auto text-[11px] tabular-nums text-gray-500">{items.length}</span>
              </h2>
              <div className="grid gap-2 p-2">
                {items.map((task) => card(task))}
                {!items.length && <p className="py-4 text-center text-[11px] text-gray-500">No tasks</p>}
              </div>
            </section>
          );
        })}
      </div>
      <ConfirmDialog
        open={pendingTask !== null}
        title="Start task"
        description={`There are already tasks in progress. Choose how to start ${pendingTask?.title ?? ""}.`}
        confirmLabel="Start task"
        loading={busy}
        onCancel={() => { setPendingTask(null); setError(null); }}
        onConfirm={() => {
          if (!pendingTask) return;
          if (choice === "replace" && !current.some((task) => task.task_id === replaceTaskId)) {
            setError("Choose a task that is still in progress.");
            return;
          }
          void start(pendingTask, choice === "replace" ? replaceTaskId : undefined);
        }}
      >
        <fieldset disabled={busy} className="space-y-3 text-sm text-white/80">
          <legend className="sr-only">How to start the task</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="start-task-choice" checked={choice === "add"} onChange={() => setChoice("add")} />
            <span>Add alongside the tasks already in progress</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="start-task-choice" checked={choice === "replace"} onChange={() => setChoice("replace")} />
            <span>Complete and replace a task in progress</span>
          </label>
          {choice === "replace" && (
            <label className="block text-xs text-white/60">
              Task to complete
              <select value={replaceTaskId} onChange={(event) => setReplaceTaskId(event.target.value)}
                className="mt-1 block w-full rounded-lg border border-white/10 bg-neutral-900 px-2 py-2 text-sm text-white">
                {current.map((task) => <option key={task.task_id} value={task.task_id}>{task.title}</option>)}
              </select>
            </label>
          )}
        </fieldset>
        {error && <p role="alert" className="mt-3 text-sm text-red-400">{error}</p>}
      </ConfirmDialog>
    </div>
  );
}
