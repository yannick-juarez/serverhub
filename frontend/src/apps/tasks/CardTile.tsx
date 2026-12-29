import { Bars3BottomLeftIcon, CalendarDaysIcon, ChatBubbleLeftIcon, ClockIcon, LinkIcon, LockClosedIcon, MapPinIcon } from "@heroicons/react/24/outline";
import type { ReactNode } from "react";
import type { Task, TaskLabel, TaskMember, TaskStatus } from "../../api/tasks";
import { initialsOf } from "../../ui/initials";
import Pill, { type PillTone } from "../../ui/Pill";
import { checklistProgress, dueTone, formatDate, formatDuration, type DueTone, type Slot } from "./model";

const DUE_TONES: Record<DueTone, PillTone> = { overdue: "rose", soon: "amber", done: "gray", later: "gray" };
const STATUS_PILLS: Record<TaskStatus, { tone: PillTone; progress: number | null }> = {
  todo: { tone: "gray", progress: 0 }, in_progress: { tone: "sky", progress: 0.5 }, done: { tone: "emerald", progress: 1 }, failed: { tone: "rose", progress: null },
};

export function StatusPill({ status, children }: { status: TaskStatus; children: ReactNode }) {
  return <Pill {...STATUS_PILLS[status]}>{children}</Pill>;
}

export function DuePill({ task, due, event, now }: { task: Task; due: string; event?: string; now: number }) {
  const tone = dueTone(task, due, now);
  return <Pill tone={DUE_TONES[tone]} icon={<ClockIcon />} title={`${tone === "overdue" ? "Overdue" : "Deadline"}: ${formatDate(due)}${event ? `, when “${event}” starts` : ""}`}>
    {formatDate(due)}{event ? ` · ${event}` : ""}
  </Pill>;
}

export function MemberBadge({ name }: { name: string }) {
  return <span title={name} aria-label={name} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/10 bg-zinc-800 text-[10px] font-medium text-gray-200">
    {initialsOf(name)}
  </span>;
}

function Progress({ value, max, label }: { value: number; max: number; label: string }) {
  return <span title={label} className="flex items-center gap-2 text-[11px] tabular-nums text-gray-500">
    <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/10">
      <span className={`block h-full rounded-full ${value >= max ? "bg-emerald-500" : "bg-gray-300"}`} style={{ width: `${Math.min(100, value / max * 100)}%` }} />
    </span>{value}/{max}
  </span>;
}

/** The face of a card on the board: title and duration, when, progress, then pills and members. */
export default function CardTile({ task, labels, members, due, dueEvent, requirements, slot, blocked, now }: {
  task: Task; labels: TaskLabel[]; members: TaskMember[]; due: string | null;
  /** The event of Planning giving the deadline. */
  dueEvent?: string;
  requirements: { met: number; total: number } | null; slot?: Slot; blocked: string | null; now: number;
}) {
  const checklist = checklistProgress(task);
  const shownLabels = labels.filter((label) => task.label_ids.includes(label.label_id));
  const shownMembers = members.filter((member) => task.assignee_ids.includes(member.user_id));
  const closed = task.status === "done" || task.status === "failed";
  const planned = !closed && slot && task.status === "todo";
  return <span className="flex flex-col gap-2.5 p-3">
    <span className="flex items-baseline justify-between gap-3">
      <span className={`min-w-0 break-words text-[13px] font-semibold leading-snug ${closed ? "text-gray-400" : "text-gray-100"}`}>
        {task.color && <span aria-hidden="true" className="mr-2 inline-block h-2 w-2 rounded-full align-middle" style={{ backgroundColor: task.color }} />}{task.title}
      </span>
      {task.duration_minutes != null && <span title={task.target_count != null ? "Estimated duration per unit" : "Estimated duration"} className="shrink-0 tabular-nums text-gray-400">{formatDuration(task.duration_minutes)}</span>}
    </span>
    <span className="-mt-1.5 flex min-w-0 items-center gap-2.5 text-[11px] text-gray-500 empty:hidden [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0">
      {planned && <span title={slot.planned ? "Planned in Planning" : "Slot suggested by Planning"} className={`flex shrink-0 items-center gap-1 tabular-nums ${slot.planned ? "text-sky-300" : ""}`}>
        <CalendarDaysIcon />{slot.planned ? "" : "~"}{formatDate(slot.start)}</span>}
      {task.location && <span title={task.location} className="flex min-w-0 items-center gap-1"><MapPinIcon /><span className="truncate">{task.location}</span></span>}
      {task.notes && <span title="Has notes"><Bars3BottomLeftIcon /></span>}
      {!!task.comment_count && <span title="Comments" className="flex items-center gap-1 tabular-nums"><ChatBubbleLeftIcon />{task.comment_count}</span>}
    </span>
    {task.target_count != null && <Progress label="Numeric goal" value={task.current_count ?? 0} max={task.target_count} />}
    {checklist && <Progress label="Checklist" value={checklist.done} max={checklist.total} />}
    {(task.status === "failed" || due || (requirements && !closed) || shownLabels.length > 0 || shownMembers.length > 0) && <span className="flex items-end gap-2">
      <span className="flex min-w-0 flex-1 flex-wrap gap-1 empty:hidden">
        {task.status === "failed" && <Pill tone="rose">Failed</Pill>}
        {due && <DuePill task={task} due={due} event={dueEvent} now={now} />}
        {requirements && !closed && <Pill tone={blocked ? "amber" : "gray"} icon={blocked ? <LockClosedIcon /> : <LinkIcon />} title={blocked ?? "Requirements met"}>{requirements.met}/{requirements.total}</Pill>}
        {shownLabels.map((label) => <Pill key={label.label_id} color={label.color}>{label.name}</Pill>)}
      </span>
      {shownMembers.length > 0 && <span className="ml-auto flex shrink-0 -space-x-1.5">{shownMembers.map((member) => <MemberBadge key={member.user_id} name={member.username} />)}</span>}
    </span>}
  </span>;
}
