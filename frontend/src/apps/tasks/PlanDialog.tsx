import { useEffect, useMemo, useState } from "react";
import {
  applyPlan, fetchBoards, fetchCalendars, fetchTasks, previewPlan,
  type Calendar, type PlanOptions, type PlanPreview, type Task, type TaskBoard, type UnplacedReason,
} from "../../api/calendar";
import { toLocalDateStr } from "../../components/planning/text";
import { environmentStorage } from "../../core/environments/storage";
import Button from "../../ui/Button";
import Checkbox from "../../ui/Checkbox";
import Modal from "../../ui/Modal";
import MultiSelect from "../../ui/MultiSelect";
import Select from "../../ui/Select";
import Skeleton from "../../ui/Skeleton";
import { useToaster } from "../../ui/toaster-context";

const OPTIONS_KEY = "planning_generate_options";
const DEFAULTS: PlanOptions = { board_ids: [], horizon_days: 14, default_duration_minutes: null, day_start: "08:00", day_end: "22:00", replan: false };
const PERIODS = [
  { value: "7", label: "1 week" }, { value: "14", label: "2 weeks" }, { value: "28", label: "4 weeks" }, { value: "60", label: "2 months" },
];
const DURATIONS = [
  { value: "none", label: "Leave them out" }, { value: "15", label: "Count 15 min" }, { value: "30", label: "Count 30 min" },
  { value: "60", label: "Count 1 h" }, { value: "120", label: "Count 2 h" },
];
const REASONS: Record<UnplacedReason, string> = {
  no_duration: "No estimated duration",
  prerequisites: "Waits for a prerequisite that is not planned",
  deadline: "No free slot before its due date",
  no_slot: "No free slot in this period",
};
const fieldClass = "w-full rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-white/30 [color-scheme:dark]";
const slotKey = (slot: { task_id: string; suggested_start: string }) => `${slot.task_id}@${slot.suggested_start}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

function savedOptions(): PlanOptions & { calendar_id?: string } {
  try {
    return { ...DEFAULTS, ...JSON.parse(environmentStorage.getItem(OPTIONS_KEY) ?? "{}") as Partial<PlanOptions> };
  } catch { return DEFAULTS; }
}

type Props = {
  /** Boards chosen when the dialog opens; null for all of them. */
  boardIds: string[] | null;
  onOpenPlanning: () => void;
  onClose: () => void;
  onApplied: () => void;
};

/** Places the to-do cards of the chosen boards in the free time of the calendar, shows the result, then saves it as events. */
export default function PlanDialog({ boardIds, onOpenPlanning, onClose, onApplied }: Props) {
  const toaster = useToaster();
  const [options, setOptions] = useState<PlanOptions>(() => ({ ...savedOptions(), board_ids: boardIds ?? [] }));
  const [calendars, setCalendars] = useState<Calendar[] | null>(null);
  const [calendarId, setCalendarId] = useState("");
  const [boards, setBoards] = useState<TaskBoard[] | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchBoards(), fetchTasks(), fetchCalendars()]).then(([loadedBoards, loadedTasks, loadedCalendars]) => {
      if (cancelled) return;
      const saved = savedOptions().calendar_id;
      setCalendars(loadedCalendars);
      setCalendarId((loadedCalendars.find((calendar) => calendar.calendar_id === saved) ?? loadedCalendars[0])?.calendar_id ?? "");
      const open = loadedBoards.filter((board) => !board.archived_at);
      setBoards(open);
      setTasks(loadedTasks);
      setOptions((previous) => {
        const known = previous.board_ids.filter((id) => open.some((board) => board.board_id === id));
        return { ...previous, board_ids: known.length ? known : open.map((board) => board.board_id) };
      });
    }).catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "The boards could not be loaded."); });
    return () => { cancelled = true; };
  }, []);

  const ready = boards !== null && options.board_ids.length > 0;
  useEffect(() => {
    setPreview(null);
    setExcluded(new Set());
    if (!ready) return;
    let cancelled = false;
    setError(null);
    const timer = window.setTimeout(() => {
      previewPlan(options).then((result) => { if (!cancelled) setPreview(result); })
        .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : "The plan could not be computed."); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [options, ready]);

  const taskById = useMemo(() => new Map(tasks.map((task) => [task.task_id, task])), [tasks]);
  const days = useMemo(() => {
    const groups = new Map<string, PlanPreview["planned"]>();
    for (const slot of [...preview?.planned ?? []].sort((a, b) => a.suggested_start.localeCompare(b.suggested_start))) {
      const day = toLocalDateStr(new Date(slot.suggested_start));
      groups.set(day, [...groups.get(day) ?? [], slot]);
    }
    return [...groups];
  }, [preview]);
  const chosen = (preview?.planned ?? []).filter((slot) => !excluded.has(slotKey(slot)));
  const update = (patch: Partial<PlanOptions>) => setOptions((previous) => ({ ...previous, ...patch }));

  async function apply() {
    if (!chosen.length || saving) return;
    setSaving(true);
    setError(null);
    try {
      environmentStorage.setItem(OPTIONS_KEY, JSON.stringify({ ...options, replan: false, calendar_id: calendarId }));
      const { created } = await applyPlan({ calendar_id: calendarId, board_ids: options.board_ids, items: chosen, replan: options.replan });
      toaster.success(`${created.length} event${created.length === 1 ? "" : "s"} added to Planning`, { action: { label: "Open Planning", onClick: onOpenPlanning } });
      onApplied();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The plan could not be saved.");
      setSaving(false);
    }
  }

  return (
    <Modal open title="Generate to planning" size="lg" busy={saving} onClose={onClose}>
      <div className="grid gap-5 md:grid-cols-[260px_minmax(0,1fr)]">
        <div className="space-y-4">
          <MultiSelect className="w-full" showLabel label="Boards" placeholder="Choose boards" allLabel="All boards" clearable={false} value={options.board_ids}
            onChange={(board_ids) => update({ board_ids })}
            options={(boards ?? []).map((board) => ({
              value: board.board_id, label: board.name, color: board.color,
              count: tasks.filter((task) => task.board_id === board.board_id && task.status === "todo").length,
            }))} />
          <Select className="w-full" showLabel label="Period" value={String(options.horizon_days)} options={PERIODS}
            onChange={(value) => update({ horizon_days: Number(value) })} />
          <div>
            <p className="mb-1.5 text-xs font-medium text-gray-200">Daily hours</p>
            <div className="flex items-center gap-2 text-xs text-gray-400">
              <input type="time" aria-label="Day starts at" value={options.day_start} className={fieldClass}
                onChange={(event) => { if (event.target.value) update({ day_start: event.target.value }); }} />
              to
              <input type="time" aria-label="Day ends at" value={options.day_end} className={fieldClass}
                onChange={(event) => { if (event.target.value) update({ day_end: event.target.value }); }} />
            </div>
            <p className="mt-1.5 text-xs text-gray-500">Tasks with a mask follow their mask instead.</p>
          </div>
          <Select className="w-full" showLabel label="Tasks without a duration" options={DURATIONS}
            value={options.default_duration_minutes === null ? "none" : String(options.default_duration_minutes)}
            onChange={(value) => update({ default_duration_minutes: value === "none" ? null : Number(value) })} />
          <Select className="w-full" showLabel label="Add to calendar" value={calendarId} onChange={setCalendarId}
            options={(calendars ?? []).map((calendar) => ({ value: calendar.calendar_id, label: calendar.name, color: calendar.color }))} />
          <Checkbox label="Replan tasks already planned" checked={options.replan} onChange={(event) => update({ replan: event.target.checked })}
            description="Replaces their upcoming generated events, including any you moved by hand." />
        </div>

        <div className="flex min-h-72 min-w-0 flex-col rounded-lg border border-white/10 bg-black/30">
          <div className="max-h-[55vh] flex-1 overflow-y-auto p-4">
            {error && <p role="alert" className="mb-3 text-xs text-red-300">{error}</p>}
            {calendars?.length === 0 && <p className="mb-3 text-xs text-amber-200">
              There is no calendar to add events to. <button type="button" className="underline hover:text-white" onClick={onOpenPlanning}>Create one in Planning</button>
            </p>}
            {boards && !options.board_ids.length && <p className="text-xs text-gray-400">Choose at least one board.</p>}
            {!error && (boards === null || ready) && !preview && <div role="status" aria-label="Computing the plan" className="space-y-2">
              {Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-8 w-full" />)}
            </div>}
            {preview && !preview.planned.length && <p className="text-xs text-gray-400">
              Nothing to plan: no to-do task found a slot{options.replan ? "" : ", or they are all planned already"}.
            </p>}
            {days.map(([day, slots]) => (
              <section key={day} className="mb-4">
                <h3 className="mb-1.5 text-xs font-medium text-gray-400">
                  {new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
                </h3>
                <ul className="space-y-1">
                  {slots.map((slot) => {
                    const task = taskById.get(slot.task_id);
                    const board = boards?.find((item) => item.board_id === task?.board_id);
                    const key = slotKey(slot);
                    return <li key={key}>
                      <label className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 text-xs hover:bg-white/5">
                        <input type="checkbox" className="accent-white" checked={!excluded.has(key)} onChange={() => setExcluded((previous) => {
                          const next = new Set(previous);
                          if (!next.delete(key)) next.add(key);
                          return next;
                        })} />
                        <span className="shrink-0 tabular-nums text-gray-400">{time(slot.suggested_start)}–{time(slot.suggested_end)}</span>
                        <span className="min-w-0 flex-1 truncate text-white">{task?.title ?? slot.task_id}</span>
                        {board && <span className="flex shrink-0 items-center gap-1.5 text-gray-500">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: board.color }} />{board.name}
                        </span>}
                      </label>
                    </li>;
                  })}
                </ul>
              </section>
            ))}
            {!!preview?.unplaced.length && <section className="border-t border-white/10 pt-3">
              <h3 className="mb-1.5 text-xs font-medium text-amber-200">Not planned ({preview.unplaced.length})</h3>
              <ul className="space-y-1 text-xs">
                {preview.unplaced.map(({ task_id, reason }) => <li key={task_id} className="flex gap-3 px-2">
                  <span className="min-w-0 flex-1 truncate text-gray-300">{taskById.get(task_id)?.title ?? task_id}</span>
                  <span className="shrink-0 text-gray-500">{REASONS[reason]}</span>
                </li>)}
              </ul>
            </section>}
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-white/10 p-3">
            <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button loading={saving} disabled={!chosen.length || !calendarId} onClick={() => void apply()}>
              Add {chosen.length || ""} event{chosen.length === 1 ? "" : "s"} to Planning
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
