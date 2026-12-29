import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { ArrowTopRightOnSquareIcon, PencilIcon, PlusIcon, TrashIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { fetchTaskAutomations, setTaskAutomation, type TaskAutomation } from "../../api/graphs";
import type { Task, TaskBoard, TaskLabel, TaskList } from "../../api/tasks";
import { PRESET_COLORS, STATUS_DOTS, STATUS_LABELS } from "../../components/planning/constants";
import Input from "../../components/Input";
import Button from "../../ui/Button";
import InlineConfirm from "../../ui/InlineConfirm";
import ScrollArea from "../../ui/ScrollArea";
import SegmentedControl from "../../ui/SegmentedControl";
import Toggle from "../../ui/Toggle";
import { Swatches } from "./dialogs";
import { formatDate } from "./model";

export type SettingsSection = "labels" | "board" | "automations" | "archive";

type Props = {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  board: TaskBoard;
  tasks: Task[];
  /** The Graph app is available in this environment. */
  graphEnabled: boolean;
  onCreateLabel: (fields: { name: string; color: string }) => Promise<void>;
  onUpdateLabel: (labelId: string, patch: { name?: string; color?: string }) => void;
  onDeleteLabel: (labelId: string) => void;
  onUpdateBoard: (patch: { name?: string; color?: string }) => void;
  onArchiveBoard: () => void;
  onDeleteBoard: () => Promise<void>;
  onEditList: (list: TaskList | null) => void;
  onOpenGraph: (graphId?: string) => void;
  onRestore: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
  onClose: () => void;
};

/** Settings of a board, beside it. Every change applies at once. */
export default function SettingsPanel(props: Props) {
  const { section, onSection, board, tasks, graphEnabled, onClose } = props;
  return <aside aria-label="Board settings" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}
    className="absolute inset-y-0 right-0 z-20 flex w-[90%] max-w-md flex-col border-l border-white/10 bg-black shadow-2xl lg:static lg:z-auto lg:w-[400px] lg:max-w-none lg:shrink-0 lg:shadow-none">
    <header className="flex items-center gap-2 px-5 pb-3 pt-5">
      <h2 className="min-w-0 flex-1 truncate text-lg font-semibold text-white">{board.name} settings</h2>
      <Button variant="secondary" onClick={onClose} aria-label="Close settings" title="Close — Escape"><XMarkIcon className="h-4 w-4" /></Button>
    </header>
    <div className="px-5 pb-3">
      <SegmentedControl<SettingsSection> label="Settings section" hideLabel value={section} onChange={onSection} options={[
        { value: "labels", label: "Labels" }, { value: "board", label: "Board" },
        ...(graphEnabled ? [{ value: "automations" as const, label: "Automations" }] : []), { value: "archive", label: "Archive" },
      ]} />
    </div>
    <ScrollArea key={section} label="Settings" className="min-h-0 flex-1" contentClassName="px-5 pb-5">
      {section === "labels" && <Labels {...props} />}
      {section === "board" && <BoardSettings key={board.board_id} {...props} />}
      {section === "automations" && graphEnabled && <Automations key={board.board_id} boardId={board.board_id} onOpenGraph={props.onOpenGraph} />}
      {section === "archive" && <Archive tasks={tasks.filter((task) => task.archived_at)} onRestore={props.onRestore} onDelete={props.onDeleteTask} />}
    </ScrollArea>
  </aside>;
}

const Empty = ({ children }: { children: ReactNode }) => <p className="py-4 text-xs text-gray-400">{children}</p>;

function Labels({ board, tasks, onCreateLabel, onUpdateLabel, onDeleteLabel }: Props) {
  const [name, setName] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    await onCreateLabel({ name: name.trim(), color: PRESET_COLORS[board.labels.length % PRESET_COLORS.length] });
    setName("");
  };
  return <div className="space-y-4">
    <form onSubmit={(event) => void add(event).catch(() => undefined)} className="flex gap-2">
      <Input aria-label="New label" placeholder="New label" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} />
      <Button type="submit" className="shrink-0" disabled={!name.trim()}>Add label</Button>
    </form>
    {!board.labels.length && <Empty>No labels yet.</Empty>}
    <ul className="divide-y divide-white/10">
      {board.labels.map((label) => <LabelRow key={label.label_id} label={label} open={open === label.label_id}
        count={tasks.filter((task) => !task.archived_at && task.label_ids.includes(label.label_id)).length}
        onToggle={() => setOpen(open === label.label_id ? null : label.label_id)}
        onSave={(patch) => onUpdateLabel(label.label_id, patch)} onDelete={() => onDeleteLabel(label.label_id)} />)}
    </ul>
  </div>;
}

function LabelRow({ label, open, count, onToggle, onSave, onDelete }: {
  label: TaskLabel; open: boolean; count: number; onToggle: () => void; onSave: (patch: { name?: string; color?: string }) => void; onDelete: () => void;
}) {
  const [name, setName] = useState(label.name);
  return <li className="space-y-3 py-2">
    <div className="flex items-center gap-2">
      <button type="button" aria-label={`Color of label ${label.name}`} aria-expanded={open} title="Change color" onClick={onToggle}
        className="h-6 w-6 shrink-0 rounded hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" style={{ backgroundColor: label.color }} />
      <Input aria-label={`Name of label ${label.name}`} maxLength={60} value={name} onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        onBlur={() => { if (!name.trim()) setName(label.name); else if (name.trim() !== label.name) onSave({ name: name.trim() }); }} />
      <span title="Tasks with this label" className="w-6 shrink-0 text-right text-xs tabular-nums text-gray-400">{count}</span>
      <InlineConfirm size="sm" label={<TrashIcon className="h-4 w-4" aria-label={`Delete label ${label.name}`} />} confirmLabel="Delete" onConfirm={onDelete} />
    </div>
    {open && <Swatches label={`Colors for ${label.name}`} value={label.color} onChange={(color) => { if (color) onSave({ color }); }} />}
  </li>;
}

function BoardSettings({ board, tasks, onUpdateBoard, onArchiveBoard, onDeleteBoard, onEditList }: Props) {
  const [name, setName] = useState(board.name);
  return <div className="space-y-6">
    <div className="space-y-3">
      <label className="block space-y-1.5"><span className="block text-xs font-medium text-gray-200">Name</span>
        <Input maxLength={120} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
          onBlur={() => { if (!name.trim()) setName(board.name); else if (name.trim() !== board.name) onUpdateBoard({ name: name.trim() }); }} /></label>
      <Swatches label="Board color" value={board.color} onChange={(color) => { if (color) onUpdateBoard({ color }); }} />
    </div>
    <section className="space-y-2">
      <h3 className="text-xs font-semibold text-gray-100">Columns</h3>
      <ul className="divide-y divide-white/10">
        {board.lists.map((list) => <li key={list.list_id} className="flex items-center gap-2 py-1.5 text-xs">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_DOTS[list.status] }} />
          <span className="min-w-0 flex-1 truncate text-gray-200">{list.name}</span>
          <span className="text-gray-400">{STATUS_LABELS[list.status]}{list.wip_limit ? `, max ${list.wip_limit}` : ""}</span>
          <button type="button" aria-label={`Edit column ${list.name}`} onClick={() => onEditList(list)} className="p-1 text-gray-400 hover:text-white"><PencilIcon className="h-4 w-4" /></button>
        </li>)}
      </ul>
      <Button size="sm" variant="secondary" onClick={() => onEditList(null)}><PlusIcon className="h-3.5 w-3.5" />Add column</Button>
    </section>
    <div className="flex flex-wrap gap-2 border-t border-white/10 pt-4">
      <Button size="sm" variant="secondary" onClick={onArchiveBoard}>{board.archived_at ? "Restore board" : "Archive board"}</Button>
      <InlineConfirm size="sm" label="Delete board" confirmLabel={tasks.length ? `Delete with its ${tasks.length} task${tasks.length === 1 ? "" : "s"}` : "Delete board"} onConfirm={onDeleteBoard} />
    </div>
  </div>;
}

function Automations({ boardId, onOpenGraph }: { boardId: string; onOpenGraph: (graphId?: string) => void }) {
  const [items, setItems] = useState<TaskAutomation[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => fetchTaskAutomations(boardId).then((result) => { setItems(result); setError(""); })
    .catch((reason: Error) => setError(reason.message)), [boardId]);
  useEffect(() => { void load(); }, [load]);
  async function toggle(item: TaskAutomation, active: boolean) {
    try { await setTaskAutomation(item.graphId, item.nodeId, active); } catch (reason) { setError((reason as Error).message); return; }
    await load();
  }
  return <div className="space-y-4">
    <p className="text-xs text-gray-400">Automations are graphs, edited in the Graph app: a trigger and what it does, or mail, tables and files turned into tasks.</p>
    <Button size="sm" variant="secondary" onClick={() => onOpenGraph()}><ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />Open this board in Graph</Button>
    {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
    {items && !items.length && <Empty>No automations on this board yet.</Empty>}
    <ul className="divide-y divide-white/10">
      {items?.map((item) => <li key={`${item.graphId}:${item.nodeId}`} className="space-y-1.5 py-3">
        <Toggle checked={item.active} onChange={(active) => void toggle(item, active)} label={item.label} />
        <p className="flex justify-between gap-3 text-xs text-gray-400">
          <button type="button" className="truncate underline hover:text-white" onClick={() => onOpenGraph(item.graphId)}>{item.graphName}</button>
          <span className="shrink-0">{item.lastRun ? `Last run ${formatDate(item.lastRun.at)}` : "Never ran"}</span>
        </p>
        {item.lastRun?.error && <p className="text-xs text-red-300">{item.lastRun.taskTitle ? `Failed on “${item.lastRun.taskTitle}”` : "Failed"}: {item.lastRun.error}</p>}
      </li>)}
    </ul>
  </div>;
}

function Archive({ tasks, onRestore, onDelete }: { tasks: Task[]; onRestore: (task: Task) => void; onDelete: (task: Task) => void }) {
  if (!tasks.length) return <Empty>No archived tasks. Archive a task from its menu to take it off the board without deleting it.</Empty>;
  return <ul className="divide-y divide-white/10">
    {tasks.map((task) => <li key={task.task_id} className="flex items-center gap-2 py-2">
      <span className="min-w-0 flex-1 truncate text-xs text-gray-200">{task.title}</span>
      <Button size="sm" variant="secondary" onClick={() => onRestore(task)}>Restore</Button>
      <InlineConfirm size="sm" label="Delete" onConfirm={() => onDelete(task)} />
    </li>)}
  </ul>;
}
