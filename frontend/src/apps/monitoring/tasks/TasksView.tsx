import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HiCheck, HiOutlineArrowLeft, HiOutlineArrowPath, HiOutlineClock, HiOutlineMagnifyingGlass, HiOutlinePlay, HiOutlinePlus, HiOutlineTrash, HiOutlineXMark, HiXMark } from "react-icons/hi2";
import {
  createCronJob,
  deleteCronJob,
  fetchCronJobs,
  runCronJob,
  type CronJob,
  updateCronJob,
} from "../../../api/cron";
import { useAppHeader } from "../../../components/Header/appHeader";
import Input from "../../../components/Input";
import Alert from "../../../ui/Alert";
import AppToolbar from "../../../ui/AppToolbar";
import Badge from "../../../ui/Badge";
import Button from "../../../ui/Button";
import ShortcutKey from "../../../ui/ShortcutKey";
import ConfirmDialog from "../../../ui/ConfirmDialog";
import EmptyState from "../../../ui/EmptyState";
import IconButton from "../../../ui/IconButton";
import Modal from "../../../ui/Modal";
import SegmentedControl from "../../../ui/SegmentedControl";
import SearchBar from "../../../ui/SearchBar";
import Skeleton from "../../../ui/Skeleton";
import Toggle from "../../../ui/Toggle";
import { useToaster } from "../../../ui/toaster-context";
import ViewModeControl, { type ViewMode } from "../../../ui/ViewModeControl";
import {
  createScheduleState, humanizeSchedule, parseScheduleState, weekdayOptions,
  type ScheduleFormState, type ScheduleMode,
} from "./schedule";

type JobFormState = {
  name: string;
  command: string;
  enabled: boolean;
  schedule: ScheduleFormState;
};

type DetailView = "overview" | "edit";
type DetailTarget = { job: CronJob; view: DetailView } | { job: null };

const activeToggleClass = "[&>button[aria-checked=true]]:!border-emerald-400 [&>button[aria-checked=true]]:!bg-emerald-500";
const compactToggleClass = `shrink-0 gap-0 [&>div:first-child]:sr-only ${activeToggleClass}`;

function createDefaultFormState(): JobFormState {
  return {
    name: "",
    command: "",
    enabled: true,
    schedule: createScheduleState("hourly"),
  };
}

function isValidIntegerInRange(value: string, min: number, max: number): boolean {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return false;
  }

  const parsed = Number.parseInt(trimmed, 10);
  return parsed >= min && parsed <= max;
}

function buildScheduleExpression(schedule: ScheduleFormState): string {
  switch (schedule.mode) {
    case "hourly":
      return `${schedule.minute.trim()} * * * *`;
    case "daily":
      return `${schedule.minute.trim()} ${schedule.hour.trim()} * * *`;
    case "weekly":
      return `${schedule.minute.trim()} ${schedule.hour.trim()} * * ${schedule.weekday.trim()}`;
    case "monthly":
      return `${schedule.minute.trim()} ${schedule.hour.trim()} ${schedule.dayOfMonth.trim()} * *`;
    case "custom":
      return schedule.customPattern.trim();
    default:
      return schedule.customPattern.trim();
  }
}

function validateSchedule(schedule: ScheduleFormState): string | null {
  if (schedule.mode === "hourly" && !isValidIntegerInRange(schedule.minute, 0, 59)) {
    return "Hourly presets need a minute between 0 and 59.";
  }

  if (schedule.mode === "daily") {
    if (!isValidIntegerInRange(schedule.minute, 0, 59) || !isValidIntegerInRange(schedule.hour, 0, 23)) {
      return "Daily presets need a valid hour and minute.";
    }
  }

  if (schedule.mode === "weekly") {
    if (
      !isValidIntegerInRange(schedule.minute, 0, 59) ||
      !isValidIntegerInRange(schedule.hour, 0, 23) ||
      !isValidIntegerInRange(schedule.weekday, 0, 6)
    ) {
      return "Weekly presets need a valid weekday, hour and minute.";
    }
  }

  if (schedule.mode === "monthly") {
    if (
      !isValidIntegerInRange(schedule.minute, 0, 59) ||
      !isValidIntegerInRange(schedule.hour, 0, 23) ||
      !isValidIntegerInRange(schedule.dayOfMonth, 1, 31)
    ) {
      return "Monthly presets need a valid day, hour and minute.";
    }
  }

  if (schedule.mode === "custom" && !schedule.customPattern.trim()) {
    return "Enter a cron pattern for the custom schedule.";
  }

  return null;
}

function emptyToDefault(value: string): string {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : "-";
}

function formatDateTime(value?: string): string {
  if (!value?.trim()) {
    return "-";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleString();
}

function isManagedJob(job: CronJob): boolean {
  return job.managed !== false;
}

function jobToForm(job: CronJob): JobFormState {
  return {
    name: job.name,
    command: job.command,
    enabled: job.enabled,
    schedule: parseScheduleState(job.schedule),
  };
}

type ScheduleBuilderProps = {
  idPrefix: string;
  value: ScheduleFormState;
  onChange: (next: ScheduleFormState) => void;
  disabled?: boolean;
};

function ScheduleBuilder({ idPrefix, value, onChange, disabled = false }: ScheduleBuilderProps) {
  return (
    <div>
      <div>
        <label className="block text-xs text-slate-400">
          Schedule
          <select
            className="mt-1 w-full rounded-lg border border-white/15 bg-zinc-900 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
            value={value.mode}
            onChange={(event) => {
              const nextMode = event.target.value as ScheduleMode;
              if (nextMode === value.mode) {
                return;
              }

              if (nextMode === "custom") {
                onChange({
                  ...createScheduleState("custom"),
                  customPattern: buildScheduleExpression(value),
                });
                return;
              }

              const nextState = createScheduleState(nextMode);

              if (nextMode === "hourly") {
                onChange({
                  ...nextState,
                  minute: value.minute || nextState.minute,
                });
                return;
              }

              if (nextMode === "daily") {
                onChange({
                  ...nextState,
                  minute: value.minute || nextState.minute,
                  hour: value.hour || nextState.hour,
                });
                return;
              }

              if (nextMode === "weekly") {
                onChange({
                  ...nextState,
                  minute: value.minute || nextState.minute,
                  hour: value.hour || nextState.hour,
                  weekday: value.weekday || nextState.weekday,
                });
                return;
              }

              onChange({
                ...nextState,
                minute: value.minute || nextState.minute,
                hour: value.hour || nextState.hour,
                dayOfMonth: value.dayOfMonth || nextState.dayOfMonth,
              });
            }}
            disabled={disabled}
          >
            <option value="hourly">Hourly</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="custom">Custom</option>
          </select>
        </label>
      </div>

      <div className="mt-3 grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
        {value.mode === "hourly" ? (
          <label className="text-xs text-slate-400">
            Minute
            <input
              id={`${idPrefix}-minute`}
              type="number"
              min={0}
              max={59}
              className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
              value={value.minute}
              onChange={(event) => onChange({ ...value, minute: event.target.value })}
              placeholder="0"
              disabled={disabled}
            />
          </label>
        ) : null}

        {value.mode === "daily" ? (
          <>
            <label className="text-xs text-slate-400">
              Hour
              <input
                id={`${idPrefix}-hour`}
                type="number"
                min={0}
                max={23}
                className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.hour}
                onChange={(event) => onChange({ ...value, hour: event.target.value })}
                placeholder="0"
                disabled={disabled}
              />
            </label>
            <label className="text-xs text-slate-400">
              Minute
              <input
                id={`${idPrefix}-minute`}
                type="number"
                min={0}
                max={59}
                className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.minute}
                onChange={(event) => onChange({ ...value, minute: event.target.value })}
                placeholder="0"
                disabled={disabled}
              />
            </label>
          </>
        ) : null}

        {value.mode === "weekly" ? (
          <>
            <label className="text-xs text-slate-400">
              Day of week
              <select
                id={`${idPrefix}-weekday`}
                className="mt-1 w-full rounded-lg border border-white/15 bg-zinc-900 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.weekday}
                onChange={(event) => onChange({ ...value, weekday: event.target.value })}
                disabled={disabled}
              >
                {weekdayOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-slate-400">
              Hour
              <input
                id={`${idPrefix}-hour`}
                type="number"
                min={0}
                max={23}
                className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.hour}
                onChange={(event) => onChange({ ...value, hour: event.target.value })}
                placeholder="0"
                disabled={disabled}
              />
            </label>
            <label className="text-xs text-slate-400">
              Minute
              <input
                id={`${idPrefix}-minute`}
                type="number"
                min={0}
                max={59}
                className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.minute}
                onChange={(event) => onChange({ ...value, minute: event.target.value })}
                placeholder="0"
                disabled={disabled}
              />
            </label>
          </>
        ) : null}

        {value.mode === "monthly" ? (
          <>
            <label className="text-xs text-slate-400">
              Day of month
              <input
                id={`${idPrefix}-day`}
                type="number"
                min={1}
                max={31}
                className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.dayOfMonth}
                onChange={(event) => onChange({ ...value, dayOfMonth: event.target.value })}
                placeholder="1"
                disabled={disabled}
              />
            </label>
            <label className="text-xs text-slate-400">
              Hour
              <input
                id={`${idPrefix}-hour`}
                type="number"
                min={0}
                max={23}
                className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.hour}
                onChange={(event) => onChange({ ...value, hour: event.target.value })}
                placeholder="0"
                disabled={disabled}
              />
            </label>
            <label className="text-xs text-slate-400">
              Minute
              <input
                id={`${idPrefix}-minute`}
                type="number"
                min={0}
                max={59}
                className="mt-1 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
                value={value.minute}
                onChange={(event) => onChange({ ...value, minute: event.target.value })}
                placeholder="0"
                disabled={disabled}
              />
            </label>
          </>
        ) : null}

        {value.mode === "custom" ? (
          <label className="text-xs text-slate-400">
            Cron pattern
            <textarea
              id={`${idPrefix}-custom`}
              className="mt-1 h-20 w-full resize-y rounded-lg border border-white/15 bg-white/5 px-3 py-2 font-mono text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
              value={value.customPattern}
              onChange={(event) => onChange({ ...value, customPattern: event.target.value })}
              placeholder="0 2 * * *"
              disabled={disabled}
            />
          </label>
        ) : null}
      </div>

    </div>
  );
}

type RunState = "running" | "success" | "error";

const RUN_FEEDBACK_MS = 2500;

function RunStatusIcon({ state, className = "h-4 w-4" }: { state?: RunState; className?: string }) {
  if (state === "running") {
    return (
      <span
        aria-hidden="true"
        className={`${className} inline-block animate-spin rounded-full border-2 border-current border-r-transparent`}
      />
    );
  }
  if (state === "success") {
    return <HiCheck className={`${className} text-emerald-500`} aria-hidden="true" />;
  }
  if (state === "error") {
    return <HiXMark className={`${className} text-red-500`} aria-hidden="true" />;
  }
  return null;
}

type TaskFormFieldsProps = {
  form: JobFormState;
  onChange: (next: JobFormState) => void;
  disabled?: boolean;
  idPrefix: string;
  showEnabled?: boolean;
  nameEditable?: boolean;
};

function TaskFormFields({ form, onChange, disabled = false, idPrefix, showEnabled = true, nameEditable = true }: TaskFormFieldsProps) {
  return (
    <div className="space-y-4">
      {showEnabled && (
        <Toggle label="Enabled" checked={form.enabled} className={activeToggleClass}
          onChange={(enabled) => onChange({ ...form, enabled })} disabled={disabled} />
      )}
      <label className="block text-xs text-slate-400">
        Name
        <span className="mt-1 block"><Input
          value={form.name}
          onChange={(event) => onChange({ ...form, name: event.target.value })}
          placeholder="Nightly cleanup"
          disabled={disabled || !nameEditable}
          autoFocus={idPrefix === "create"}
        /></span>
        {!nameEditable && <span className="mt-1 block text-slate-500">The name is derived from the external entry and cannot be changed here.</span>}
      </label>

      <label className="block text-xs text-slate-400">
        Command
        <textarea
          className="mt-1 h-24 w-full resize-y rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 font-mono text-xs leading-5 text-slate-100 placeholder:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          value={form.command}
          onChange={(event) => onChange({ ...form, command: event.target.value })}
          placeholder="/usr/bin/php /var/www/app/artisan schedule:run"
          disabled={disabled}
        />
      </label>

      <ScheduleBuilder
        idPrefix={`${idPrefix}-schedule`}
        value={form.schedule}
        onChange={(schedule) => onChange({ ...form, schedule })}
        disabled={disabled}
      />

    </div>
  );
}

/** Scheduled tasks (cron), a Monitoring section with its own header; `onBack` returns to Monitoring. */
export default function TasksView({ onBack }: { onBack: () => void }) {

  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toaster = useToaster();
  const [editorError, setEditorError] = useState<string | null>(null);
  const [form, setForm] = useState<JobFormState | null>(null);
  const [editingJob, setEditingJob] = useState<CronJob | null>(null);
  const [detailView, setDetailView] = useState<DetailView>("overview");
  const [deletingJob, setDeletingJob] = useState<CronJob | null>(null);
  const [discardTarget, setDiscardTarget] = useState<DetailTarget | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "active" | "paused">("all");
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    try {
      return localStorage.getItem("tasks:viewMode") === "grid" ? "grid" : "list";
    } catch (error) {
      console.error("Unable to read the task view preference", error);
      return "list";
    }
  });
  const [runStates, setRunStates] = useState<Record<string, RunState>>({});
  const runFeedbackTimers = useRef<Record<string, number>>({});
  const editorRef = useRef<HTMLElement>(null);
  const editorFormRef = useRef<HTMLFormElement>(null);

  const changeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem("tasks:viewMode", mode);
    } catch (error) {
      console.error("Unable to save the task view preference", error);
      toaster.warning("View preference could not be saved", { description: "Your choice may not be retained after reloading." });
    }
  };

  useEffect(() => {
    const timers = runFeedbackTimers.current;
    return () => Object.values(timers).forEach((timer) => window.clearTimeout(timer));
  }, []);

  const refreshJobs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setJobs(await fetchCronJobs());
      setStale(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load cron tasks.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refreshJobs(); }, [refreshJobs]);

  const openCreate = useCallback(() => {
    setEditingJob(null);
    setEditorError(null);
    setForm(createDefaultFormState());
  }, []);

  const busy = loading || pending || stale;
  const headerConfig = useMemo(() => ({
    menus: [{ label: "File", items: [
      { name: "New task", shortcut: "N", disabled: busy || !!form, action: openCreate },
      { name: "Refresh", shortcut: "R", disabled: loading || pending || !!form, action: () => void refreshJobs() },
    ] }, { label: "View", items: [
      { name: "Back to Monitoring", disabled: !!form, action: onBack },
    ] }],
  }), [busy, form, loading, openCreate, pending, refreshJobs, onBack]);
  useAppHeader(headerConfig);

  const visibleJobs = useMemo(() => {
    const search = query.trim().toLowerCase();
    return jobs.filter((job) => {
      if (filter === "active" && !job.enabled) return false;
      if (filter === "paused" && job.enabled) return false;
      return !search || [job.name, job.command, job.schedule].some((value) => value.toLowerCase().includes(search));
    }).sort((a, b) => a.name.localeCompare(b.name));
  }, [jobs, query, filter]);

  const closeEditor = useCallback(() => {
    setForm(null);
    setEditingJob(null);
    setEditorError(null);
  }, []);

  const openEdit = useCallback((job: CronJob, view: DetailView = "overview") => {
    setEditingJob(job);
    setForm(jobToForm(job));
    setDetailView(view);
    setEditorError(null);
  }, []);

  const requestEditTransition = useCallback((target: DetailTarget) => {
    if (pending || deletingJob || discardTarget) return;
    if (editingJob && form && JSON.stringify(form) !== JSON.stringify(jobToForm(editingJob))) {
      setDiscardTarget(target);
      return;
    }
    if (target.job) openEdit(target.job, target.view);
    else closeEditor();
  }, [closeEditor, deletingJob, discardTarget, editingJob, form, openEdit, pending]);

  useEffect(() => {
    if (!editingJob || deletingJob || discardTarget) return;
    const handleClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || editorRef.current?.contains(target)) return;
      const row = target.closest<HTMLElement>("[data-task-id]");
      const nextJob = row ? jobs.find((job) => job.id === row.dataset.taskId) : undefined;
      if (nextJob?.id === editingJob.id) {
        event.preventDefault();
        event.stopPropagation();
        if (!pending && target.closest("[data-task-edit]") && detailView !== "edit") setDetailView("edit");
        return;
      }
      const hasChanges = form && JSON.stringify(form) !== JSON.stringify(jobToForm(editingJob));
      if (nextJob || pending || hasChanges) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (nextJob) {
        const view = target.closest("[data-task-edit]") ? "edit" : "overview";
        requestEditTransition({ job: nextJob, view });
      } else {
        requestEditTransition({ job: null });
      }
    };
    document.addEventListener("click", handleClick, true);
    return () => document.removeEventListener("click", handleClick, true);
  }, [deletingJob, detailView, discardTarget, editingJob, form, jobs, pending, requestEditTransition]);

  useEffect(() => {
    if (!editingJob) return;
    editorRef.current?.focus();
  }, [editingJob]);

  // Esc goes back to Monitoring when nothing (editor, dialog) is open.
  useEffect(() => {
    if (form || deletingJob || discardTarget) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable='true']")) return;
      onBack();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [form, deletingJob, discardTarget, onBack]);

  useEffect(() => {
    if (!editingJob || deletingJob || discardTarget || pending) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        requestEditTransition({ job: null });
      } else if (detailView === "overview" && !busy && event.key.toLowerCase() === "e" && !event.repeat && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing) {
        const target = event.target;
        if (!(target instanceof HTMLElement) || !editorRef.current?.contains(target) ||
          target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true'], [role='textbox']")) return;
        event.preventDefault();
        setDetailView("edit");
      } else if (detailView === "edit" && event.key === "Enter" && !event.repeat && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing) {
        const target = event.target;
        if (!(target instanceof HTMLElement) || !editorRef.current?.contains(target) ||
          target.closest("input, textarea, select, button, a, [contenteditable='true']")) return;
        event.preventDefault();
        editorFormRef.current?.requestSubmit();
      } else if (detailView === "edit" && event.key === "Delete" && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target;
        if (!(target instanceof HTMLElement) || !editorRef.current?.contains(target) ||
          target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true']")) return;
        event.preventDefault();
        setDeletingJob(editingJob);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, detailView, editingJob, deletingJob, discardTarget, pending, requestEditTransition]);

  const saveJob = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!form) return;
    const scheduleError = validateSchedule(form.schedule);
    if (!form.name.trim() || !form.command.trim() || scheduleError) {
      setEditorError(!form.name.trim() || !form.command.trim() ? "Name and command are required." : scheduleError);
      return;
    }
    setPending(true);
    setEditorError(null);
    setError(null);
    const payload = {
      name: form.name.trim(),
      command: form.command.trim(),
      schedule: buildScheduleExpression(form.schedule),
      enabled: form.enabled,
    };
    try {
      if (editingJob) {
        const updated = await updateCronJob(editingJob.id, payload);
        setJobs((previous) => previous.map((job) => job.id === editingJob.id ? updated : job));
        toaster.success("Task updated");
      } else {
        const created = await createCronJob(payload);
        setJobs((previous) => [...previous, created]);
        toaster.success("Task created");
      }
      closeEditor();
    } catch (err) {
      setEditorError(err instanceof Error ? err.message : "Unable to save task.");
    } finally {
      setPending(false);
    }
  };

  const toggleJob = async (job: CronJob) => {
    setPending(true);
    setError(null);
    try {
      const updated = await updateCronJob(job.id, { enabled: !job.enabled });
      setJobs((previous) => previous.map((item) => item.id === job.id ? updated : item));
      if (editingJob?.id === job.id) {
        setEditingJob(updated);
        setForm(jobToForm(updated));
      }
      toaster.success(updated.enabled ? "Task enabled" : "Task paused");
    } catch (err) {
      toaster.error(err instanceof Error ? err.message : "Unable to update task status.");
    } finally {
      setPending(false);
    }
  };

  const deleteJob = async () => {
    if (!deletingJob) return;
    setPending(true);
    setError(null);
    try {
      await deleteCronJob(deletingJob.id);
      setJobs((previous) => previous.filter((job) => job.id !== deletingJob.id));
      setDeletingJob(null);
      closeEditor();
      toaster.success("Task deleted");
      // External crontab IDs include line numbers, which can change after deletion.
      setStale(true);
      try {
        setJobs(await fetchCronJobs());
        setStale(false);
      } catch (err) {
        setError(`Task deleted, but the list could not be refreshed: ${err instanceof Error ? err.message : "Unknown error"}. Refresh before making further changes.`);
      }
    } catch (err) {
      setDeletingJob(null);
      setEditorError(err instanceof Error ? err.message : "Unable to delete task.");
    } finally {
      setPending(false);
    }
  };

  const setRunState = (jobId: string, state: RunState | null) => {
    window.clearTimeout(runFeedbackTimers.current[jobId]);
    delete runFeedbackTimers.current[jobId];
    setRunStates((previous) => {
      const next = { ...previous };
      if (state) next[jobId] = state;
      else delete next[jobId];
      return next;
    });
    if (state === "success" || state === "error") {
      runFeedbackTimers.current[jobId] = window.setTimeout(() => setRunState(jobId, null), RUN_FEEDBACK_MS);
    }
  };

  const runJob = async (job: CronJob) => {
    setError(null);
    setRunState(job.id, "running");
    try {
      const result = await runCronJob(job.id);
      const output = result.stdout.trim() || result.stderr.trim();
      if (result.exitCode !== 0) {
        setRunState(job.id, "error");
        toaster.error(`${job.name} exited with code ${result.exitCode}`, { description: output.slice(0, 140) || undefined });
      } else {
        setRunState(job.id, "success");
        toaster.success(`${job.name} ran successfully`, { description: output.slice(0, 140) || undefined });
      }
    } catch (err) {
      setRunState(job.id, "error");
      toaster.error(err instanceof Error ? err.message : "Unable to run task.");
    }
  };

  const editorForm = form && (
    <form ref={editorFormRef} onSubmit={saveJob} className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (!editingJob || event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
        const target = event.target;
        if (!(target instanceof HTMLElement) || !target.matches("input, textarea")) return;
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }}>
      <div className="flex-1 space-y-4 overflow-auto p-4">
        {editorError && <Alert tone="danger" title="Task could not be saved or deleted">{editorError}</Alert>}
        <TaskFormFields idPrefix={editingJob ? "edit" : "create"} form={form} onChange={setForm} disabled={pending}
          showEnabled={!editingJob} nameEditable={!editingJob || isManagedJob(editingJob)} />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-x-6 gap-y-2 border-t border-white/10 p-4">
        <div className={`flex flex-wrap gap-2 ${editingJob ? "mr-auto" : ""}`}>
          <Button variant="secondary" onClick={() => editingJob ? requestEditTransition({ job: null }) : closeEditor()} disabled={pending} title={editingJob ? "Cancel (Esc)" : undefined} aria-keyshortcuts={editingJob ? "Escape" : undefined}>Cancel {editingJob && <ShortcutKey>Esc</ShortcutKey>}</Button>
          <Button type="submit" loading={pending} title={editingJob ? "Save changes (Enter)" : undefined} aria-keyshortcuts={editingJob ? "Enter" : undefined}>{editingJob ? <>Save changes <ShortcutKey>Enter</ShortcutKey></> : "Create task"}</Button>
        </div>
        {editingJob && <Button variant="destructive" onClick={() => setDeletingJob(editingJob)} disabled={pending} title="Delete (Del)" aria-keyshortcuts="Delete">
          <HiOutlineTrash className="h-4 w-4" aria-hidden="true" /> Delete <ShortcutKey>Del</ShortcutKey>
        </Button>}
      </div>
    </form>
  );

  return (
    <div className="relative flex h-full min-h-0 bg-black text-white">
      <main className="flex min-h-0 min-w-0 flex-1 flex-col px-4 pt-1.5 sm:px-6">
        <AppToolbar title="Tasks" className="-mx-4 sm:-mx-6">
          <Button variant="secondary" onClick={onBack} aria-keyshortcuts="Escape" title="Back to Monitoring (Esc)">
            <HiOutlineArrowLeft aria-hidden="true" className="h-4 w-4" /> Monitoring <ShortcutKey>Esc</ShortcutKey>
          </Button>
          <SearchBar label="Search tasks" className="min-w-[200px] flex-1"
            placeholder="Search name, command or schedule" value={query} onChange={(event) => setQuery(event.target.value)} />
          <SegmentedControl label="Filter tasks" hideLabel keyboardShortcuts value={filter} onChange={setFilter} options={[
            { value: "all", label: "All" }, { value: "active", label: "Active" }, { value: "paused", label: "Paused" },
          ]} />
          <ViewModeControl value={viewMode} onChange={changeViewMode} />
          <Button variant="secondary" onClick={() => void refreshJobs()} disabled={loading || pending || (!!form && !editingJob)}>
            <HiOutlineArrowPath className="h-4 w-4" aria-hidden="true" /> Refresh
          </Button>
          <Button onClick={openCreate} disabled={busy || (!!form && !editingJob)}>
            <HiOutlinePlus className="h-4 w-4" aria-hidden="true" /> Create task
          </Button>
        </AppToolbar>
        {error && <Alert className="mt-3" tone="danger" title="Something went wrong" action={<Button variant="secondary" size="sm" onClick={() => void refreshJobs()} disabled={loading || pending || !!form}>Refresh</Button>}>{error}</Alert>}

        <section aria-label="Scheduled tasks" className="min-h-0 flex-1 overflow-auto">
          {loading && jobs.length === 0 ? (
            <div className="space-y-2 py-3" aria-label="Loading tasks"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
          ) : !error && jobs.length === 0 ? (
            <EmptyState className="mt-3" icon={<HiOutlineClock />} title="No scheduled tasks yet"
              description="Create a task to run a command on a recurring schedule."
              action={<Button onClick={openCreate} disabled={busy || !!form}><HiOutlinePlus className="h-4 w-4" aria-hidden="true" /> Create task</Button>} />
          ) : visibleJobs.length === 0 && jobs.length > 0 ? (
            <EmptyState className="mt-3" icon={<HiOutlineMagnifyingGlass />} title="No matching tasks"
              description="Try another search or status filter."
              action={<Button variant="secondary" onClick={() => { setQuery(""); setFilter("all"); }}>Clear filters</Button>} />
          ) : (
            <ul className={viewMode === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,260px),1fr))] gap-3 py-3" : "divide-y divide-white/10"}>
              {visibleJobs.map((job) => {
                const recurrence = humanizeSchedule(job.schedule);
                const running = runStates[job.id] === "running";
                const rowDisabled = busy || running || (!!form && !editingJob);
                if (viewMode === "grid") {
                  return (
                    <li key={job.id} data-task-id={job.id}
                      className={`flex min-w-0 flex-col gap-3 rounded-lg border p-3 transition hover:bg-white/[0.04] ${editingJob?.id === job.id ? "border-white/30 bg-white/[0.05]" : "border-white/10 bg-white/[0.02]"}`}
                      onClick={(event) => {
                        if (!rowDisabled && event.target instanceof Element && !event.target.closest("button, a, input")) openEdit(job);
                      }}>
                      <div className="flex items-start gap-3">
                        <button type="button" className="min-w-0 flex-1 break-words text-left text-sm font-medium text-slate-100 hover:underline focus-visible:outline focus-visible:outline-emerald-300 disabled:opacity-70"
                          onClick={() => openEdit(job)} disabled={rowDisabled}>{job.name}</button>
                        <Toggle label={`Enabled: ${job.name}`} checked={job.enabled} onChange={() => void toggleJob(job)} disabled={rowDisabled}
                          className={compactToggleClass} />
                      </div>
                      <div className="mt-auto flex items-center gap-2 border-t border-white/10 pt-3">
                        <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-slate-400"
                          title={recurrence ? `${job.schedule} · ${recurrence}` : job.schedule}>
                          <code className="min-w-0 truncate">{emptyToDefault(job.schedule)}</code>
                          {recurrence && <span className="truncate">{recurrence}</span>}
                        </div>
                        <div className="flex shrink-0 gap-2">
                          <Button variant="secondary" size="sm" data-task-edit disabled={rowDisabled} onClick={() => openEdit(job, "edit")}>Edit</Button>
                          <Button size="sm" disabled={rowDisabled} onClick={() => void runJob(job)} aria-label={`Run ${job.name}`}>
                            {runStates[job.id] ? <RunStatusIcon state={runStates[job.id]} /> : <HiOutlinePlay className="h-4 w-4" aria-hidden="true" />}
                            {running ? "Running" : "Run"}
                          </Button>
                        </div>
                      </div>
                    </li>
                  );
                }
                return (
                  <li key={job.id} data-task-id={job.id} className={`flex flex-wrap items-center gap-x-3 gap-y-2 px-2 py-2 transition hover:bg-white/[0.03] ${editingJob?.id === job.id ? "bg-white/[0.05]" : ""}`}>
                    <Toggle label={`Enabled: ${job.name}`} checked={job.enabled} onChange={() => void toggleJob(job)} disabled={rowDisabled}
                      className={compactToggleClass} />
                    <button type="button" className="min-w-0 flex-1 basis-40 truncate text-left text-sm font-medium text-slate-100 hover:underline focus-visible:outline focus-visible:outline-emerald-300 disabled:opacity-70"
                      onClick={() => openEdit(job)} disabled={rowDisabled} title={job.name}>{job.name}</button>
                    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-slate-400">
                      {recurrence && <span>{recurrence}</span>}
                      <code className="text-slate-400">{emptyToDefault(job.schedule)}</code>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      <Button variant="secondary" size="sm" data-task-edit disabled={rowDisabled} onClick={() => openEdit(job, "edit")}>Edit</Button>
                      <Button size="sm" disabled={rowDisabled} onClick={() => void runJob(job)} aria-label={`Run ${job.name}`}>
                        {runStates[job.id] ? <RunStatusIcon state={runStates[job.id]} /> : <HiOutlinePlay className="h-4 w-4" aria-hidden="true" />}
                        {running ? "Running" : "Run"}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>

      {editingJob && form && <>
        <aside ref={editorRef} tabIndex={-1} aria-label={`Edit ${editingJob.name}`}
          className="absolute inset-y-0 right-0 z-20 flex w-[90%] max-w-lg flex-col border-l border-white/10 bg-zinc-950 shadow-2xl outline-none lg:static lg:z-auto lg:w-[520px] lg:max-w-none lg:shadow-none">
          <div className="shrink-0 border-b border-white/10 px-4 pb-4 pt-3">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-all font-mono text-[11px] text-slate-500">{editingJob.id}</span>
              <IconButton icon={<HiOutlineXMark />} aria-label="Close task editor" disabled={pending} onClick={() => requestEditTransition({ job: null })}
                className="shrink-0 border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 focus-visible:outline focus-visible:outline-emerald-300 disabled:opacity-50" />
            </div>
            <div className="mt-2 flex items-center gap-2">
              <Toggle label={`Enabled: ${editingJob.name}`} checked={detailView === "edit" ? form.enabled : editingJob.enabled}
                onChange={(enabled) => detailView === "edit" ? setForm({ ...form, enabled }) : void toggleJob(editingJob)}
                disabled={pending || runStates[editingJob.id] === "running"} className={compactToggleClass} />
              <h2 className="min-w-0 flex-1 break-words text-base font-semibold">{editingJob.name}</h2>
              <Badge tone={(detailView === "edit" ? form.enabled : editingJob.enabled) ? "success" : "neutral"}>
                {(detailView === "edit" ? form.enabled : editingJob.enabled) ? "Active" : "Paused"}
              </Badge>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
              <code className="font-mono text-slate-300">{editingJob.schedule}</code>
              {humanizeSchedule(editingJob.schedule) && <><span aria-hidden="true">·</span><span>{humanizeSchedule(editingJob.schedule)}</span></>}
            </div>
            <div className="mt-3 flex gap-2">
              <Button size="sm" disabled={busy || runStates[editingJob.id] === "running" || (detailView === "edit" && JSON.stringify(form) !== JSON.stringify(jobToForm(editingJob)))}
                onClick={() => void runJob(editingJob)}>
                {runStates[editingJob.id] ? <RunStatusIcon state={runStates[editingJob.id]} /> : <HiOutlinePlay className="h-4 w-4" aria-hidden="true" />}
                {runStates[editingJob.id] === "running" ? "Running" : "Run"}
              </Button>
              {detailView === "overview" && (
                <Button variant="secondary" size="sm" disabled={busy} title="Edit (E)" aria-keyshortcuts="E"
                  onClick={() => setDetailView("edit")}>
                  Edit <ShortcutKey>E</ShortcutKey>
                </Button>
              )}
            </div>
          </div>
          {detailView === "edit" ? editorForm : (
            <div className="min-h-0 flex-1 space-y-5 overflow-auto p-4">
              {editorError && <Alert tone="danger" title="Task could not be deleted">{editorError}</Alert>}
              <section aria-labelledby="task-schedule">
                <h3 id="task-schedule" className="text-xs font-medium text-slate-400">Schedule</h3>
                {editingJob.schedule.trim().split(/\s+/).length === 5 && !editingJob.schedule.trim().startsWith("@") ? (
                  <dl className="mt-3 grid grid-cols-5 gap-2">
                    {["Minute", "Hour", "Day", "Month", "Weekday"].map((label, index) => (
                      <div key={label} className="min-w-0">
                        <dt className="text-[11px] text-slate-500">{label}</dt>
                        <dd className="mt-1 break-all font-mono text-xs text-slate-100">{editingJob.schedule.trim().split(/\s+/)[index]}</dd>
                      </div>
                    ))}
                  </dl>
                ) : <p className="mt-2 break-all font-mono text-xs text-slate-200">{editingJob.schedule}</p>}
              </section>
              <section aria-labelledby="task-details" className="border-t border-white/10 pt-4">
                <h3 id="task-details" className="text-xs font-medium text-slate-400">Details</h3>
                <dl className="mt-3 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-4 gap-y-3 text-xs">
                  <dt className="text-slate-500">Runs</dt><dd className="text-slate-200">{humanizeSchedule(editingJob.schedule) ?? editingJob.schedule}</dd>
                  <dt className="text-slate-500">Last run</dt><dd className="text-slate-200">{editingJob.lastRun ? formatDateTime(editingJob.lastRun) : "Not available"}</dd>
                  <dt className="text-slate-500">Next run</dt><dd className="text-slate-200">{editingJob.nextRun ? formatDateTime(editingJob.nextRun) : "Not available"}</dd>
                  <dt className="text-slate-500">Source</dt><dd className="text-slate-200">{isManagedJob(editingJob) ? "Managed by ServerHub" : "External crontab"}</dd>
                </dl>
              </section>
              <section aria-labelledby="task-command" className="border-t border-white/10 pt-4">
                <h3 id="task-command" className="text-xs font-medium text-slate-400">Command</h3>
                <pre className="mt-3 whitespace-pre-wrap break-all rounded-lg border border-white/10 bg-black p-3 font-mono text-xs leading-relaxed text-slate-200">{editingJob.command}</pre>
              </section>
            </div>
          )}
        </aside>
      </>}

      <Modal open={!!form && !editingJob} title="Create task" size="sm" busy={pending} onClose={closeEditor}
        headerContent={<IconButton icon={<HiOutlineXMark />} aria-label="Close task editor" disabled={pending} onClick={closeEditor}
          className="border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 focus-visible:outline focus-visible:outline-emerald-300 disabled:opacity-50" />}>
        {editorForm}
      </Modal>
      <ConfirmDialog open={!!deletingJob} title="Delete task?" tone="danger" confirmLabel="Delete task" loading={pending}
        description={`This will remove "${deletingJob?.name ?? ""}" from ${deletingJob && !isManagedJob(deletingJob) ? "its external cron source" : "the crontab"}. This cannot be undone.`}
        onCancel={() => setDeletingJob(null)} onConfirm={() => void deleteJob()} />
      <ConfirmDialog open={!!discardTarget} title="Discard changes?" tone="danger" confirmLabel="Discard changes" cancelLabel="Keep editing"
        description="Your unsaved changes will be lost."
        onCancel={() => setDiscardTarget(null)}
        onConfirm={() => {
          const target = discardTarget;
          setDiscardTarget(null);
          if (target?.job) openEdit(target.job, target.view);
          else closeEditor();
        }} />
    </div>
  );
}
