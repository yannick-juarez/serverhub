import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckIcon, ChevronDownIcon, MagnifyingGlassIcon, MinusIcon, PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import type { Calendar, CalendarEvent, Mask, Task, TaskStatus } from "../../api/calendar";
import Input from "../Input";
import Button from "../../ui/Button";
import Checkbox from "../../ui/Checkbox";
import Pill from "../../ui/Pill";
import ProgressBar from "../../ui/ProgressBar";
import ScrollArea from "../../ui/ScrollArea";
import Select from "../../ui/Select";
import { DAY_NAMES, RECURRENCE_DAYS, STATUS_DOTS, STATUS_LABELS } from "./constants";
import { ColorOverridePicker, LinkedDateInput, LocationInput, ModalActions } from "./fields";
import { normalizeSearch, toLocalDateStr } from "./text";

// ─── Task form modal ──────────────────────────────────────────────────────────

const STATUS_ORDER: Record<TaskStatus, number> = {
  todo: 0,
  in_progress: 1,
  done: 2,
  failed: 3,
};

const DURATION_UNITS = [
  { minutes: 1, label: "Minutes" },
  { minutes: 60, label: "Hours" },
  { minutes: 1440, label: "Days" },
];

type MaskPickerProps = {
  masks: Mask[];
  value: string;
  onChange: (maskId: string) => void;
};

function MaskPicker({ masks, value, onChange }: MaskPickerProps) {
  const selectedMask = masks.find((mask) => mask.mask_id === value);
  const selectedLabel = selectedMask?.name ?? "";
  const [query, setQuery] = useState(selectedLabel);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);

  const normalizedQuery = normalizeSearch(query);
  const filteredMasks = masks.filter((mask) =>
    normalizeSearch(mask.name).includes(normalizedQuery),
  );
  const showNoneOption = !normalizedQuery || "none unrestricted".includes(normalizedQuery);
  const options: (Mask | null)[] = [...(showNoneOption ? [null] : []), ...filteredMasks];

  useEffect(() => {
    setQuery(selectedLabel);
  }, [selectedLabel]);

  useEffect(() => {
    function onClickOutside(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery(selectedLabel);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [selectedLabel]);

  function selectMask(mask: Mask | null) {
    onChange(mask?.mask_id ?? "");
    setQuery(mask?.name ?? "");
    setOpen(false);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((current) => Math.max(0, Math.min(options.length - 1, current + direction)));
    } else if (event.key === "Enter" && open && options[activeIndex] !== undefined) {
      event.preventDefault();
      selectMask(options[activeIndex]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
      setQuery(selectedLabel);
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
        <input
          role="combobox"
          aria-expanded={open}
          aria-controls="task-mask-options"
          aria-autocomplete="list"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
            setOpen(true);
          }}
          onFocus={(event) => {
            event.currentTarget.select();
            setActiveIndex(0);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          placeholder="Search masks…"
          className="w-full bg-white/5 border border-white/10 rounded-lg py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
        />
      </div>
      {open && (
        <ScrollArea label="Mask options"
          className="absolute left-0 right-0 top-full mt-1 z-50 max-h-48 rounded-lg border border-white/10 bg-neutral-900 shadow-xl"
          contentClassName="p-1">
          <div id="task-mask-options" role="listbox">
          {options.length === 0 ? (
            <div className="px-2 py-2 text-xs text-white/30">No masks found</div>
          ) : options.map((mask, index) => {
            const optionValue = mask?.mask_id ?? "";
            const selected = optionValue === value;
            return (
              <button key={optionValue || "none"} type="button" role="option" aria-selected={selected}
                onMouseEnter={() => setActiveIndex(index)} onClick={() => selectMask(mask)}
                className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs ${index === activeIndex ? "bg-white/10 text-white" : "text-white/60 hover:bg-white/5 hover:text-white"}`}>
                <span>{mask?.name ?? "None (unrestricted)"}</span>
                {selected && <CheckIcon className="h-3.5 w-3.5 shrink-0 text-white" />}
              </button>
            );
          })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}

/** What the form edits; board fields (list, labels, checklists…) are left alone. */
export type TaskFields = Partial<Omit<Task, "task_id" | "created_at" | "updated_at">> & { title: string };

type TaskFormProps = {
  initial?: Task;
  tasks: Task[];
  masks: Mask[];
  calendars: Calendar[];
  events: CalendarEvent[];
  onSave: (data: TaskFields) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
  /** In the Tasks app: column, labels and members, after the status. */
  cardFields?: ReactNode;
  /** In the Tasks app: what follows the form. */
  children?: ReactNode;
  /** Opens this task in the Tasks app. */
  onOpenCard?: () => void;
};

function TaskOptionSection({ label, open, onToggle, children }: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const title = label.replace(/^(a|an)\s+/, "");
  const displayTitle = title.charAt(0).toUpperCase() + title.slice(1);
  return (
    <div className={`rounded-xl border transition-colors ${open ? "border-white/10 bg-white/[0.03]" : "border-white/10 hover:border-white/20"}`}>
      <button type="button" onClick={onToggle} aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-gray-300 hover:text-white">
        <span className={open ? "font-medium text-gray-100" : ""}>{open ? displayTitle : `Add ${label.toLowerCase()}`}</span>
        {open ? <ChevronDownIcon className="h-3.5 w-3.5 rotate-180" /> : <PlusIcon className="h-3.5 w-3.5" />}
      </button>
      {open && <div className="border-t border-white/5 px-3 py-3">{children}</div>}
    </div>
  );
}

export default function TaskForm({ initial, tasks, masks, calendars, events, onSave, onDelete, onClose, cardFields, children, onOpenCard }: TaskFormProps) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [location, setLocation] = useState(initial?.location ?? "");
  const [locationLat, setLocationLat] = useState<number | null>(initial?.location_lat ?? null);
  const [locationLon, setLocationLon] = useState<number | null>(initial?.location_lon ?? null);
  const [status, setStatus] = useState<TaskStatus>(initial?.status ?? "todo");
  const [calendarId, setCalendarId] = useState<string | null>(initial ? initial.calendar_id : calendars[0]?.calendar_id ?? null);
  // Moving the task to another column changes its status: the field follows.
  const [savedStatus, setSavedStatus] = useState(initial?.status);
  if (initial && initial.status !== savedStatus) { setSavedStatus(initial.status); setStatus(initial.status); }
  const [taskColor, setTaskColor] = useState<string | null>(initial?.color ?? null);
  // A card without an estimate keeps an empty duration: it is not scheduled.
  const initialDuration = initial ? initial.duration_minutes : 30;
  const initialDurationUnit = initialDuration == null ? 1 : initialDuration % 1440 === 0 ? 1440 : initialDuration % 60 === 0 ? 60 : 1;
  const [durationUnit, setDurationUnit] = useState(initialDurationUnit);
  const [duration, setDuration] = useState(initialDuration == null ? "" : String(initialDuration / initialDurationUnit));
  const [priority, setPriority] = useState(String(initial?.priority ?? 0));
  const [allowsOverlap, setAllowsOverlap] = useState(initial?.allows_overlap ?? false);
  const [numericEnabled, setNumericEnabled] = useState(initial?.target_count != null);
  const [targetCount, setTargetCount] = useState(initial?.target_count ?? 1);
  const [currentCount, setCurrentCount] = useState(initial?.current_count ?? 0);
  const [maskId, setMaskId] = useState(initial?.mask_id ?? "");
  const defaultRecurrenceEnd = new Date();
  defaultRecurrenceEnd.setDate(defaultRecurrenceEnd.getDate() + 28);
  const [recurrenceEnabled, setRecurrenceEnabled] = useState((initial?.recurrence_days?.length ?? 0) > 0);
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>(initial?.recurrence_days ?? []);
  const [recurrenceTime, setRecurrenceTime] = useState(initial?.recurrence_time ?? "17:00");
  const [recurrenceStart, setRecurrenceStart] = useState(initial?.recurrence_start ?? toLocalDateStr(new Date()));
  const [recurrenceEnd, setRecurrenceEnd] = useState(initial?.recurrence_end ?? toLocalDateStr(defaultRecurrenceEnd));
  const recurrenceTimezone = initial?.recurrence_timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";

  // Deadline: display value + resolved ISO + optional linked event id
  const [deadlineDisplay, setDeadlineDisplay] = useState<string>(() => {
    if (initial?.deadline_event_id) {
      const ev = events.find(e => e.event_id === initial.deadline_event_id);
      return ev ? `📅 ${ev.title}` : "";
    }
    if (initial?.deadline) return new Date(initial.deadline).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
    return "";
  });
  const [deadlineIso, setDeadlineIso] = useState<string | null>(initial?.deadline ?? null);
  const [deadlineEventId, setDeadlineEventId] = useState<string | null>(initial?.deadline_event_id ?? null);

  // Requirements (event-linked OR task-linked)
  const [dependencies, setDependencies] = useState<string[]>(initial?.dependencies ?? []);
  const [dependencyEventIds, setDependencyEventIds] = useState<string[]>(initial?.dependency_event_ids ?? []);
  // For adding a new requirement via LinkedDateInput (used as event picker only here)
  const [reqDisplay, setReqDisplay] = useState("");
  const [reqEventId, setReqEventId] = useState<string | null>(null);
  const [showMask, setShowMask] = useState(Boolean(initial?.mask_id));
  const [showRecurrence, setShowRecurrence] = useState((initial?.recurrence_days?.length ?? 0) > 0);
  const [showDeadline, setShowDeadline] = useState(Boolean(initial?.deadline || initial?.deadline_event_id));
  const [showRequirements, setShowRequirements] = useState(
    (initial?.dependencies.length ?? 0) > 0 || (initial?.dependency_event_ids.length ?? 0) > 0,
  );
  const [showLocation, setShowLocation] = useState(Boolean(initial?.location || initial?.location_lat != null || initial?.location_lon != null));
  const [showNotes, setShowNotes] = useState(Boolean(initial?.notes));
  const [showNumericGoal, setShowNumericGoal] = useState(initial?.target_count != null);
  const [showNonBlocking, setShowNonBlocking] = useState(initial?.allows_overlap ?? false);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addRequirement() {
    if (!reqEventId) return;
    if (!dependencyEventIds.includes(reqEventId)) {
      setDependencyEventIds([...dependencyEventIds, reqEventId]);
    }
    setReqDisplay("");
    setReqEventId(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!title.trim()) { setError("A title is required."); return; }
    if (hasDuration && (!Number.isSafeInteger(parsedDurationMinutes) || parsedDurationMinutes < 5
      || Math.abs(Number(duration) * durationUnit - parsedDurationMinutes) > 0.000001)) {
      setError("Duration must be a whole number of minutes, at least 5 minutes.");
      return;
    }
    if (recurrenceEnabled && recurrenceDays.length === 0) { setError("Select at least one recurrence day."); return; }
    if (recurrenceEnabled && recurrenceEnd < recurrenceStart) { setError("The recurrence end must be on or after its start."); return; }
    if (numericEnabled && targetCount < 1) { setError("The numeric goal must be greater than zero."); return; }
    setSaving(true);
    try {
      await onSave({
        title: title.trim(),
        color: taskColor,
        notes: notes.trim() || null,
        status,
        deadline: deadlineEventId ? null : deadlineIso,
        deadline_event_id: deadlineEventId,
        calendar_id: calendarId,
        location: location.trim() || null,
        location_lat: locationLat,
        location_lon: locationLon,
        allows_overlap: allowsOverlap,
        duration_minutes: hasDuration ? parsedDurationMinutes : null,
        mask_id: maskId || null,
        dependencies,
        dependency_event_ids: dependencyEventIds,
        priority: parseInt(priority) || 0,
        target_count: numericEnabled ? Math.max(1, Math.floor(targetCount)) : null,
        current_count: numericEnabled ? Math.max(0, Math.min(Math.floor(currentCount), Math.floor(targetCount))) : null,
        recurrence_days: recurrenceEnabled ? recurrenceDays : [],
        recurrence_time: recurrenceEnabled ? recurrenceTime : null,
        recurrence_start: recurrenceEnabled ? recurrenceStart : null,
        recurrence_end: recurrenceEnabled ? recurrenceEnd : null,
        recurrence_timezone: recurrenceEnabled ? recurrenceTimezone : null,
      });
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Failed to save.");
    } finally {
      setSaving(false);
    }
  }

  const otherTasks = tasks
    .filter((t) => t.task_id !== initial?.task_id && normalizeSearch(t.title).includes(normalizeSearch(reqDisplay)))
    // Those already required first, then the tasks of the same board.
    .sort((a, b) => Number(!!initial?.dependencies.includes(b.task_id)) - Number(!!initial?.dependencies.includes(a.task_id))
      || Number(!!initial && b.board_id === initial.board_id) - Number(!!initial && a.board_id === initial.board_id)
      || STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
  const hasDuration = duration.trim() !== "";
  const parsedDurationMinutes = Math.round(Number(duration) * durationUnit);
  const estimatedTotalMinutes = parsedDurationMinutes * targetCount;
  const estimatedRemainingMinutes = parsedDurationMinutes * Math.max(0, targetCount - currentCount);

  async function handleDelete() {
    if (!onDelete || saving) return;
    setSaving(true);
    try {
      await onDelete();
      onClose();
    } catch {
      setError("Failed to delete.");
    } finally {
      setSaving(false);
    }
  }

  const form = (
      <form onSubmit={handleSubmit} className="space-y-3">
        {/* Title */}
        <Input autoFocus aria-label="Task title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Task title" />

        {/* Status + Calendar */}
        <div className={`grid gap-2 ${initial ? "grid-cols-2" : "grid-cols-1"}`}>
          {initial && <Select<TaskStatus> className="w-full" showLabel label="Status" value={status} onChange={setStatus}
            options={(["todo", "in_progress", "done", "failed"] as TaskStatus[]).map((value) => ({ value, label: STATUS_LABELS[value], color: STATUS_DOTS[value] }))} />}
          {calendars.length > 0 && <Select className="w-full" showLabel label="Calendar" placeholder="None" value={calendarId} onChange={setCalendarId} onClear={() => setCalendarId(null)}
            options={calendars.map((calendar) => ({ value: calendar.calendar_id, label: calendar.name, color: calendar.color }))} />}
        </div>

        {cardFields}

        <ColorOverridePicker
          value={taskColor}
          defaultColor={calendars.find((calendar) => calendar.calendar_id === calendarId)?.color ?? "#64748b"}
          onChange={setTaskColor}
        />

        {/* Duration + Priority */}
        <div className="grid gap-y-3 sm:grid-cols-2 gap-2">
          <div>
            <label htmlFor="task-duration" className="mb-1.5 block text-xs font-medium text-gray-200">{numericEnabled ? "Duration per unit" : "Duration"}</label>
            <div className="flex gap-1">
              <Input id="task-duration" type="number" placeholder="Not scheduled" min={5 / durationUnit} step="any" value={duration} onChange={(e) => setDuration(e.target.value)} />
              <Select className="w-28 shrink-0" label="Duration unit" value={String(durationUnit)} onChange={(value) => {
                const nextUnit = Number(value);
                if (duration !== "") setDuration(String(Number(duration) * durationUnit / nextUnit));
                setDurationUnit(nextUnit);
              }} options={DURATION_UNITS.map((unit) => ({ value: String(unit.minutes), label: unit.label }))} />
            </div>
            {numericEnabled && hasDuration && (
              <p className="mt-1 text-[10px] leading-tight text-white/40">
                Duration per unit. Estimated total: {estimatedTotalMinutes} min · Remaining: {estimatedRemainingMinutes} min
              </p>
            )}
          </div>
          <div>
            <label htmlFor="task-priority" className="mb-1.5 block text-xs font-medium text-gray-200">Priority (0-10)</label>
            <Input id="task-priority" type="number" min="0" max="10" value={priority} onChange={(e) => setPriority(e.target.value)} />
          </div>
        </div>

        <TaskOptionSection label="a numeric goal" open={showNumericGoal} onToggle={() => {
          setShowNumericGoal((open) => !open);
          if (!showNumericGoal) setNumericEnabled(true);
        }}>
          <div className="space-y-3">
            <Checkbox label="Enable numeric goal" checked={numericEnabled} onChange={(event) => setNumericEnabled(event.target.checked)} />
            {numericEnabled && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-200">Progress</label>
                    <div className="flex items-center rounded-lg border border-white/10 bg-white/5">
                      <button type="button" aria-label="Decrease" onClick={() => setCurrentCount((count) => Math.max(0, count - 1))}
                        className="p-1.5 text-white/40 hover:text-white"><MinusIcon className="h-3.5 w-3.5" /></button>
                      <input type="number" min="0" max={targetCount} value={currentCount}
                        onChange={(event) => setCurrentCount(Math.max(0, Math.min(Number(event.target.value), targetCount)))}
                        className="min-w-0 flex-1 bg-transparent text-center text-xs text-white focus:outline-none" />
                      <button type="button" aria-label="Increase" onClick={() => setCurrentCount((count) => Math.min(targetCount, count + 1))}
                        className="p-1.5 text-white/40 hover:text-white"><PlusIcon className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-gray-200">Goal</label>
                    <input type="number" min="1" value={targetCount} onChange={(event) => {
                      const target = Math.max(1, Number(event.target.value));
                      setTargetCount(target);
                      setCurrentCount((count) => Math.min(count, target));
                    }} className="w-full rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 text-xs text-white focus:outline-none" />
                  </div>
                </div>
                <ProgressBar label="Progress towards the goal" hideLabel size="sm" value={currentCount} max={targetCount} />
              </>
            )}
          </div>
        </TaskOptionSection>

        <TaskOptionSection label="a non-blocking time slot" open={showNonBlocking} onToggle={() => {
          setShowNonBlocking((open) => !open);
          if (!showNonBlocking) setAllowsOverlap(true);
        }}>
          <Checkbox label="Allow overlap" checked={allowsOverlap} onChange={(event) => setAllowsOverlap(event.target.checked)} />
        </TaskOptionSection>

        <TaskOptionSection label="a mask" open={showMask} onToggle={() => setShowMask((open) => !open)}>
          <MaskPicker masks={masks} value={maskId} onChange={setMaskId} />
        </TaskOptionSection>

        <TaskOptionSection label="recurrence" open={showRecurrence} onToggle={() => {
          setShowRecurrence((open) => !open);
          if (!showRecurrence) setRecurrenceEnabled(true);
        }}>
          <div className="space-y-3">
            <Checkbox label="Enable recurrence" checked={recurrenceEnabled} onChange={(event) => setRecurrenceEnabled(event.target.checked)} />
            {recurrenceEnabled && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="grid grid-cols-7 gap-1" role="group" aria-label="Recurrence days">
                  {RECURRENCE_DAYS.map(({ label, day }) => {
                    const selected = recurrenceDays.includes(day);
                    return (
                      <button key={day} type="button" aria-label={DAY_NAMES[day]} aria-pressed={selected}
                        onClick={() => setRecurrenceDays(selected ? recurrenceDays.filter((value) => value !== day) : [...recurrenceDays, day])}
                        className={`h-7 w-7 rounded border text-xs transition-colors ${selected ? "bg-white/20 border-white/60 text-white" : "bg-white/5 border-white/10 text-white/40 hover:text-white/70"}`}>
                        {label}
                      </button>
                    );
                  })}
                </div>
                <button type="button" onClick={() => {
                  setRecurrenceDays([1, 2, 3, 4, 5]);
                  const weekMask = masks.find((mask) => mask.mask_id === "native-week");
                  if (weekMask) { setMaskId(weekMask.mask_id); setShowMask(true); }
                }} className="text-xs text-white/60 hover:text-white transition-colors">
                  Week
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-200">Time</label>
                  <Input type="time" required value={recurrenceTime} onChange={(e) => setRecurrenceTime(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-200">From</label>
                  <Input type="date" required value={recurrenceStart} onChange={(e) => setRecurrenceStart(e.target.value)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-gray-200">To</label>
                  <Input type="date" required min={recurrenceStart} value={recurrenceEnd} onChange={(e) => setRecurrenceEnd(e.target.value)} />
                </div>
              </div>
            </div>
            )}
          </div>
        </TaskOptionSection>

        <TaskOptionSection label="a prerequisite" open={showRequirements} onToggle={() => setShowRequirements((open) => !open)}>
          <label className="mb-1.5 block text-xs font-medium text-gray-200">Prerequisites (optional)</label>
          {/* Add via linked input */}
          <div className="flex gap-1 mb-2">
            <div className="flex-1 relative">
              <LinkedDateInput
                label=""
                placeholder="Search tasks or events"
                value={reqDisplay}
                linkedEventId={reqEventId}
                events={events}
                onChange={setReqDisplay}
                onSelect={(_iso, evId) => { setReqEventId(evId); }}
                onClear={() => { setReqDisplay(""); setReqEventId(null); }}
              />
            </div>
            <button type="button" onClick={addRequirement} disabled={!reqEventId}
              className="self-end mb-0.5 px-2 py-1.5 text-xs rounded-lg bg-white/10 hover:bg-white/20 text-white/60 hover:text-white disabled:opacity-30 transition-all shrink-0">
              <PlusIcon className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Linked event requirements */}
          {dependencyEventIds.length > 0 && (
            <div className="flex flex-col gap-1 mb-1">
              {dependencyEventIds.map((eid) => {
                const ev = events.find(e => e.event_id === eid);
                return (
                  <div key={eid} className="flex items-center gap-2 px-2 py-1 rounded-lg bg-purple-500/10 border border-purple-500/20 text-xs">
                    <span className="text-purple-300">📅</span>
                    <span className="flex-1 text-white/70 truncate">{ev?.title ?? eid}</span>
                    <span className="text-white/30 shrink-0">{ev ? new Date(ev.start_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : ""}</span>
                    <button type="button" onClick={() => setDependencyEventIds(dependencyEventIds.filter(id => id !== eid))}
                      className="text-white/30 hover:text-red-400 transition-colors shrink-0">
                      <XMarkIcon className="h-3 w-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Task requirements */}
          {otherTasks.length > 0 ? (
            <ScrollArea label="Prerequisite tasks" className="max-h-40 rounded-lg border border-white/10"
              contentClassName="flex flex-col gap-1 p-2">
              {otherTasks.map((t) => {
                const checked = dependencies.includes(t.task_id);
                return (
                  <label key={t.task_id} className="flex items-center gap-2 cursor-pointer py-0.5">
                    <input type="checkbox" checked={checked}
                      onChange={() => setDependencies(checked ? dependencies.filter((d) => d !== t.task_id) : [...dependencies, t.task_id])}
                      className="accent-white" />
                    <span className="text-xs text-gray-200 truncate flex-1">{t.title}</span>
                    <Pill tone={t.status === "done" ? "emerald" : t.status === "in_progress" ? "sky" : t.status === "failed" ? "rose" : "gray"}>{STATUS_LABELS[t.status]}</Pill>
                  </label>
                );
              })}
            </ScrollArea>
          ) : <p className="text-xs text-white/30">No tasks found</p>}
        </TaskOptionSection>

        <TaskOptionSection label="a deadline" open={showDeadline} onToggle={() => setShowDeadline((open) => !open)}>
          <LinkedDateInput
            label="Deadline"
            value={deadlineDisplay}
            linkedEventId={deadlineEventId}
            events={events}
            onChange={setDeadlineDisplay}
            onSelect={(iso, evId) => { setDeadlineIso(iso); setDeadlineEventId(evId); }}
            onClear={() => { setDeadlineIso(null); setDeadlineEventId(null); }}
          />
        </TaskOptionSection>

        <TaskOptionSection label="a location" open={showLocation} onToggle={() => setShowLocation((open) => !open)}>
          <LocationInput value={location}
            onChange={(v) => { setLocation(v); setLocationLat(null); setLocationLon(null); }}
            onSelect={(r) => { setLocationLat(r.lat); setLocationLon(r.lon); }} />
        </TaskOptionSection>

        <TaskOptionSection label="notes" open={showNotes} onToggle={() => setShowNotes((open) => !open)}>
        <div className="flex items-start gap-2">
          <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
            className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/30 resize-none"
            placeholder="Notes (optional)" />
        </div>
        </TaskOptionSection>

        {error && <p className="text-xs text-red-400">{error}</p>}

        <ModalActions onClose={onClose} onDelete={onDelete ? handleDelete : undefined} saving={saving} />
      </form>
  );

  return (
    <aside aria-label={initial ? "Edit task" : "New task"}
      onKeyDown={(event) => { if (event.key === "Escape" && !saving) { event.stopPropagation(); onClose(); } }}
      className="absolute inset-y-0 right-0 z-20 flex w-[90%] max-w-lg flex-col border-l border-white/10 bg-black shadow-2xl lg:static lg:z-auto lg:w-[520px] lg:max-w-none lg:shadow-none">
      <ScrollArea label={initial ? "Edit task form" : "New task form"}
        className="min-h-0 flex-1"
        contentClassName="p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-white">
            {initial ? "Edit task" : "New task"}
          </h2>
          {onOpenCard && <button type="button" onClick={onOpenCard} className="ml-auto mr-3 text-xs text-gray-400 underline hover:text-white">Open in Tasks</button>}
<Button variant="secondary" onClick={onClose} disabled={saving} aria-label="Close" title="Close — Escape" aria-keyshortcuts="Escape"><XMarkIcon className="h-4 w-4" /></Button>
        </div>

        {form}
        {children}
      </ScrollArea>
    </aside>
  );
}
