import { useState, type FormEvent, type ReactNode } from "react";
import type { ListFields, TaskBoard, TaskList, TaskStatus } from "../../api/tasks";
import { PRESET_COLORS } from "../../components/planning/constants";
import Input from "../../components/Input";
import Button from "../../ui/Button";
import Modal from "../../ui/Modal";
import Select from "../../ui/Select";

const MEANINGS: { value: TaskStatus; label: string; description: string }[] = [
  { value: "todo", label: "To do", description: "Planning looks for a slot for these tasks" },
  { value: "in_progress", label: "In progress", description: "Started: they occupy the calendar now" },
  { value: "done", label: "Done", description: "Completed: they unlock the tasks that wait for them" },
  { value: "failed", label: "Failed", description: "Given up: no longer planned" },
];
const TEMPLATES: { value: string; label: string; description: string; lists: ListFields[] }[] = [
  { value: "simple", label: "Simple", description: "To do, In progress, Done", lists: [
    { name: "To do", status: "todo" }, { name: "In progress", status: "in_progress" }, { name: "Done", status: "done" }] },
  { value: "project", label: "Project", description: "Backlog, To do, In progress, Review, Done", lists: [
    { name: "Backlog", status: "todo" }, { name: "To do", status: "todo" }, { name: "In progress", status: "in_progress" },
    { name: "Review", status: "in_progress" }, { name: "Done", status: "done" }] },
  { value: "week", label: "Weekly", description: "Later, This week, Today, Done", lists: [
    { name: "Later", status: "todo" }, { name: "This week", status: "todo" }, { name: "Today", status: "in_progress" }, { name: "Done", status: "done" }] },
];

export function Swatches({ label, value, onChange, allowNone = false }: {
  label: string; value: string | null; onChange: (color: string | null) => void; allowNone?: boolean;
}) {
  const ring = (active: boolean) => active ? "ring-2 ring-white ring-offset-2 ring-offset-black" : "hover:brightness-125";
  return <div role="group" aria-label={label} className="flex flex-wrap gap-2">
    {allowNone && <button type="button" aria-label="No color" title="No color" aria-pressed={value === null} onClick={() => onChange(null)}
      className={`h-6 w-6 rounded border border-white/25 bg-[linear-gradient(135deg,transparent_46%,#ef4444_46%,#ef4444_54%,transparent_54%)] ${ring(value === null)}`} />}
    {PRESET_COLORS.map((color) => <button key={color} type="button" aria-label={`Color ${color}`} aria-pressed={value === color} onClick={() => onChange(color)}
      className={`h-6 w-6 rounded ${ring(value === color)}`} style={{ backgroundColor: color }} />)}
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1.5"><span className="block text-xs font-medium text-gray-200">{label}</span>{children}</label>;
}

/** Runs a form's save, keeping the dialog open with the reason when it fails. */
function useSave(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try { await action(); onClose(); } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The change could not be saved.");
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function BoardDialog({ onSave, onClose }: {
  onSave: (fields: { name: string; color: string; lists?: ListFields[] }) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(PRESET_COLORS[0]);
  const [template, setTemplate] = useState("simple");
  const { busy, error, run } = useSave(onClose);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) void run(() => onSave({ name: name.trim(), color, lists: TEMPLATES.find((item) => item.value === template)?.lists }));
  };
  return <Modal open size="sm" title="New board" busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="space-y-4">
      <Field label="Name"><Input autoFocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Swatches label="Board color" value={color} onChange={(value) => { if (value) setColor(value); }} />
      <Select className="w-full" showLabel label="Columns to start with" value={template} onChange={setTemplate} options={TEMPLATES} />
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!name.trim()}>Create board</Button>
      </div>
    </form>
  </Modal>;
}

export function ListDialog({ list, onSave, onClose }: { list: TaskList | null; onSave: (fields: ListFields) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(list?.name ?? "");
  const [status, setStatus] = useState<TaskStatus>(list?.status ?? "todo");
  const [limit, setLimit] = useState(list?.wip_limit ? String(list.wip_limit) : "");
  const { busy, error, run } = useSave(onClose);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) void run(() => onSave({ name: name.trim(), status, wip_limit: limit ? Number(limit) : null }));
  };
  return <Modal open size="sm" title={list ? "Edit column" : "New column"} busy={busy} onClose={onClose}>
    <form onSubmit={submit} className="space-y-4">
      <Field label="Name"><Input autoFocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Select className="w-full" showLabel label="Tasks in this column are" value={status} onChange={setStatus} options={MEANINGS} />
      <Field label="Task limit (optional)">
        <Input type="number" min={1} max={999} placeholder="No limit" value={limit} onChange={(event) => setLimit(event.target.value)} />
      </Field>
      {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" loading={busy} disabled={!name.trim()}>{list ? "Save" : "Add column"}</Button>
      </div>
    </form>
  </Modal>;
}

export function DeleteListDialog({ list, board, cardCount, onDelete, onClose }: {
  list: TaskList; board: TaskBoard; cardCount: number; onDelete: (moveTo: string | null) => Promise<void>; onClose: () => void;
}) {
  const others = board.lists.filter((item) => item.list_id !== list.list_id);
  const [target, setTarget] = useState(others.find((item) => item.status === list.status)?.list_id ?? others[0]?.list_id ?? "");
  const { busy, error, run } = useSave(onClose);
  return <Modal open size="sm" title={`Delete “${list.name}”`} busy={busy} onClose={onClose}>
    {cardCount > 0
      ? <Select className="w-full" showLabel label={`Move its ${cardCount} task${cardCount === 1 ? "" : "s"} to`} value={target} onChange={setTarget}
        options={others.map((item) => ({ value: item.list_id, label: item.name }))} />
      : <p className="text-xs text-gray-400">This column is empty.</p>}
    {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button variant="destructive" loading={busy} onClick={() => void run(() => onDelete(cardCount ? target : null))}>Delete column</Button>
    </div>
  </Modal>;
}
