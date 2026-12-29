import { useEffect, useState, useCallback, useRef } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  XMarkIcon,
  CalendarDaysIcon,
  MapPinIcon,
  Bars3BottomLeftIcon,
  PencilIcon,
  TrashIcon,
  AdjustmentsHorizontalIcon,
  ArrowPathIcon,
  ArrowTopRightOnSquareIcon,
} from "@heroicons/react/24/outline";
import { useNavigate, useSearchParams } from "react-router-dom";
import { fetchGraphEventSources, fetchGraphOutputRows, removeGraphRecord, resetGraphRecord, saveGraphRecord, type GraphEventSource } from "../../api/graphs";
import { graphCalendar, graphCalendarKey, graphEventKey, graphRowsToEvents, isGraphEvent } from "./graph-calendars";
import { CheckCircleIcon as CheckCircleSolidIcon } from "@heroicons/react/24/solid";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { useAppHeader } from "../../components/Header/appHeader";
import TaskForm, { type TaskFields } from "../../components/planning/TaskForm";
import { ColorOverridePicker, LocationInput, ModalActions } from "../../components/planning/fields";
import { DAY_NAMES, PRESET_COLORS, RECURRENCE_DAYS, withMaskNames } from "../../components/planning/constants";
import PlanningSearch from "./PlanningSearch";
import type { SearchResult } from "./search";
import { expandRecurringEvents } from "./recurrence";
import { taskPlacements } from "../../components/planning/slots";
import { toLocalDateStr } from "../../components/planning/text";
import ShortcutKey from "../../ui/ShortcutKey";
import SegmentedControl from "../../ui/SegmentedControl";
import Button from "../../ui/Button";
import Skeleton from "../../ui/Skeleton";
import ScrollArea from "../../ui/ScrollArea";
import { clipToDay, DAY_HEIGHT, itemBox, PX_PER_HOUR, timeToY } from "./time-grid";
import { revealInScrollArea } from "../../ui/scrollArea";
import { DateTitlePicker } from "../../ui/DatePicker";
import { parseLocal } from "../../ui/dateRange";
import type { FilePickerItem, FilePickerProps } from "../../ui/FilePicker";
import LoadingView from "../../ui/LoadingView";
import { app } from "./app";
import { LuWorkflow } from "react-icons/lu";
import {
  fetchCalendars,
  fetchEvents,
  createCalendar,
  updateCalendar,
  deleteCalendar,
  createEvent,
  updateEvent,
  deleteEvent,
  fetchTasks,
  updateTask,
  deleteTask,
  fetchMasks,
  createMask,
  updateMask,
  deleteMask,
  fetchGhostPlacements,
  type Calendar,
  type CalendarEvent,
  type Task,
  type Mask,
  type MaskSlot,
  type MaskDateRange,
  type GhostPlacement,
  fetchTags,
  createTag,
  updateTag,
  deleteTag,
  type CalendarTag,
} from "../../api/calendar";
import { environmentStorage } from "../../core/environments/storage";
import { useEnvironments } from "../../core/environments/context";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const SHOWN_GRAPHS_KEY = "planning_shown_graphs";
const HIDDEN_CALENDARS_KEY = "planning_hidden_calendars";
const SHOW_SUGGESTIONS_KEY = "planning_show_suggestions";
type GraphCalendarState = { status: "loading" | "ok" | "error"; events?: CalendarEvent[]; overridden?: Set<string>; error?: string };

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function toLocalDatetimeStr(date: Date): string {
  const d = toLocalDateStr(date);
  const h = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${d}T${h}:${min}`;
}

function startOfDay(isoStr: string): string {
  return isoStr.slice(0, 10);
}

function getMonthGrid(year: number, month: number): Date[] {
  // month is 0-indexed
  const first = new Date(year, month, 1);
  // Monday-first: 0=Mon … 6=Sun
  const startDow = (first.getDay() + 6) % 7;
  const days: Date[] = [];
  // Fill leading days from previous month
  for (let i = startDow - 1; i >= 0; i--) {
    days.push(new Date(year, month, -i));
  }
  // Current month
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= daysInMonth; d++) {
    days.push(new Date(year, month, d));
  }
  // Fill trailing to complete the grid (6 rows × 7 cols = 42)
  while (days.length < 42) {
    days.push(new Date(year, month + 1, days.length - startDow - daysInMonth + 1));
  }
  return days;
}

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

function formatTime(isoStr: string): string {
  const d = new Date(isoStr);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** The local day an event starts on; all-day events are stored as plain dates in UTC. */
function eventDay(event: CalendarEvent): Date {
  return (event.all_day ? parseLocal(event.start_at.slice(0, 10)) : null) ?? new Date(event.start_at);
}

function formatDateDisplay(isoStr: string): string {
  const d = new Date(isoStr);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

type CalendarView = "day" | "week" | "month";

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HOURS = Array.from({ length: 24 }, (_, i) => i);

function getWeekDays(anchor: Date): Date[] {
  const dow = (anchor.getDay() + 6) % 7;
  const mon = new Date(anchor);
  mon.setDate(anchor.getDate() - dow);
  mon.setHours(0, 0, 0, 0);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(mon);
    d.setDate(mon.getDate() + i);
    return d;
  });
}

function assignTimeColumns<T extends { start: string; end: string }>(items: T[]): Array<T & { column: number; columnCount: number }> {
  const minimumDurationMs = 20 / PX_PER_HOUR * 60 * 60 * 1000;
  const visualEnd = (item: T) => Math.max(
    new Date(item.end).getTime(),
    new Date(item.start).getTime() + minimumDurationMs,
  );
  const sorted = [...items].sort((left, right) => {
    const startDelta = new Date(left.start).getTime() - new Date(right.start).getTime();
    return startDelta || visualEnd(left) - visualEnd(right);
  });
  const result: Array<T & { column: number; columnCount: number }> = [];
  let group: T[] = [];
  let groupEnd = Number.NEGATIVE_INFINITY;

  function flushGroup() {
    if (group.length === 0) return;
    const columnEnds: number[] = [];
    const placements = group.map((item) => {
      const start = new Date(item.start).getTime();
      const end = visualEnd(item);
      let column = columnEnds.findIndex((columnEnd) => columnEnd <= start);
      if (column === -1) column = columnEnds.length;
      columnEnds[column] = end;
      return { item, column };
    });
    const columnCount = columnEnds.length;
    result.push(...placements.map(({ item, column }) => ({ ...item, column, columnCount })));
    group = [];
    groupEnd = Number.NEGATIVE_INFINITY;
  }

  for (const item of sorted) {
    const start = new Date(item.start).getTime();
    const end = visualEnd(item);
    if (group.length > 0 && start >= groupEnd) flushGroup();
    group.push(item);
    groupEnd = Math.max(groupEnd, end);
  }
  flushGroup();
  return result;
}

function formatViewTitle(view: CalendarView, viewDate: Date): string {
  if (view === "day") {
    return `${DAY_NAMES[viewDate.getDay()]} ${viewDate.getDate()} ${MONTHS[viewDate.getMonth()]} ${viewDate.getFullYear()}`;
  }
  if (view === "week") {
    const days = getWeekDays(viewDate);
    const s = days[0];
    const e = days[6];
    if (s.getMonth() === e.getMonth()) {
      return `${s.getDate()} – ${e.getDate()} ${MONTHS[s.getMonth()]} ${s.getFullYear()}`;
    }
    if (s.getFullYear() === e.getFullYear()) {
      return `${s.getDate()} ${MONTHS_SHORT[s.getMonth()]} – ${e.getDate()} ${MONTHS_SHORT[e.getMonth()]} ${s.getFullYear()}`;
    }
    return `${s.getDate()} ${MONTHS_SHORT[s.getMonth()]} ${s.getFullYear()} – ${e.getDate()} ${MONTHS_SHORT[e.getMonth()]} ${e.getFullYear()}`;
  }
  return `${MONTHS[viewDate.getMonth()]} ${viewDate.getFullYear()}`;
}

// ─── Modal backdrop ───────────────────────────────────────────────────────────

function Backdrop({ children, onClose, busy = false }: {
  children: React.ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const [previousFocus] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null);

  useEffect(() => {
    if (!modalRef.current?.contains(document.activeElement)) modalRef.current?.focus();
    return () => previousFocus?.focus();
  }, [previousFocus]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const modal = modalRef.current;
      if (!modal) return;
      const target = event.target instanceof Element ? event.target : null;

      if (event.key === "Tab") {
        const focusable = Array.from(modal.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex="0"]',
        )).filter((element) => element.getClientRects().length > 0);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first) {
          event.preventDefault();
          modal.focus();
        } else if (event.shiftKey && (document.activeElement === first || document.activeElement === modal)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === modal)) {
          event.preventDefault();
          first.focus();
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        if (!busy && !event.repeat) onClose();
        return;
      }

      if (event.key === "Backspace") {
        if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"]')) return;
        const deleteButton = modal.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Backspace"]');
        if (!deleteButton) return;
        event.preventDefault();
        if (!busy && !event.repeat && !deleteButton.disabled) deleteButton.click();
      } else if (event.key === "Enter") {
        if (event.shiftKey || target?.closest('textarea, select, button, a, [contenteditable]:not([contenteditable="false"])')) return;
        const saveButton = modal.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Enter"]');
        if (!saveButton) return;
        event.preventDefault();
        if (!busy && !event.repeat && !saveButton.disabled) saveButton.form?.requestSubmit(saveButton);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [busy, onClose]);

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-label="Planning form"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      {children}
    </div>
  );
}

// ─── Calendar form modal ──────────────────────────────────────────────────────

type CalendarFormProps = {
  initial?: Pick<Calendar, "name" | "color"> & { description?: string | null };
  kind?: "calendar" | "tag";
  onSave: (name: string, color: string, description: string) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
};

function CalendarFormModal({ initial, kind = "calendar", onSave, onDelete, onClose }: CalendarFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [color, setColor] = useState(initial?.color ?? PRESET_COLORS[0]);
  const [description, setDescription] = useState(initial?.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!name.trim()) { setError("A name is required."); return; }
    setSaving(true);
    try {
      await onSave(name.trim(), color, description.trim());
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Failed to save.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!onDelete || saving) return;
    setSaving(true);
    try {
      await onDelete();
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Failed to delete.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Backdrop onClose={onClose} busy={saving}>
      <div className="bg-black border border-white/10 rounded-xl shadow-2xl w-full max-w-sm p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-white font-semibold text-sm">
            {initial ? `Edit ${kind}` : `New ${kind}`}
          </h2>
          <button onClick={onClose} disabled={saving} aria-label="Close" title="Close — Escape" aria-keyshortcuts="Escape"
            className="text-white/40 hover:text-white transition-colors disabled:opacity-50">
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="planning-item-name" className="block text-xs text-white/50 mb-1">Name</label>
            <input
              id="planning-item-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
              placeholder={kind === "tag" ? "Tag name" : "Personal, Work…"}
            />
          </div>

          <div>
            <label className="block text-xs text-white/50 mb-2">Color</label>
            <div className="flex flex-wrap gap-2">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Color ${c}`}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                  className="h-6 w-6 rounded-full border-2 transition-all"
                  style={{
                    backgroundColor: c,
                    borderColor: color === c ? "white" : "transparent",
                  }}
                />
              ))}
            </div>
          </div>

          {kind === "calendar" && <div>
            <label className="block text-xs text-white/50 mb-1">Description (optional)</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
              placeholder="Description…"
            />
          </div>}

          {kind === "tag" && initial && (
            <p className="text-xs text-white/40">Deleting this tag removes it from events, without deleting the events.</p>
          )}

          {error && <p className="text-xs text-red-400">{error}</p>}

          <ModalActions onClose={onClose} onDelete={onDelete ? handleDelete : undefined} saving={saving} />
        </form>
      </div>
    </Backdrop>
  );
}

// ─── Event form modal ─────────────────────────────────────────────────────────

type EventFormProps = {
  initial?: CalendarEvent;
  defaultDate?: Date;
  calendars: Calendar[];
  tags: CalendarTag[];
  defaultCalendarId?: string;
  onSave: (data: {
    calendar_id: string;
    tag_ids: string[];
    color: string | null;
    title: string;
    description: string;
    location: string;
    location_lat: number | null;
    location_lon: number | null;
    all_day: boolean;
    allows_overlap: boolean;
    start_at: string;
    end_at: string;
    recurrence_days: number[];
    recurrence_start: string | null;
    recurrence_end: string | null;
    recurrence_timezone: string | null;
  }) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
  /** An event of an editable live graph calendar: tags, recurrence and the overlap setting do not apply there. */
  live?: boolean;
};

function EventFormModal({
  initial,
  defaultDate,
  calendars,
  tags,
  defaultCalendarId,
  onSave,
  onDelete,
  onClose,
  live = false,
}: EventFormProps) {
  const base = defaultDate ?? new Date();
  const baseDate = toLocalDateStr(base);
  const defaultStart = toLocalDatetimeStr(new Date(base.getFullYear(), base.getMonth(), base.getDate(), 9, 0));
  const defaultEnd = toLocalDatetimeStr(new Date(base.getFullYear(), base.getMonth(), base.getDate(), 10, 0));

  const [title, setTitle] = useState(initial?.title ?? "");
  const [calendarId, setCalendarId] = useState(
    initial?.calendar_id ?? defaultCalendarId ?? calendars[0]?.calendar_id ?? ""
  );
  const [eventColor, setEventColor] = useState<string | null>(initial?.color ?? null);
  const [tagIds, setTagIds] = useState<string[]>(initial?.tag_ids ?? []);
  const [allDay, setAllDay] = useState(initial?.all_day ?? false);
  const [allowsOverlap, setAllowsOverlap] = useState(initial?.allows_overlap ?? false);
  const [startAt, setStartAt] = useState(
    initial ? (initial.all_day ? startOfDay(initial.start_at) : toLocalDatetimeStr(new Date(initial.start_at))) : (allDay ? baseDate : defaultStart)
  );
  const [endAt, setEndAt] = useState(
    initial ? (initial.all_day ? startOfDay(initial.end_at) : toLocalDatetimeStr(new Date(initial.end_at))) : (allDay ? baseDate : defaultEnd)
  );
  // Duration mode: when true, show a duration input that drives endAt
  const [durationMode, setDurationMode] = useState(false);
  const [durationMin, setDurationMin] = useState(() => {
    if (initial && !initial.all_day) {
      return Math.max(15, Math.round((new Date(initial.end_at).getTime() - new Date(initial.start_at).getTime()) / 60000));
    }
    return 60;
  });
  const [location, setLocation] = useState(initial?.location ?? "");
  const [locationLat, setLocationLat] = useState<number | null>(initial?.location_lat ?? null);
  const [locationLon, setLocationLon] = useState<number | null>(initial?.location_lon ?? null);
  const [description, setDescription] = useState(initial?.description ?? "");
  const defaultRecurrenceEnd = new Date(base);
  defaultRecurrenceEnd.setDate(defaultRecurrenceEnd.getDate() + 28);
  const [recurrenceEnabled, setRecurrenceEnabled] = useState((initial?.recurrence_days.length ?? 0) > 0);
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>(initial?.recurrence_days ?? []);
  const [recurrenceStart, setRecurrenceStart] = useState(initial?.recurrence_start ?? baseDate);
  const [recurrenceEnd, setRecurrenceEnd] = useState(initial?.recurrence_end ?? toLocalDateStr(defaultRecurrenceEnd));
  const recurrenceTimezone = initial?.recurrence_timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep endAt in sync when duration mode is active and startAt changes
  function computedEndAt(): string {
    if (allDay || !durationMode) return endAt;
    try {
      const s = new Date(startAt);
      if (isNaN(s.getTime())) return endAt;
      return toLocalDatetimeStr(new Date(s.getTime() + durationMin * 60000));
    } catch {
      return endAt;
    }
  }

  function handleStartChange(val: string) {
    setStartAt(val);
    if (!allDay && durationMode) {
      try {
        const s = new Date(val);
        if (!isNaN(s.getTime())) setEndAt(toLocalDatetimeStr(new Date(s.getTime() + durationMin * 60000)));
      } catch { /* ignore */ }
    }
  }

  function handleDurationChange(val: string) {
    const mins = Math.max(5, parseInt(val) || 15);
    setDurationMin(mins);
    try {
      const s = new Date(startAt);
      if (!isNaN(s.getTime())) setEndAt(toLocalDatetimeStr(new Date(s.getTime() + mins * 60000)));
    } catch { /* ignore */ }
  }

  function handleEndChange(val: string) {
    setEndAt(val);
    try {
      const s = new Date(startAt);
      const e = new Date(val);
      if (!isNaN(s.getTime()) && !isNaN(e.getTime()) && e > s) {
        setDurationMin(Math.round((e.getTime() - s.getTime()) / 60000));
      }
    } catch { /* ignore */ }
  }

  function toggleAllDay(checked: boolean) {
    setAllDay(checked);
    if (checked) {
      setStartAt(startAt.slice(0, 10));
      setEndAt(endAt.slice(0, 10));
    } else {
      setStartAt(`${startAt.slice(0, 10)}T09:00`);
      setEndAt(`${endAt.slice(0, 10)}T10:00`);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (!title.trim()) { setError("A title is required."); return; }
    if (!calendarId) { setError("Select a calendar."); return; }
    if (recurrenceEnabled && recurrenceDays.length === 0) { setError("Select at least one recurrence day."); return; }
    if (recurrenceEnabled && recurrenceEnd < recurrenceStart) { setError("The recurrence end must be on or after its start."); return; }
    setSaving(true);
    try {
      const effectiveEnd = durationMode && !allDay ? computedEndAt() : endAt;
      const start = allDay ? `${startAt.slice(0, 10)}T00:00:00.000Z` : new Date(startAt).toISOString();
      // For all-day: use same date as start, end at 23:59 local = store as local date sentinel
      const end = allDay ? `${startAt.slice(0, 10)}T23:59:59.000Z` : new Date(effectiveEnd).toISOString();
      await onSave({
        calendar_id: calendarId,
        tag_ids: tagIds,
        color: eventColor,
        title: title.trim(),
        description: description.trim(),
        location: location.trim(),
        location_lat: locationLat,
        location_lon: locationLon,
        all_day: allDay,
        allows_overlap: allowsOverlap,
        start_at: start,
        end_at: end,
        recurrence_days: recurrenceEnabled ? recurrenceDays : [],
        recurrence_start: recurrenceEnabled ? recurrenceStart : null,
        recurrence_end: recurrenceEnabled ? recurrenceEnd : null,
        recurrence_timezone: recurrenceEnabled ? recurrenceTimezone : null,
      });
      onClose();
    } catch {
      setError("Failed to save.");
    } finally {
      setSaving(false);
    }
  }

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

  return (
    <aside aria-label={initial ? "Edit event" : "New event"}
      onKeyDown={(event) => { if (event.key === "Escape" && !saving) { event.stopPropagation(); onClose(); } }}
      className="absolute inset-y-0 right-0 z-20 flex w-[90%] max-w-md flex-col border-l border-white/10 bg-zinc-950 shadow-2xl lg:static lg:z-auto lg:w-[420px] lg:max-w-none lg:shadow-none">
      <ScrollArea label={initial ? "Edit event form" : "New event form"}
        className="min-h-0 flex-1" contentClassName="p-5">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-white font-semibold text-sm">
            {initial ? "Edit event" : "New event"}
          </h2>
          <button onClick={onClose} disabled={saving} aria-label="Close" title="Close — Escape" aria-keyshortcuts="Escape"
            className="text-white/40 hover:text-white transition-colors disabled:opacity-50">
            <XMarkIcon className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Title */}
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-sky-500/60"
            placeholder="Event title"
          />

          {/* Calendar selector */}
          <div className="flex items-center gap-2">
            <CalendarDaysIcon className="h-4 w-4 text-white/40 shrink-0" />
            <select
              value={calendarId}
              onChange={(e) => setCalendarId(e.target.value)}
              className="flex-1 bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-sm text-white focus:outline-none focus:border-white/30 appearance-none"
            >
              {calendars.map((cal) => (
                <option key={cal.calendar_id} value={cal.calendar_id} style={{ background: "#171717" }}>
                  {cal.name}
                </option>
              ))}
            </select>
          </div>

          <ColorOverridePicker
            value={eventColor}
            defaultColor={calendars.find((calendar) => calendar.calendar_id === calendarId)?.color ?? "#64748b"}
            onChange={setEventColor}
          />

          {!live && <fieldset>
            <legend className="mb-1.5 text-xs text-white/50">Tags</legend>
            {tags.length === 0 ? (
              <p className="text-xs text-white/30">Create tags from the Tags sidebar tab.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tags.map((tag) => (
                  <label key={tag.tag_id} className="flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 px-2 py-1 text-xs text-white/70">
                    <input type="checkbox" checked={tagIds.includes(tag.tag_id)}
                      onChange={(event) => setTagIds((previous) => event.target.checked
                        ? [...previous, tag.tag_id] : previous.filter((id) => id !== tag.tag_id))}
                      className="accent-white" />
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                    <span className="truncate">{tag.name}</span>
                  </label>
                ))}
              </div>
            )}
          </fieldset>}

          {/* All day toggle */}
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <div
              className={`relative w-8 h-4 rounded-full transition-colors ${allDay ? "bg-white/80" : "bg-white/10"}`}
              onClick={() => toggleAllDay(!allDay)}
            >
              <div className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${allDay ? "translate-x-4" : "translate-x-0.5"}`} />
            </div>
            <span className="text-xs text-white/60">All day</span>
          </label>

          {!live && <label className="flex items-center gap-2 cursor-pointer select-none">
            <input type="checkbox" checked={allowsOverlap} onChange={(event) => setAllowsOverlap(event.target.checked)}
              className="h-3.5 w-3.5 accent-white" />
            <span className="text-xs text-white/60">Non-blocking time slot</span>
          </label>}

          {/* Date/time + duration toggle */}
          {!allDay && (
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs text-white/40">Timing</span>
              <div className="flex items-center gap-1 border border-white/10 rounded overflow-hidden text-[10px]">
                <button type="button" onClick={() => setDurationMode(false)}
                  className={`px-2 py-0.5 transition-colors ${!durationMode ? "bg-white/10 text-white" : "text-white/30 hover:text-white/60"}`}>
                  End date
                </button>
                <button type="button" onClick={() => setDurationMode(true)}
                  className={`px-2 py-0.5 transition-colors ${durationMode ? "bg-white/10 text-white" : "text-white/30 hover:text-white/60"}`}>
                  Duration
                </button>
              </div>
            </div>
          )}

          <div className={`grid gap-2 ${allDay ? "grid-cols-1" : "grid-cols-2"}`}>
            <div>
              <label className="block text-xs text-white/40 mb-1">Start</label>
              <input
                type={allDay ? "date" : "datetime-local"}
                value={startAt}
                onChange={(e) => handleStartChange(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-white/30 [color-scheme:dark]"
              />
            </div>
            {!allDay && durationMode ? (
              <div>
                <label className="block text-xs text-white/40 mb-1">Duration (min)</label>
                <input
                  type="number" min="5" step="5"
                  value={durationMin}
                  onChange={(e) => handleDurationChange(e.target.value)}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none [color-scheme:dark]"
                />
                <p className="text-[10px] text-white/25 mt-0.5">→ ends {computedEndAt().slice(11, 16)}</p>
              </div>
            ) : (
              <div>
                <label className="block text-xs text-white/40 mb-1">End</label>
                <input
                  type={allDay ? "date" : "datetime-local"}
                  value={endAt}
                  onChange={(e) => handleEndChange(e.target.value)}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-white/30 [color-scheme:dark]"
                />
              </div>
            )}
          </div>

          {!live && <div className="border-t border-white/10 pt-3 space-y-3">
            <label className="flex items-center gap-2 text-xs text-white/70 cursor-pointer">
              <input type="checkbox" checked={recurrenceEnabled} onChange={(event) => setRecurrenceEnabled(event.target.checked)}
                className="h-3.5 w-3.5 accent-white" />
              Repeat this event
            </label>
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
                  <button type="button" onClick={() => setRecurrenceDays([1, 2, 3, 4, 5])}
                    className="text-xs text-white/60 hover:text-white transition-colors">
                    Week
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs text-white/40 mb-1">From</label>
                    <input type="date" required value={recurrenceStart} onChange={(event) => setRecurrenceStart(event.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none [color-scheme:dark]" />
                  </div>
                  <div>
                    <label className="block text-xs text-white/40 mb-1">To</label>
                    <input type="date" required min={recurrenceStart} value={recurrenceEnd} onChange={(event) => setRecurrenceEnd(event.target.value)}
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none [color-scheme:dark]" />
                  </div>
                </div>
              </div>
            )}
          </div>}

          {/* Location */}
          <div className="flex items-start gap-0">
            <LocationInput
              value={location}
              onChange={(v) => {
                setLocation(v);
                setLocationLat(null);
                setLocationLon(null);
              }}
              onSelect={(r) => {
                setLocationLat(r.lat);
                setLocationLon(r.lon);
              }}
            />
          </div>

          {/* Description */}
          <div className="flex items-start gap-2">
            <Bars3BottomLeftIcon className="h-4 w-4 text-white/40 mt-2 shrink-0" />
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/30 resize-none"
              placeholder="Description (optional)"
            />
          </div>

          {error && <p className="text-xs text-red-400">{error}</p>}

          <ModalActions onClose={onClose} onDelete={onDelete ? handleDelete : undefined} saving={saving} />
        </form>
      </ScrollArea>
    </aside>
  );
}

// ─── Mini map (static OSM tiles) ──────────────────────────────────────────────

function MiniMap({ lat, lon }: { lat: number; lon: number }) {
  const zoom = 15;
  // Convert lat/lon to tile coords
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);

  // We show a 3×3 grid of tiles centred on the target tile
  const tiles: { tx: number; ty: number; col: number; row: number }[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      tiles.push({ tx: x + dc, ty: y + dr, col: dc + 1, row: dr + 1 });
    }
  }

  // Pixel offset of the exact point within the center tile (tile is 256px)
  const tileSize = 256;
  const latFrac = (lat * Math.PI) / 180;
  const pixX = ((lon + 180) / 360) * n * tileSize - x * tileSize;
  const pixY = ((1 - Math.log(Math.tan(latFrac) + 1 / Math.cos(latFrac)) / Math.PI) / 2) * n * tileSize - y * tileSize;
  // In the 3×3 grid the center tile starts at (tileSize, tileSize)
  const pinX = tileSize + pixX;
  const pinY = tileSize + pixY;

  return (
    <div className="relative w-full h-full overflow-hidden bg-neutral-800">
      {/* 3×3 tile mosaic */}
      <div
        className="absolute"
        style={{
          width: tileSize * 3,
          height: tileSize * 3,
          left: "50%",
          top: "50%",
          transform: `translate(${-(pinX)}px, ${-(pinY)}px)`,
        }}
      >
        {tiles.map(({ tx, ty, col, row }) => (
          <img
            key={`${col}-${row}`}
            src={`https://tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`}
            alt=""
            width={tileSize}
            height={tileSize}
            className="absolute"
            style={{ left: col * tileSize, top: row * tileSize }}
            draggable={false}
          />
        ))}
        {/* Pin marker */}
        <div
          className="absolute z-10 flex flex-col items-center"
          style={{ left: pinX, top: pinY, transform: "translate(-50%, -100%)" }}
        >
          <div className="w-4 h-4 rounded-full bg-red-500 border-2 border-white shadow-lg" />
          <div className="w-0.5 h-2 bg-red-500" />
        </div>
      </div>
      {/* OSM attribution */}
      <a
        href="https://www.openstreetmap.org"
        target="_blank"
        rel="noreferrer"
        className="absolute bottom-0 right-0 text-[9px] text-black/50 bg-white/70 px-1"
        onClick={(e) => e.stopPropagation()}
      >
        © OpenStreetMap
      </a>
    </div>
  );
}

// ─── Event detail popover ─────────────────────────────────────────────────────

type EventDetailProps = {
  event: CalendarEvent;
  tags: CalendarTag[];
  calendar: Calendar | undefined;
  anchorRef: React.RefObject<HTMLElement | null>;
  onEdit: () => void;
  onDelete: () => Promise<void>;
  onClose: () => void;
  /** Set for events computed by a graph: a link to the graph. */
  onOpenGraph?: () => void;
  /** The event was generated from a task: opens its card. */
  onOpenCard?: () => void;
  /** A read-only graph event: no edit or delete. */
  readOnly?: boolean;
  /** Set for a graph event edited locally: drops those edits. */
  onRevert?: () => void;
};

function EventDetail({ event, tags, calendar, anchorRef, onEdit, onDelete, onClose, onOpenGraph, onOpenCard, readOnly = false, onRevert }: EventDetailProps) {
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: 0, left: 0 });

  useEffect(() => {
    const anchor = anchorRef.current;
    const pop = popRef.current;
    if (!anchor || !pop) return;
    const rect = anchor.getBoundingClientRect();
    const popW = 280;
    const popH = pop.offsetHeight || 200;
    let left = rect.right + 8;
    let top = rect.top;
    if (left + popW > window.innerWidth - 8) left = rect.left - popW - 8;
    if (top + popH > window.innerHeight - 8) top = window.innerHeight - popH - 8;
    if (top < 8) top = 8;
    setPos({ top, left });
  }, [anchorRef]);

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (popRef.current && !popRef.current.contains(e.target as Node) &&
        anchorRef.current && !anchorRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [anchorRef, onClose]);

  const dateStr = event.all_day
    ? formatDateDisplay(event.start_at)
    : `${formatDateDisplay(event.start_at)} · ${formatTime(event.start_at)} – ${formatTime(event.end_at)}`;

  return (
    <div
      ref={popRef}
      className="fixed z-50 w-[280px] bg-neutral-900 border border-white/10 rounded-xl shadow-2xl p-4"
      style={{ top: pos.top, left: pos.left }}
    >
      <div className="flex items-start justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2.5 w-2.5 rounded-full shrink-0"
            style={{ backgroundColor: event.color ?? calendar?.color ?? "#64748b" }}
          />
          <span className="text-white font-medium text-sm truncate">{event.title}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onRevert && (
            <button type="button" onClick={onRevert} aria-label="Revert to graph" title="Drops your local changes and shows this event as the graph produces it"
              className="text-white/40 hover:text-white transition-colors p-0.5">
              <ArrowPathIcon className="h-3.5 w-3.5" />
            </button>
          )}
          {onOpenGraph && (
            <button type="button" onClick={onOpenGraph} aria-label="Open in Graph" title="Computed live by a graph: open it"
              className="text-white/40 hover:text-white transition-colors p-0.5">
              <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
            </button>
          )}
          {onOpenCard && (
            <button type="button" onClick={onOpenCard} aria-label="Open in Tasks" title="Generated from a task: open it"
              className="text-white/40 hover:text-white transition-colors p-0.5">
              <ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" />
            </button>
          )}
          {!readOnly && (<>
            <button onClick={onEdit} className="text-white/40 hover:text-white transition-colors p-0.5">
              <PencilIcon className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => { void onDelete(); }} className="text-white/40 hover:text-red-400 transition-colors p-0.5">
              <TrashIcon className="h-3.5 w-3.5" />
            </button>
          </>)}
          <button onClick={onClose} className="text-white/40 hover:text-white transition-colors p-0.5">
            <XMarkIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="space-y-1.5 text-xs text-white/60">
        <div className="flex flex-wrap gap-1">
          {tags.filter((tag) => event.tag_ids.includes(tag.tag_id)).map((tag) => (
            <span key={tag.tag_id} className="flex max-w-full items-center gap-1 rounded border border-white/10 px-1.5 py-0.5">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
              <span className="truncate">{tag.name}</span>
            </span>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <CalendarDaysIcon className="h-3.5 w-3.5 shrink-0" />
          <span>{dateStr}</span>
        </div>
        {calendar && (
          <div className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full shrink-0"
              style={{ backgroundColor: calendar.color }}
            />
            <span>{calendar.name}</span>
            {readOnly && <span className="text-white/35">· read-only</span>}
            {onRevert && <span className="text-white/35">· edited locally</span>}
          </div>
        )}
        {event.location && (
          <div className="flex items-center gap-1.5">
            <MapPinIcon className="h-3.5 w-3.5 shrink-0" />
            <span>{event.location}</span>
          </div>
        )}
        {event.location_lat != null && event.location_lon != null && (
          <div className="mt-2 rounded-lg overflow-hidden border border-white/10 relative h-32">
            <MiniMap lat={event.location_lat} lon={event.location_lon} />
          </div>
        )}
        {event.description && (
          <div className="flex items-start gap-1.5 mt-2">
            <Bars3BottomLeftIcon className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span className="whitespace-pre-wrap">{event.description}</span>
          </div>
        )}
        {event.allows_overlap && (
          <div className="flex items-center gap-1.5 text-white/45">
            <span className="h-2 w-2 rounded-full border border-dashed border-white/60" />
            <span>Non-blocking</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Time grid view (Day / Week) ────────────────────────────────────────────

type TimeGridProps = {
  days: Date[];
  visibleEvents: CalendarEvent[];
  calendarMap: Record<string, Calendar>;
  today: Date;
  onClickSlot: (date: Date) => void;
  onClickEvent: (ev: CalendarEvent, anchor: HTMLElement) => void;
  onEditEvent: (event: CalendarEvent) => void;
};


// ─── Time grid view extended with ghosts & deadlines ─────────────────────────

type TimeGridWithGhostsProps = TimeGridProps & {
  ghosts: GhostPlacement[];
  tasks: Task[];
  completedTasks: Task[];
  onClickTask: (task: Task) => void;
  allEvents: CalendarEvent[];
};

function TimeGridViewWithGhosts({ days, visibleEvents, calendarMap, today, onClickSlot, onClickEvent, onEditEvent, ghosts, tasks, completedTasks, onClickTask, allEvents }: TimeGridWithGhostsProps) {
  const [initialScrollTop] = useState(() => {
    const now = new Date();
    const y = (now.getHours() * 60 + now.getMinutes()) / 60 * PX_PER_HOUR;
    return Math.max(0, y - 200);
  });

  function eventsForDay(day: Date): CalendarEvent[] {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
    const dayDateStr = `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`;
    return visibleEvents.filter((ev) => {
      if (ev.all_day) {
        // Compare by date string to avoid timezone shift
        return ev.start_at.slice(0, 10) <= dayDateStr && ev.end_at.slice(0, 10) >= dayDateStr;
      }
      const s = new Date(ev.start_at);
      const e = new Date(ev.end_at);
      return s <= dayEnd && e >= dayStart;
    });
  }

  function ghostsForDay(day: Date): (GhostPlacement & { task: Task })[] {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
    return ghosts.flatMap((g) => {
      const s = new Date(g.suggested_start);
      const e = new Date(g.suggested_end);
      if (s > dayEnd || e < dayStart) return [];
      const task = tasks.find((t) => t.task_id === g.task_id);
      if (!task) return [];
      return [{ ...g, task }];
    });
  }

  function completedTasksForDay(day: Date): Task[] {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
    return completedTasks.filter((task) => {
      if (!task.started_at || !task.completed_at) return false;
      return new Date(task.started_at) <= dayEnd && new Date(task.completed_at) >= dayStart;
    });
  }

  function deadlinesForDay(day: Date): { task: Task; deadlineISO: string }[] {
    return tasks.flatMap((t) => {
      // Resolve effective deadline
      let deadlineISO: string | null = null;
      if (t.deadline_event_id) {
        const ev = allEvents.find(e => e.event_id === t.deadline_event_id);
        if (ev) deadlineISO = ev.start_at;
      } else if (t.deadline) {
        deadlineISO = t.deadline;
      }
      if (!deadlineISO) return [];
      const d = new Date(deadlineISO);
      if (d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate()) {
        return [{ task: t, deadlineISO }];
      }
      return [];
    });
  }

  const nowStr = new Date().toDateString();
  const nowY = timeToY(new Date().toISOString());

  return (
    <div className="flex flex-col flex-1 overflow-hidden">
      {/* Day column headers */}
      <div className="flex border-b border-white/5 shrink-0">
        <div className="w-14 shrink-0" />
        {days.map((day, i) => (
          <div key={i} className="flex-1 flex flex-col items-center py-2 border-l border-white/5">
            <span className="text-[10px] text-white/30 uppercase tracking-wide">
              {WEEKDAYS[(day.getDay() + 6) % 7]}
            </span>
            <span className={`text-sm font-semibold mt-0.5 h-7 w-7 flex items-center justify-center rounded-full ${
              isSameDay(day, today) ? "bg-white text-neutral-900" : "text-white/70"
            }`}>
              {day.getDate()}
            </span>
          </div>
        ))}
      </div>

      {/* All-day events band */}
      {days.some((d) => eventsForDay(d).some((e) => e.all_day)) && (
        <ScrollArea label="All-day events" className="max-h-28 shrink-0 border-b border-white/5" contentClassName="flex">
          <div className="w-14 shrink-0 flex items-start justify-end pt-1 pr-2">
            <span className="text-[10px] text-white/20">tout-j.</span>
          </div>
          {days.map((day, i) => {
            const allDayEvs = eventsForDay(day).filter((e) => e.all_day);
            return (
              <div key={i} className="flex-1 border-l border-white/5 px-0.5 py-0.5 flex flex-col gap-0.5 min-h-[24px]">
                {allDayEvs.map((ev) => {
                  const cal = calendarMap[ev.calendar_id];
                  const color = ev.color ?? cal?.color ?? "#64748b";
                  return (
                    <button key={ev.occurrence_id ?? ev.event_id} data-event-key={ev.occurrence_id ?? ev.event_id}
                      onClick={(e) => { e.stopPropagation(); onClickEvent(ev, e.currentTarget as HTMLElement); }}
                      onDoubleClick={(event) => { event.stopPropagation(); onEditEvent(ev); }}
                      className="w-full text-left px-1 rounded text-[10px] leading-5 truncate font-medium"
                      style={{ backgroundColor: color + "33", color, borderLeft: `2px ${ev.allows_overlap ? "dashed" : "solid"} ${color}` }}>
                      {ev.title}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </ScrollArea>
      )}

      {/* Scrollable time grid */}
      <ScrollArea label="Calendar time grid" className="flex-1 overflow-x-hidden"
        contentClassName="flex" initialScrollTop={initialScrollTop}>
        {/* Hour gutter */}
        <div className="w-14 shrink-0 relative" style={{ height: DAY_HEIGHT }}>
          {HOURS.map((h) => (
            <div key={h} className="absolute left-0 right-0 flex items-start justify-end pr-2"
              style={{ top: h * PX_PER_HOUR, height: PX_PER_HOUR }}>
              {h > 0 && <span className="text-[10px] text-white/20 -translate-y-2">{String(h).padStart(2, "0")}:00</span>}
            </div>
          ))}
        </div>

        {/* Day columns */}
        {days.map((day, colIdx) => {
          const dayEvs = eventsForDay(day).filter((e) => !e.all_day);
          const dayGhosts = ghostsForDay(day);
          const dayCompletedTasks = completedTasksForDay(day);
          const dayDeadlines = deadlinesForDay(day);
          const isNowDay = day.toDateString() === nowStr;
          const timedItems = assignTimeColumns(clipToDay([
            ...dayEvs.map((event) => ({ kind: "event" as const, start: event.start_at, end: event.end_at, event })),
            ...dayGhosts.map((ghost) => ({ kind: "ghost" as const, start: ghost.suggested_start, end: ghost.suggested_end, ghost })),
            ...dayCompletedTasks.map((task) => ({ kind: "completed" as const, start: task.started_at!, end: task.completed_at!, task })),
          ], day));

          return (
            <div key={colIdx} className="flex-1 border-l border-white/5 relative cursor-pointer"
              style={{ height: DAY_HEIGHT }}
              onClick={(e) => { if (e.target === e.currentTarget) onClickSlot(day); }}
            >
              {/* Hour lines */}
              {HOURS.map((h) => (
                <div key={h} className="absolute left-0 right-0 border-t border-white/5" style={{ top: h * PX_PER_HOUR }} />
              ))}

              {/* Current time indicator */}
              {isNowDay && (
                <div className="absolute left-0 right-0 z-20 flex items-center pointer-events-none" style={{ top: nowY }}>
                  <div className="h-2 w-2 rounded-full bg-white -ml-1 shrink-0" />
                  <div className="flex-1 h-px bg-white" />
                </div>
              )}

              {/* Deadline lines */}
              {dayDeadlines.map(({ task: t, deadlineISO }) => {
                const dl = new Date(deadlineISO);
                const y = (dl.getHours() * 60 + dl.getMinutes()) / 60 * PX_PER_HOUR;
                return (
                  <div key={t.task_id} className="absolute left-0 right-0 z-30 flex items-center pointer-events-none" style={{ top: y }}>
                    <div className="flex-1 h-0.5 bg-red-500/70 relative">
                      <span className="absolute left-1 -top-3.5 text-[9px] text-red-400 whitespace-nowrap bg-black/60 px-1 rounded">
                        ⏰ {t.title}
                      </span>
                    </div>
                  </div>
                );
              })}

              {timedItems.map((item) => {
                const { top, height } = itemBox(item);
                const horizontalStyle = {
                  left: `calc(${item.column * 100 / item.columnCount}% + 2px)`,
                  width: `calc(${100 / item.columnCount}% - 4px)`,
                };

                if (item.kind === "completed") {
                  const task = item.task;
                  const color = task.color ?? (task.calendar_id ? calendarMap[task.calendar_id]?.color : null) ?? "#64748b";
                  return (
                    <button key={`completed-${task.task_id}`} type="button"
                      onClick={(event) => { event.stopPropagation(); onClickTask(task); }}
                      onDoubleClick={(event) => { event.stopPropagation(); onClickTask(task); }}
                      className="absolute z-[15] overflow-hidden rounded border px-1.5 py-0.5 text-left text-[11px] hover:opacity-90"
                      style={{ ...horizontalStyle, top, height, color, borderColor: color, backgroundColor: color + "33" }}
                      title={`Completed · ${formatTime(item.from)}–${formatTime(item.to)}`}>
                      <span className="flex items-center gap-1 font-medium leading-tight">
                        <CheckCircleSolidIcon className="h-3 w-3 shrink-0 text-green-400" />
                        <span className="truncate">{task.title}</span>
                      </span>
                      {height > 30 && <span className="block text-[10px] leading-tight opacity-70">{formatTime(item.from)} – {formatTime(item.to)}</span>}
                    </button>
                  );
                }

                if (item.kind === "ghost") {
                  const ghost = item.ghost;
                  const inProgress = ghost.task.status === "in_progress";
                  const color = ghost.task.color ?? (ghost.task.calendar_id ? calendarMap[ghost.task.calendar_id]?.color : null) ?? "#94a3b8";
                  return (
                    <button key={`${ghost.task_id}-${ghost.suggested_start}`} type="button"
                      onDoubleClick={(event) => { event.stopPropagation(); onClickTask(ghost.task); }}
                      className={`absolute z-5 overflow-hidden rounded border px-1.5 py-0.5 text-left text-[11px] ${inProgress ? "" : "border-dashed"}`}
                      style={{ ...horizontalStyle, top, height, backgroundColor: color + (inProgress ? "33" : "14"), color, borderColor: color + "80" }}
                      title={`${inProgress ? "In progress" : "Suggestion"}: ${ghost.task.title}`}>
                      <span className="flex items-center gap-1 truncate font-medium leading-tight opacity-70">
                        {inProgress && <ArrowPathIcon className="h-3 w-3 shrink-0" />}
                        <span className="truncate">{inProgress ? ghost.task.title : `~${ghost.task.title}`}</span>
                      </span>
                      {height > 30 && <span className="block text-[10px] leading-tight opacity-50">{formatTime(item.from)} – {formatTime(item.to)}</span>}
                    </button>
                  );
                }

                const event = item.event;
                const calendar = calendarMap[event.calendar_id];
                const color = event.color ?? calendar?.color ?? "#64748b";
                return (
                  <button key={event.occurrence_id ?? event.event_id} data-event-key={event.occurrence_id ?? event.event_id}
                    onClick={(clickEvent) => { clickEvent.stopPropagation(); onClickEvent(event, clickEvent.currentTarget as HTMLElement); }}
                    onDoubleClick={(clickEvent) => { clickEvent.stopPropagation(); onEditEvent(event); }}
                    className="absolute z-10 overflow-hidden rounded px-1.5 py-0.5 text-left text-[11px] transition-opacity hover:opacity-90"
                    style={{ ...horizontalStyle, top, height, backgroundColor: color + "44", color, borderLeft: `3px ${event.allows_overlap ? "dashed" : "solid"} ${color}` }}>
                    <span className="block truncate font-medium leading-tight">{event.title}</span>
                    {height > 30 && <span className="block text-[10px] leading-tight opacity-70">{formatTime(item.from)} – {formatTime(item.to)}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </ScrollArea>
    </div>
  );
}

// ─── Mask form modal ──────────────────────────────────────────────────────────

// Day display order: Mon=1…Sat=6, Sun=0 — Sunday shown last
const DAY_SHORT_ORDERED: { label: string; value: number }[] = [
  { label: "Mon", value: 1 },
  { label: "Tue", value: 2 },
  { label: "Wed", value: 3 },
  { label: "Thu", value: 4 },
  { label: "Fri", value: 5 },
  { label: "Sat", value: 6 },
  { label: "Sun", value: 0 },
];
function MaskFormModal({ initial, onSave, onDelete, onClose, allMasks }: {
  initial?: Mask;
  onSave: (payload: Omit<Mask, "mask_id" | "created_at" | "updated_at">) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
  allMasks: Mask[];
}) {
  const readOnly = initial?.type === "native";
  const [name, setName] = useState(initial?.name ?? "");
  const [slots, setSlots] = useState<MaskSlot[]>(initial?.slots ?? []);
  const [dateRanges, setDateRanges] = useState<MaskDateRange[]>(initial?.date_ranges ?? []);
  const [ops, setOps] = useState<{ op: "add" | "subtract"; mask_id: string }[]>(initial?.operations ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addSlot() {
    setSlots([...slots, { day: 1, start: "09:00", end: "18:00" }]);
  }

  function removeSlot(i: number) {
    setSlots(slots.filter((_, idx) => idx !== i));
  }

  function updateSlot(i: number, field: keyof MaskSlot, value: string | number) {
    setSlots(slots.map((s, idx) => idx === i ? { ...s, [field]: value } : s));
  }

  function addDateRange() {
    const start = toLocalDateStr(new Date());
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 7);
    setDateRanges([...dateRanges, { start_date: start, end_date: toLocalDateStr(endDate), start: "00:00", end: "23:59" }]);
  }

  function updateDateRange(i: number, field: keyof MaskDateRange, value: string) {
    setDateRanges(dateRanges.map((range, index) => index === i ? { ...range, [field]: value } : range));
  }

  function addOp() {
    const firstOtherMask = allMasks[0];
    if (!firstOtherMask) return;
    setOps([...ops, { op: "subtract", mask_id: firstOtherMask.mask_id }]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (readOnly) { onClose(); return; }
    if (!name.trim()) { setError("A name is required."); return; }
    if (dateRanges.some((range) => range.end_date < range.start_date || range.end <= range.start)) {
      setError("Each date range must end after it starts.");
      return;
    }
    setSaving(true);
    try {
      await onSave({ name: name.trim(), type: "custom", slots, date_ranges: dateRanges, operations: ops });
      onClose();
    } catch {
      setError("Failed to save.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!onDelete || readOnly || saving) return;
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

  return (
    <Backdrop onClose={onClose} busy={saving}>
      <div className="bg-black border border-white/10 rounded-xl shadow-2xl w-full max-w-md p-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-white font-semibold text-sm">
            {readOnly ? "Mask details" : initial ? "Edit mask" : "New mask"}
          </h2>
          <button onClick={onClose} disabled={saving} aria-label="Close" title="Close — Escape" aria-keyshortcuts="Escape"
            className="text-white/40 hover:text-white disabled:opacity-50"><XMarkIcon className="h-4 w-4" /></button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <input autoFocus={!readOnly} value={name} onChange={(e) => setName(e.target.value)} disabled={readOnly}
            className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/30 disabled:opacity-60"
            placeholder="Mask name (e.g. Work, Store opening…)" />

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-white/40">Time slots</span>
              {!readOnly && <button type="button" onClick={addSlot} className="text-xs text-white/60 hover:text-white flex items-center gap-1">
                <PlusIcon className="h-3 w-3" /> Add
              </button>}
            </div>
            {slots.map((slot, i) => (
              <div key={i} className="flex items-center gap-1.5 mb-1.5">
                <select value={slot.day} disabled={readOnly} onChange={(e) => updateSlot(i, "day", parseInt(e.target.value))}
                  className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none appearance-none">
                  {DAY_SHORT_ORDERED.map((d) => <option key={d.value} value={d.value} style={{ background: "#171717" }}>{d.label}</option>)}
                </select>
                <input type="time" value={slot.start} disabled={readOnly} onChange={(e) => updateSlot(i, "start", e.target.value)}
                  className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none [color-scheme:dark]" />
                <span className="text-white/30 text-xs">→</span>
                <input type="time" value={slot.end} disabled={readOnly} onChange={(e) => updateSlot(i, "end", e.target.value)}
                  className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none [color-scheme:dark]" />
                {!readOnly && <button type="button" onClick={() => removeSlot(i)} className="text-white/30 hover:text-red-400 p-0.5">
                  <XMarkIcon className="h-3.5 w-3.5" />
                </button>}
              </div>
            ))}
          </div>

          <div className="border-t border-white/10 pt-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-white/40">Date ranges</span>
              {!readOnly && <button type="button" onClick={addDateRange} className="text-xs text-white/60 hover:text-white flex items-center gap-1">
                <PlusIcon className="h-3 w-3" /> Add
              </button>}
            </div>
            {dateRanges.length === 0 && <p className="text-xs text-white/20 italic">No date ranges</p>}
            {dateRanges.map((range, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-1.5 mb-2 rounded-lg border border-white/5 p-2">
                <input type="date" value={range.start_date} disabled={readOnly} onChange={(e) => updateDateRange(i, "start_date", e.target.value)}
                  className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none [color-scheme:dark]" />
                <input type="date" min={range.start_date} value={range.end_date} disabled={readOnly} onChange={(e) => updateDateRange(i, "end_date", e.target.value)}
                  className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none [color-scheme:dark]" />
                {!readOnly && <button type="button" onClick={() => setDateRanges(dateRanges.filter((_, index) => index !== i))} className="text-white/30 hover:text-red-400 p-0.5 row-span-2">
                  <XMarkIcon className="h-3.5 w-3.5" />
                </button>}
                <input type="time" value={range.start} disabled={readOnly} onChange={(e) => updateDateRange(i, "start", e.target.value)}
                  className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none [color-scheme:dark]" />
                <input type="time" value={range.end} disabled={readOnly} onChange={(e) => updateDateRange(i, "end", e.target.value)}
                  className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none [color-scheme:dark]" />
              </div>
            ))}
          </div>

          {allMasks.length > 0 && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-white/40">Operations on other masks</span>
                {!readOnly && <button type="button" onClick={addOp} className="text-xs text-white/60 hover:text-white flex items-center gap-1">
                  <PlusIcon className="h-3 w-3" /> Add
                </button>}
              </div>
              {ops.map((op, i) => (
                <div key={i} className="flex items-center gap-1.5 mb-1.5">
                  <select value={op.op} disabled={readOnly} onChange={(e) => setOps(ops.map((o, idx) => idx === i ? { ...o, op: e.target.value as "add" | "subtract" } : o))}
                    className="bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none appearance-none">
                    <option value="add" style={{ background: "#171717" }}>+ Add</option>
                    <option value="subtract" style={{ background: "#171717" }}>− Subtract</option>
                  </select>
                  <select value={op.mask_id} disabled={readOnly} onChange={(e) => setOps(ops.map((o, idx) => idx === i ? { ...o, mask_id: e.target.value } : o))}
                    className="flex-1 bg-white/5 border border-white/10 rounded px-1.5 py-1 text-xs text-white focus:outline-none appearance-none">
                    {allMasks.map((m) => <option key={m.mask_id} value={m.mask_id} style={{ background: "#171717" }}>{m.name}</option>)}
                  </select>
                  {!readOnly && <button type="button" onClick={() => setOps(ops.filter((_, idx) => idx !== i))} className="text-white/30 hover:text-red-400 p-0.5">
                    <XMarkIcon className="h-3.5 w-3.5" />
                  </button>}
                </div>
              ))}
            </div>
          )}

          {error && <p className="text-xs text-red-400">{error}</p>}
          <ModalActions onClose={onClose} onDelete={onDelete ? handleDelete : undefined} saving={saving}
            submitLabel={initial ? "Save" : "Create"} readOnly={readOnly} />
        </form>
      </div>
    </Backdrop>
  );
}

// ─── Masks panel ──────────────────────────────────────────────────────────────

function MasksPanelContent({ masks, onOpenMask }: {
  masks: Mask[];
  onOpenMask: (mask: Mask) => void;
}) {
  const groups = [
    { label: "Built-in", masks: masks.filter((mask) => mask.type === "native") },
    { label: "Custom", masks: masks.filter((mask) => mask.type === "custom") },
  ];

  return (
    <div className="flex flex-col gap-3">
      {groups.map((group) => (
        <section key={group.label}>
          <h3 className="mb-1.5 text-[10px] font-semibold uppercase text-white/30">{group.label}</h3>
          <div className="flex flex-col gap-1">
            {group.masks.length === 0 && <span className="px-1 text-xs italic text-white/15">No masks</span>}
            {group.masks.map((mask) => (
              <button key={mask.mask_id} onClick={() => onOpenMask(mask)}
                className="flex w-full items-center gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-2 text-left hover:bg-white/[0.06] transition-colors">
                <AdjustmentsHorizontalIcon className="h-3.5 w-3.5 shrink-0 text-white/40" />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-white/70">{mask.name}</span>
                <span className="rounded bg-white/10 px-1 py-0.5 text-[9px] text-white/40">
                  {mask.type === "native" ? "built-in" : "custom"}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function CalendarPage() {
  useDocumentTitle("Planning");

  const today = new Date();
  const [view, setView] = useState<CalendarView>(() => {
    const saved = localStorage.getItem("calendar_view");
    return (saved === "day" || saved === "week" || saved === "month") ? saved : "month";
  });
  const [viewDate, setViewDate] = useState(new Date(today));

  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [tags, setTags] = useState<CalendarTag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [masks, setMasks] = useState<Mask[]>([]);
  const [ghosts, setGhosts] = useState<GhostPlacement[]>([]);
  // Calendars hidden in the file picker: kept, so the app reopens on the same calendars.
  const [hiddenCalendars, setHiddenCalendarsState] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(environmentStorage.getItem(HIDDEN_CALENDARS_KEY) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : []);
    } catch { return new Set(); }
  });
  const setHiddenCalendars = useCallback((next: Set<string> | ((previous: Set<string>) => Set<string>)) => {
    setHiddenCalendarsState((previous) => {
      const value = typeof next === "function" ? next(previous) : next;
      environmentStorage.setItem(HIDDEN_CALENDARS_KEY, JSON.stringify([...value]));
      return value;
    });
  }, []);
  // Graph Events outputs set to "Live calendar in Planning": read-only calendars, hidden until picked, then computed by running the graph.
  const navigate = useNavigate();
  const { active } = useEnvironments();
  const tasksAppEnabled = !active?.apps || active.apps.includes("tasks");
  const [searchParams, setSearchParams] = useSearchParams();
  const [graphSources, setGraphSources] = useState<GraphEventSource[]>([]);
  const [shownGraphs, setShownGraphsState] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(environmentStorage.getItem(SHOWN_GRAPHS_KEY) ?? "[]");
      return new Set(Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : []);
    } catch { return new Set(); }
  });
  const [graphData, setGraphData] = useState<Record<string, GraphCalendarState>>({});
  // Set by "Open in Planning": once that graph's events are computed, the view moves to them.
  const [focusGraph, setFocusGraph] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Read at least once: before that, no calendar, task or tag means "not known yet". */
  const [loaded, setLoaded] = useState(false);

  // Modals
  const [showCalendarForm, setShowCalendarForm] = useState(false);
  const [editingCalendar, setEditingCalendar] = useState<Calendar | null>(null);
  const [showTagForm, setShowTagForm] = useState(false);
  const [editingTag, setEditingTag] = useState<CalendarTag | null>(null);
  const [showEventForm, setShowEventForm] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [newEventDate, setNewEventDate] = useState<Date | null>(null);
  // Suggested slots of the tasks that are not planned yet.
  const [showSuggestions, setShowSuggestions] = useState(() => localStorage.getItem(SHOW_SUGGESTIONS_KEY) !== "false");
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [showMaskForm, setShowMaskForm] = useState(false);
  const [editingMask, setEditingMask] = useState<Mask | null>(null);

  // Event detail popover
  const [detailEvent, setDetailEvent] = useState<CalendarEvent | null>(null);
  const detailAnchorRef = useRef<HTMLElement | null>(null);
  // An event chosen in the search: once its day is on screen, its details open beside it.
  const [revealEvent, setRevealEvent] = useState<CalendarEvent | null>(null);
  const viewRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    // Without the Graph app the section simply stays empty.
    void fetchGraphEventSources().then(setGraphSources).catch(() => setGraphSources([]));
    setGraphData({});
    try {
      const [cals, evs, tks, mks, ghs, loadedTags] = await Promise.all([
        fetchCalendars(), fetchEvents(), fetchTasks(), fetchMasks(), fetchGhostPlacements(), fetchTags(),
      ]);
      setCalendars(cals);
      setEvents(evs);
      setTags(loadedTags);
      setSelectedTagIds((previous) => previous.filter((id) => loadedTags.some((tag) => tag.tag_id === id)));
      setTasks(tks);
      setMasks(withMaskNames(mks));
      setGhosts(ghs);
      setLoaded(true);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Failed to load planning.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const setShownGraphs = useCallback((update: (previous: Set<string>) => Set<string>) => {
    setShownGraphsState((previous) => {
      const next = update(previous);
      environmentStorage.setItem(SHOWN_GRAPHS_KEY, JSON.stringify([...next]));
      return next;
    });
  }, []);

  // `/planning?graph=<graphId>:<nodeId>` ("Open in Planning" from a Graph Events output) shows that graph only and moves to its events.
  // Waits for the calendars, to know which ones to hide.
  const requestedGraph = searchParams.get("graph");
  useEffect(() => {
    if (!requestedGraph || !loaded) return;
    const key = `graph:${requestedGraph}`;
    setHiddenCalendars(new Set(calendars.map((cal) => cal.calendar_id)));
    setShownGraphs(() => new Set([key]));
    setFocusGraph(key);
    setSearchParams((params) => { params.delete("graph"); return params; }, { replace: true });
  }, [requestedGraph, loaded, calendars, setSearchParams, setHiddenCalendars, setShownGraphs]);

  useEffect(() => {
    for (const source of graphSources) {
      const key = graphCalendarKey(source);
      if (!shownGraphs.has(key) || graphData[key]) continue;
      setGraphData((previous) => ({ ...previous, [key]: { status: "loading" } }));
      fetchGraphOutputRows(source.graphId, source.nodeId)
        .then((data) => setGraphData((previous) => ({ ...previous, [key]: { status: "ok", ...graphRowsToEvents(source, data.rows) } })))
        .catch((reason: unknown) => setGraphData((previous) => ({ ...previous, [key]: { status: "error", error: reason instanceof Error ? reason.message : "The graph could not run." } })));
    }
  }, [graphSources, shownGraphs, graphData]);

  useEffect(() => {
    if (!focusGraph) return;
    const state = graphData[focusGraph];
    if (!state || state.status === "loading") return;
    setFocusGraph(null);
    const list = [...(state.events ?? [])].sort((a, b) => a.start_at.localeCompare(b.start_at));
    if (!list.length) return;
    // The next event still to come, otherwise the latest one.
    const now = Date.now();
    const target = list.find((event) => new Date(event.end_at).getTime() >= now) ?? list[list.length - 1];
    setViewDate(new Date(target.start_at));
  }, [focusGraph, graphData]);

  useEffect(() => {
    if (!revealEvent) return;
    const key = CSS.escape(revealEvent.occurrence_id ?? revealEvent.event_id);
    // A busy month cell hides some of its events: the cell itself then stands for them.
    const element = viewRef.current?.querySelector<HTMLElement>(`[data-event-key="${key}"]`)
      ?? viewRef.current?.querySelector<HTMLElement>(`[data-day="${toLocalDateStr(eventDay(revealEvent))}"]`);
    if (!element) { setRevealEvent(null); return; }
    // The scroll is eased: wait for the event to settle before placing the details.
    let top = Number.NaN;
    let still = 0;
    let frames = 0;
    let frame = 0;
    const settle = () => {
      const now = element.getBoundingClientRect().top;
      still = now === top ? still + 1 : 0;
      top = now;
      frames += 1;
      if (still < 3 && frames < 90) { frame = window.requestAnimationFrame(settle); return; }
      detailAnchorRef.current = element;
      setDetailEvent(revealEvent);
      setRevealEvent(null);
    };
    // A view just mounted sets up its ScrollArea in a timer: scroll after it.
    const timer = window.setTimeout(() => {
      revealInScrollArea(element);
      frame = window.requestAnimationFrame(settle);
    }, 20);
    return () => { window.clearTimeout(timer); window.cancelAnimationFrame(frame); };
  }, [revealEvent]);

  function openSearchResult(result: SearchResult) {
    if (result.kind === "task") { setDetailEvent(null); setEditingTask(result.task); return; }
    setViewDate(eventDay(result.event));
    setDetailEvent(null);
    setRevealEvent(result.event);
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  function prev() {
    setViewDate((d) => {
      const n = new Date(d);
      if (view === "day") n.setDate(d.getDate() - 1);
      else if (view === "week") n.setDate(d.getDate() - 7);
      else { n.setDate(1); n.setMonth(d.getMonth() - 1); }
      return n;
    });
  }
  function next() {
    setViewDate((d) => {
      const n = new Date(d);
      if (view === "day") n.setDate(d.getDate() + 1);
      else if (view === "week") n.setDate(d.getDate() + 7);
      else { n.setDate(1); n.setMonth(d.getMonth() + 1); }
      return n;
    });
  }
  function goToday() { setViewDate(new Date(today)); }

  // ── Calendars sidebar ───────────────────────────────────────────────────────

  function toggleCalendarVisibility(calId: string) {
    setHiddenCalendars((prev) => {
      const next = new Set(prev);
      if (next.has(calId)) next.delete(calId);
      else next.add(calId);
      return next;
    });
  }

  async function handleSaveCalendar(name: string, color: string, description: string) {
    if (editingCalendar) {
      const updated = await updateCalendar(editingCalendar.calendar_id, { name, color, description: description || null });
      setCalendars((prev) => prev.map((c) => c.calendar_id === updated.calendar_id ? updated : c));
    } else {
      const created = await createCalendar({ name, color, description });
      setCalendars((prev) => [...prev, created]);
    }
    setEditingCalendar(null);
  }

  async function handleDeleteCalendar() {
    if (!editingCalendar) return;
    await deleteCalendar(editingCalendar.calendar_id);
    setCalendars((prev) => prev.filter((c) => c.calendar_id !== editingCalendar.calendar_id));
    setEvents((prev) => prev.filter((e) => e.calendar_id !== editingCalendar.calendar_id));
    setEditingCalendar(null);
  }

  async function handleSaveTag(name: string, color: string) {
    if (editingTag) {
      const updated = await updateTag(editingTag.tag_id, { name, color });
      setTags((previous) => previous.map((tag) => tag.tag_id === updated.tag_id ? updated : tag));
    } else {
      const created = await createTag({ name, color });
      setTags((previous) => [...previous, created]);
    }
  }

  async function handleDeleteTag() {
    if (!editingTag) return;
    await deleteTag(editingTag.tag_id);
    setTags((previous) => previous.filter((tag) => tag.tag_id !== editingTag.tag_id));
    setSelectedTagIds((previous) => previous.filter((id) => id !== editingTag.tag_id));
    setEvents((previous) => previous.map((event) => ({
      ...event, tag_ids: event.tag_ids.filter((id) => id !== editingTag.tag_id),
    })));
    setDetailEvent(null);
  }

  // ── Events ──────────────────────────────────────────────────────────────────

  /** Runs a graph calendar again (after a local edit), keeping it shown. */
  function refreshGraphCalendar(calendarId: string) {
    setGraphData((previous) => { const next = { ...previous }; delete next[calendarId]; return next; });
  }

  async function handleSaveEvent(data: Parameters<typeof createEvent>[0]) {
    if (editingEvent && isGraphEvent(editingEvent)) {
      // An editable live graph calendar: the change is kept as a local override of the graph's row.
      const source = graphSourceOf(editingEvent.calendar_id);
      if (!source) throw new Error("This graph calendar is no longer available.");
      await saveGraphRecord(source.graphId, source.nodeId, graphEventKey(editingEvent.event_id), { event: {
        title: data.title, start: data.start_at, end: data.end_at, allDay: data.all_day, location: data.location ?? "",
        description: data.description ?? "", color: data.color ?? null, locationLat: data.location_lat ?? null, locationLon: data.location_lon ?? null,
      } });
      refreshGraphCalendar(editingEvent.calendar_id);
      setEditingEvent(null);
      return;
    }
    if (editingEvent) {
      const updated = await updateEvent(editingEvent.event_id, data);
      setEvents((prev) => prev.map((e) => e.event_id === updated.event_id ? updated : e));
    } else {
      const created = await createEvent(data);
      setEvents((prev) => [...prev, created]);
    }
    setEditingEvent(null);
    setNewEventDate(null);
  }

  async function handleDeleteEvent(eventId: string) {
    const graphEvent = graphEvents.find((event) => event.event_id === eventId);
    if (graphEvent) {
      const source = graphSourceOf(graphEvent.calendar_id);
      if (!source) return;
      await removeGraphRecord(source.graphId, source.nodeId, graphEventKey(eventId));
      refreshGraphCalendar(graphEvent.calendar_id);
      setDetailEvent(null);
      return;
    }
    await deleteEvent(eventId);
    setEvents((prev) => prev.filter((e) => e.event_id !== eventId));
    setDetailEvent(null);
  }

  function openNewEvent(day: Date) {
    if (calendars.length === 0) { setEditingCalendar(null); setShowCalendarForm(true); return; }
    setNewEventDate(day);
    setEditingEvent(null);
    setShowEventForm(true);
    setDetailEvent(null);
  }

  function openEditEvent(ev: CalendarEvent) {
    // Graph events open in the editor only when their live calendar's Read-only option is off.
    if (isGraphEvent(ev) && graphSourceOf(ev.calendar_id)?.readOnly !== false) return;
    setEditingEvent(ev);
    setDetailEvent(null);
    setShowEventForm(true);
  }

  function handleClickEvent(ev: CalendarEvent, anchor: HTMLElement) {
    detailAnchorRef.current = anchor;
    setDetailEvent(ev);
  }

  // ── Tasks ────────────────────────────────────────────────────────────────────

  async function handleSaveTask(data: TaskFields) {
    if (!editingTask) return;
    const updated = await updateTask(editingTask.task_id, data);
    setTasks((prev) => prev.map((t) => t.task_id === updated.task_id ? updated : t));
    // Recompute ghosts after task change
    const newGhosts = await fetchGhostPlacements();
    setGhosts(newGhosts);
    setEditingTask(null);
  }

  async function handleDeleteTask() {
    if (!editingTask) return;
    await deleteTask(editingTask.task_id);
    setTasks((prev) => prev.filter((item) => item.task_id !== editingTask.task_id));
    setGhosts(await fetchGhostPlacements());
    setEditingTask(null);
  }

  function toggleSuggestions() {
    setShowSuggestions((shown) => {
      localStorage.setItem(SHOW_SUGGESTIONS_KEY, String(!shown));
      return !shown;
    });
  }

  // ── Masks ────────────────────────────────────────────────────────────────────

  async function handleSaveMask(payload: Omit<Mask, "mask_id" | "created_at" | "updated_at">) {
    if (editingMask) {
      const updated = await updateMask(editingMask.mask_id, payload);
      setMasks((prev) => prev.map((mask) => mask.mask_id === updated.mask_id ? updated : mask));
    } else {
      const created = await createMask(payload);
      setMasks((prev) => [...prev, created]);
    }
    setEditingMask(null);
  }

  async function handleDeleteMask(maskId: string) {
    await deleteMask(maskId);
    setMasks((prev) => prev.filter((m) => m.mask_id !== maskId));
    setEditingMask(null);
  }

  // ── Derived ─────────────────────────────────────────────────────────────────

  const graphCalendars = graphSources.map(graphCalendar);
  const calendarMap = Object.fromEntries([...calendars, ...graphCalendars].map((c) => [c.calendar_id, c]));
  const graphEvents = graphCalendars.flatMap((calendar) =>
    shownGraphs.has(calendar.calendar_id) ? graphData[calendar.calendar_id]?.events ?? [] : []);
  const graphSourceOf = (calendarId: string) => graphSources.find((source) => graphCalendarKey(source) === calendarId);

  const viewYear = viewDate.getFullYear();
  const viewMonth = viewDate.getMonth();
  const grid = getMonthGrid(viewYear, viewMonth);
  const weekDays = getWeekDays(viewDate);
  const displayStart = view === "month" ? grid[0] : view === "week" ? weekDays[0] : viewDate;
  const displayEnd = view === "month" ? grid[grid.length - 1] : view === "week" ? weekDays[weekDays.length - 1] : viewDate;
  const visibleEvents = expandRecurringEvents([...events, ...graphEvents], displayStart, displayEnd)
    .filter((event) => !hiddenCalendars.has(event.calendar_id)
      && selectedTagIds.every((id) => event.tag_ids.includes(id)));
  // Tasks in progress stay on the calendar: only the suggestions can be hidden.
  const shownGhosts = showSuggestions ? ghosts
    : ghosts.filter((ghost) => tasks.find((task) => task.task_id === ghost.task_id)?.status === "in_progress");
  const completedTasks = tasks.filter((task) =>
    task.status === "done"
    && task.started_at
    && task.completed_at
    && (!task.calendar_id || !hiddenCalendars.has(task.calendar_id)),
  );

  function eventsOnDay(day: Date): CalendarEvent[] {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
    const dayDateStr = `${day.getFullYear()}-${String(day.getMonth()+1).padStart(2,'0')}-${String(day.getDate()).padStart(2,'0')}`;
    return visibleEvents.filter((ev) => {
      if (ev.all_day) {
        return ev.start_at.slice(0, 10) <= dayDateStr && ev.end_at.slice(0, 10) >= dayDateStr;
      }
      const s = new Date(ev.start_at);
      const e = new Date(ev.end_at);
      return s <= dayEnd && e >= dayStart;
    });
  }

  function ghostsOnDay(day: Date): (GhostPlacement & { task: Task })[] {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
    return shownGhosts.flatMap((g) => {
      const s = new Date(g.suggested_start);
      const e = new Date(g.suggested_end);
      if (s > dayEnd || e < dayStart) return [];
      const task = tasks.find((t) => t.task_id === g.task_id);
      if (!task) return [];
      return [{ ...g, task }];
    });
  }

  function completedTasksOnDay(day: Date): Task[] {
    const dayStart = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    const dayEnd = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
    return completedTasks.filter((task) =>
      new Date(task.started_at!) <= dayEnd && new Date(task.completed_at!) >= dayStart,
    );
  }

  function deadlinesOnDay(day: Date): Task[] {
    return tasks.filter((t) => {
      if (!t.deadline) return false;
      const d = new Date(t.deadline);
      return isSameDay(d, day);
    });
  }

  const headerDisabled = loading || !!editingTask || showEventForm || showCalendarForm || showMaskForm || showTagForm;
  // Calendars shown: picked in the file picker of the top bar. ⌘/Ctrl-click shows several together.
  const shownCalendarIds = [...calendars.filter((cal) => !hiddenCalendars.has(cal.calendar_id)).map((cal) => cal.calendar_id),
    ...graphCalendars.filter((cal) => shownGraphs.has(cal.calendar_id)).map((cal) => cal.calendar_id)];
  const calendarPicker: FilePickerProps = {
    label: "Calendars", multiple: true, recentKey: "planning_recent_calendars", loading,
    sections: [{ id: "calendars", label: "Calendars", icon: <CalendarDaysIcon /> }, { id: "graphs", label: "Graphs", icon: <LuWorkflow /> }],
    items: [
      ...calendars.map((cal): FilePickerItem => ({
        id: cal.calendar_id, name: cal.name, section: "calendars", icon: <CalendarDaysIcon />, color: cal.color,
        meta: events.filter((event) => event.calendar_id === cal.calendar_id).length, detail: cal.description || undefined,
        actions: [{ label: "Edit calendar", icon: <PencilIcon />, disabled: headerDisabled, onSelect: () => { setEditingCalendar(cal); setShowCalendarForm(true); } }],
      })),
      ...graphCalendars.map((cal): FilePickerItem => {
        const state = graphData[cal.calendar_id];
        const source = graphSourceOf(cal.calendar_id);
        return {
          id: cal.calendar_id, name: cal.name, section: "graphs", icon: <LuWorkflow />, color: cal.color,
          detail: state?.error ?? "Computed live by the graph · read-only",
          meta: !shownGraphs.has(cal.calendar_id) ? undefined : state?.status === "error" ? "!" : state?.status === "ok" ? state.events?.length ?? 0 : "…",
          actions: source ? [{ label: "Open in Graph", icon: <ArrowTopRightOnSquareIcon />, onSelect: () => navigate(`/graph/${encodeURIComponent(source.graphId)}`) }] : [],
        };
      }),
    ],
    selected: shownCalendarIds,
    onSelect: (id, { additive }) => {
      const isGraph = graphCalendars.some((cal) => cal.calendar_id === id);
      const shown = shownCalendarIds.includes(id);
      if (additive) {
        if (shown && shownCalendarIds.length <= 1) return;
        if (isGraph) setShownGraphs((previous) => { const next = new Set(previous); if (shown) next.delete(id); else next.add(id); return next; });
        else toggleCalendarVisibility(id);
      } else if (isGraph) {
        setHiddenCalendars(new Set(calendars.map((cal) => cal.calendar_id)));
        setShownGraphs(() => new Set([id]));
      } else {
        setHiddenCalendars(new Set(calendars.filter((cal) => cal.calendar_id !== id).map((cal) => cal.calendar_id)));
        setShownGraphs(() => new Set());
      }
    },
    actions: [
      { label: "New calendar", icon: <PlusIcon />, disabled: headerDisabled, onSelect: () => { setEditingCalendar(null); setShowCalendarForm(true); } },
      ...(hiddenCalendars.size ? [{ label: `Show all calendars (${hiddenCalendars.size} hidden)`, icon: <CalendarDaysIcon />, onSelect: () => setHiddenCalendars(new Set()) }] : []),
    ],
  };
  useAppHeader({
    picker: calendarPicker,
    menus: [
      { label: "File", items: [
        { name: "New event", shortcut: "Ctrl+N", disabled: headerDisabled,
          action: () => openNewEvent(new Date()) },
        { name: "New calendar", shortcut: "Shift+N", disabled: headerDisabled,
          action: () => { setEditingCalendar(null); setShowCalendarForm(true); } },
        { name: "New tag", disabled: headerDisabled,
          action: () => { setEditingTag(null); setShowTagForm(true); } },
        { name: "New mask", shortcut: "Ctrl+Shift+N", disabled: headerDisabled,
          action: () => { setEditingMask(null); setShowMaskForm(true); } },
      ] },
      { label: "View", items: [
        { name: showSuggestions ? "Hide task suggestions" : "Show task suggestions", disabled: headerDisabled, action: toggleSuggestions },
        { name: "Refresh", shortcut: "R", disabled: headerDisabled, action: () => { void load(); } },
      ] },
    ],
    status: { tone: loadError ? "error" : loading ? "pending" : "idle", text: loadError ?? (loading ? "Loading…" : "") },
  });

  if (loading) {
    return <LoadingView app={app} title="Planning" step="Loading calendars…" />;
  }

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden">
      {/* Header bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-white/5 px-3 py-1.5 ">
        <div className="flex min-w-0 flex-auto items-center gap-2 xl:gap-3">
          <h1 className="mr-1 hidden shrink-0 text-base font-semibold text-white xl:block">
            Planning
          </h1>
          <button onClick={goToday}
            className="shrink-0 px-3 py-1 text-xs rounded-lg border border-white/10 text-white/60 hover:text-white hover:border-white/20 transition-all">
            Today
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <button onClick={prev} className="p-1 rounded hover:bg-white/5 text-white/50 hover:text-white transition-all">
              <ChevronLeftIcon className="h-4 w-4" />
            </button>
            <button onClick={next} className="p-1 rounded hover:bg-white/5 text-white/50 hover:text-white transition-all">
              <ChevronRightIcon className="h-4 w-4" />
            </button>
          </div>
          <h2 className="flex min-w-0">
            <DateTitlePicker label={view === "month" ? "Choose a month" : view === "week" ? "Choose a week" : "Choose a day"}
              title={formatViewTitle(view, viewDate)} period={view} value={toLocalDateStr(viewDate)}
              onChange={(date) => setViewDate(parseLocal(date) ?? new Date())} />
          </h2>
        </div>
        <div className="flex min-w-0 flex-auto items-center gap-2 xl:justify-end xl:gap-3">
          <PlanningSearch events={[...events, ...graphEvents]} tasks={tasks} ghosts={taskPlacements(events, ghosts)} calendars={[...calendars, ...graphCalendars]} tags={tags}
            hiddenCalendars={hiddenCalendars} selectedTagIds={selectedTagIds} disabled={headerDisabled} onOpen={openSearchResult}
            className="min-w-32 flex-1 xl:max-w-60" />
          <SegmentedControl<CalendarView> label="Calendar period" hideLabel
            className="shrink-0" value={view} onChange={(nextView) => {
              setView(nextView);
              localStorage.setItem("calendar_view", nextView);
            }} options={[
              { value: "day", label: "Day" },
              { value: "week", label: "Week" },
              { value: "month", label: "Month" },
            ]} />
          {!loaded && !loadError ? <Skeleton className="h-7 w-20 shrink-0" /> : calendars.length === 0 ? (
            <button onClick={() => { setEditingCalendar(null); setShowCalendarForm(true); }}
              aria-keyshortcuts="Shift+N" title="Create calendar — Shift+N"
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg bg-white hover:bg-white/90 text-neutral-900 font-medium transition-all shrink-0">
              <ShortcutKey>Shift+N</ShortcutKey>
              Create calendar
            </button>
          ) : (
            <Button className="shrink-0" disabled={headerDisabled} aria-keyshortcuts="Control+N" title="New event — Ctrl+N" onClick={() => openNewEvent(new Date())}>
              <PlusIcon className="h-3.5 w-3.5" />New event
            </Button>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden">
      {/* ── Sidebar ───────────────────────────────────────────────────────── */}
      <aside className="flex w-64 min-h-0 min-w-0 max-w-[280px] shrink-0 flex-col border-r border-white/5 bg-black/20 px-2 pb-4 pt-3 gap-3">
          <ScrollArea label="Manage tags and masks" className="flex-1" contentClassName="flex flex-col gap-5">
            <section>
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-widest text-white/40">Tags</h2>
                <button type="button" disabled={headerDisabled} aria-label="Add tag"
                  onClick={() => { setEditingTag(null); setShowTagForm(true); }} className="text-white/40 hover:text-white disabled:opacity-40">
                  <PlusIcon className="h-4 w-4" />
                </button>
              </div>
              <div className="flex flex-col gap-1">
              {!loaded && !loadError && <Skeleton className="h-5 w-full" />}
              {tags.length === 0 && (loaded || loadError) && <p className="px-1 text-xs text-white/30">No tags yet.</p>}
              {tags.map((tag) => (
                <div key={tag.tag_id} className="flex items-center gap-2">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-xs text-white/70 hover:bg-white/5">
                    <input type="checkbox" checked={selectedTagIds.includes(tag.tag_id)}
                      onChange={(event) => setSelectedTagIds((previous) => event.target.checked
                        ? [...previous, tag.tag_id] : previous.filter((id) => id !== tag.tag_id))}
                      className="accent-white" />
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                    <span className="truncate">{tag.name}</span>
                  </label>
                  <button type="button" aria-label={`Edit tag ${tag.name}`}
                    onClick={() => { setEditingTag(tag); setShowTagForm(true); }}
                    className="p-1 text-white/40 hover:text-white">
                    <PencilIcon className="h-3 w-3" />
                  </button>
                </div>
              ))}
              </div>
            </section>
            <section>
              <div className="mb-2 flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-widest text-white/40">Masks</h2>
                <button type="button" disabled={headerDisabled} aria-label="Add mask"
                  onClick={() => { setEditingMask(null); setShowMaskForm(true); }} className="text-white/40 hover:text-white disabled:opacity-40">
                  <PlusIcon className="h-4 w-4" />
                </button>
              </div>
              <MasksPanelContent masks={masks} onOpenMask={(mask) => { setEditingMask(mask); setShowMaskForm(true); }} />
            </section>
          </ScrollArea>
      </aside>

      {/* ── Main area ─────────────────────────────────────────────────────── */}
      <div ref={viewRef} className="flex min-w-0 flex-col flex-1 overflow-hidden">
        {loadError && <div role="alert" className="flex items-center justify-between gap-3 bg-red-500/10 px-5 py-2 text-sm text-red-300">
          <span>{loadError}</span><button type="button" onClick={() => { void load(); }} className="shrink-0 underline">Retry</button>
        </div>}
        {selectedTagIds.length > 0 && (
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/5 px-5 py-2 text-xs text-white/60">
            <span>Events matching all tags:</span>
            {tags.filter((tag) => selectedTagIds.includes(tag.tag_id)).map((tag) => (
              <button key={tag.tag_id} type="button" aria-label={`Remove tag filter ${tag.name}`}
                onClick={() => setSelectedTagIds((previous) => previous.filter((id) => id !== tag.tag_id))}
                className="flex max-w-[180px] items-center gap-1 rounded border border-white/10 px-2 py-1 hover:bg-white/5">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
                <span className="truncate">{tag.name}</span>
                <XMarkIcon className="h-3 w-3 shrink-0" />
              </button>
            ))}
            <button type="button" onClick={() => setSelectedTagIds([])} className="underline hover:text-white">Clear tag filters</button>
          </div>
        )}

        {/* Month view */}
        {view === "month" && (
          <>
            <div className="grid grid-cols-7 border-b border-white/5 shrink-0">
              {WEEKDAYS.map((d) => (
                <div key={d} className="py-2 text-center text-xs text-white/30 font-medium uppercase tracking-wide">
                  {d}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 grid-rows-6 flex-1 overflow-hidden">
              {grid.map((day, i) => {
                const isCurrentMonth = day.getMonth() === viewMonth;
                const isToday = isSameDay(day, today);
                const dayEvents = eventsOnDay(day);
                const dayGhosts = ghostsOnDay(day);
                const dayCompletedTasks = completedTasksOnDay(day);
                const deadlines = deadlinesOnDay(day);
                const dayItems = [
                  ...dayEvents.map((event) => ({
                    kind: "event" as const,
                    start: event.all_day ? Number.NEGATIVE_INFINITY : new Date(event.start_at).getTime(),
                    event,
                  })),
                  ...dayGhosts.map((ghost) => ({
                    kind: "ghost" as const,
                    start: new Date(ghost.suggested_start).getTime(),
                    ghost,
                  })),
                  ...dayCompletedTasks.map((task) => ({
                    kind: "completed" as const,
                    start: new Date(task.started_at!).getTime(),
                    task,
                  })),
                ].sort((left, right) => left.start - right.start);
                return (
                  <div key={i} data-day={toLocalDateStr(day)}
                    className={`border-b border-r border-white/5 p-1 flex flex-col min-h-0 cursor-pointer group transition-colors ${
                      isCurrentMonth ? "bg-transparent hover:bg-white/[0.02]" : "bg-black/10"
                    }`}
                    onClick={() => openNewEvent(day)}
                  >
                    <div className="flex items-center justify-center w-full mb-1">
                      <span
                        onClick={(e) => { e.stopPropagation(); setViewDate(new Date(day)); setView("day"); }}
                        className={`text-xs font-medium h-5 w-5 flex items-center justify-center rounded-full cursor-pointer transition-colors ${
                          isToday ? "bg-white text-neutral-900"
                            : isCurrentMonth ? "text-white/70 hover:text-white hover:bg-white/10"
                            : "text-white/20"
                        }`}
                      >
                        {day.getDate()}
                      </span>
                    </div>
                    {/* Deadline markers */}
                    {deadlines.map((t) => (
                      <div key={t.task_id} className="w-full h-0.5 bg-red-500/70 rounded mb-0.5 relative group/deadline" title={`Deadline: ${t.title}`}>
                        <span className="absolute left-0 bottom-1 text-[8px] text-red-400/80 whitespace-nowrap hidden group-hover/deadline:block bg-black/80 px-1 rounded z-10">
                          ⏰ {t.title}
                        </span>
                      </div>
                    ))}
                    <div className="flex flex-col gap-0.5 overflow-hidden flex-1">
                      {dayItems.slice(0, 3).map((item) => {
                        if (item.kind === "event") {
                          const event = item.event;
                          const calendar = calendarMap[event.calendar_id];
                          const color = event.color ?? calendar?.color ?? "#64748b";
                          return (
                            <button key={event.occurrence_id ?? event.event_id} data-event-key={event.occurrence_id ?? event.event_id}
                              onClick={(clickEvent) => { clickEvent.stopPropagation(); detailAnchorRef.current = clickEvent.currentTarget as HTMLElement; setDetailEvent(event); }}
                              onDoubleClick={(clickEvent) => { clickEvent.stopPropagation(); openEditEvent(event); }}
                              className="w-full text-left px-1 py-0.5 rounded text-[10px] leading-tight truncate font-medium transition-opacity hover:opacity-80"
                              style={{ backgroundColor: color + "33", color, borderLeft: `2px ${event.allows_overlap ? "dashed" : "solid"} ${color}` }}>
                              {event.all_day ? "" : `${formatTime(event.start_at)} `}{event.title}
                            </button>
                          );
                        }

                        if (item.kind === "completed") {
                          const task = item.task;
                          const color = task.color ?? (task.calendar_id ? calendarMap[task.calendar_id]?.color : null) ?? "#64748b";
                          return (
                            <button key={`completed-${task.task_id}`} type="button"
                              onClick={(clickEvent) => { clickEvent.stopPropagation(); setEditingTask(task); }}
                              onDoubleClick={(clickEvent) => { clickEvent.stopPropagation(); setEditingTask(task); }}
                              className="flex w-full items-center gap-1 rounded border px-1 py-0.5 text-left text-[10px] font-medium leading-tight"
                              style={{ color, borderColor: color + "66", backgroundColor: color + "26" }}
                              title={`Completed · ${formatTime(task.started_at!)}–${formatTime(task.completed_at!)}`}>
                              <CheckCircleSolidIcon className="h-3 w-3 shrink-0 text-green-400" />
                              <span className="shrink-0">{formatTime(task.started_at!)}</span>
                              <span className="truncate">{task.title}</span>
                            </button>
                          );
                        }

                        const ghost = item.ghost;
                        const inProgress = ghost.task.status === "in_progress";
                        const color = ghost.task.color ?? (ghost.task.calendar_id ? calendarMap[ghost.task.calendar_id]?.color : null) ?? "#94a3b8";
                        return (
                          <button key={`${ghost.task_id}-${ghost.suggested_start}`} type="button"
                            onDoubleClick={(clickEvent) => { clickEvent.stopPropagation(); setEditingTask(ghost.task); }}
                            className={`flex w-full items-center gap-1 rounded border px-1 py-0.5 text-[10px] leading-tight ${inProgress ? "" : "border-dashed"}`}
                            style={{ color, borderColor: color + "66", backgroundColor: color + (inProgress ? "26" : "0d") }}
                            title={`${inProgress ? "In progress" : "Suggestion"}: ${ghost.task.title} (${formatTime(ghost.suggested_start)}–${formatTime(ghost.suggested_end)})`}>
                            {inProgress && <ArrowPathIcon className="h-3 w-3 shrink-0" />}
                            <span className="truncate">{inProgress ? "" : "~"}{formatTime(ghost.suggested_start)} {ghost.task.title}</span>
                          </button>
                        );
                      })}
                      {dayItems.length > 3 && (
                        <span className="text-[10px] text-white/30 pl-1">
                          +{dayItems.length - 3} autre{dayItems.length - 3 > 1 ? "s" : ""}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Week / Day view — extended to show ghosts & deadlines */}
        {(view === "week" || view === "day") && (
          <TimeGridViewWithGhosts
            days={view === "week" ? weekDays : [viewDate]}
            visibleEvents={visibleEvents}
            calendarMap={calendarMap}
            today={today}
            onClickSlot={openNewEvent}
            onClickEvent={handleClickEvent}
            onEditEvent={openEditEvent}
            ghosts={shownGhosts}
            tasks={tasks}
            completedTasks={completedTasks}
            onClickTask={(task) => { setEditingTask(task); }}
            allEvents={events}
          />
        )}
      </div>
      {showEventForm && (
        <EventFormModal
          initial={editingEvent ?? undefined}
          defaultDate={newEventDate ?? undefined}
          calendars={editingEvent && isGraphEvent(editingEvent) ? [calendarMap[editingEvent.calendar_id]].filter(Boolean) : calendars}
          live={!!editingEvent && isGraphEvent(editingEvent)}
          tags={tags}
          defaultCalendarId={calendars[0]?.calendar_id}
          onSave={handleSaveEvent}
          onDelete={editingEvent ? () => handleDeleteEvent(editingEvent.event_id) : undefined}
          onClose={() => { setShowEventForm(false); setEditingEvent(null); setNewEventDate(null); }}
        />
      )}
      {editingTask && (
        <TaskForm
          initial={editingTask}
          tasks={tasks}
          masks={masks}
          calendars={calendars}
          events={events}
          onSave={handleSaveTask}
          onDelete={handleDeleteTask}
          onClose={() => setEditingTask(null)}
          onOpenCard={tasksAppEnabled ? () => navigate(`/tasks?card=${encodeURIComponent(editingTask.task_id)}`) : undefined}
        />
      )}
      </div>

      {/* ── Modals ────────────────────────────────────────────────────────── */}

      {showTagForm && (
        <CalendarFormModal
          kind="tag"
          initial={editingTag ?? undefined}
          onSave={handleSaveTag}
          onDelete={editingTag ? handleDeleteTag : undefined}
          onClose={() => { setShowTagForm(false); setEditingTag(null); }}
        />
      )}

      {showCalendarForm && (
        <CalendarFormModal
          initial={editingCalendar ?? undefined}
          onSave={handleSaveCalendar}
          onDelete={editingCalendar ? handleDeleteCalendar : undefined}
          onClose={() => { setShowCalendarForm(false); setEditingCalendar(null); }}
        />
      )}

      {showMaskForm && (
        <MaskFormModal
          initial={editingMask ?? undefined}
          onSave={handleSaveMask}
          onDelete={editingMask?.type === "custom" ? () => handleDeleteMask(editingMask.mask_id) : undefined}
          onClose={() => { setShowMaskForm(false); setEditingMask(null); }}
          allMasks={masks.filter((mask) => mask.mask_id !== editingMask?.mask_id)}
        />
      )}

      {detailEvent && (
        <EventDetail
          event={detailEvent}
          tags={tags}
          calendar={calendarMap[detailEvent.calendar_id]}
          anchorRef={detailAnchorRef}
          onEdit={() => openEditEvent(detailEvent)}
          onDelete={() => handleDeleteEvent(detailEvent.event_id)}
          onClose={() => setDetailEvent(null)}
          onOpenCard={tasksAppEnabled && detailEvent.task_id && tasks.some((task) => task.task_id === detailEvent.task_id)
            ? () => navigate(`/tasks?card=${encodeURIComponent(detailEvent.task_id!)}`) : undefined}
          onOpenGraph={isGraphEvent(detailEvent) ? () => {
            const source = graphSourceOf(detailEvent.calendar_id);
            if (source) navigate(`/graph/${encodeURIComponent(source.graphId)}`);
          } : undefined}
          readOnly={isGraphEvent(detailEvent) && graphSourceOf(detailEvent.calendar_id)?.readOnly !== false}
          onRevert={isGraphEvent(detailEvent) && graphSourceOf(detailEvent.calendar_id)?.readOnly === false
            && graphData[detailEvent.calendar_id]?.overridden?.has(detailEvent.event_id) ? () => {
              const source = graphSourceOf(detailEvent.calendar_id)!;
              void resetGraphRecord(source.graphId, source.nodeId, graphEventKey(detailEvent.event_id))
                .then(() => { refreshGraphCalendar(detailEvent.calendar_id); setDetailEvent(null); })
                .catch(() => undefined);
            } : undefined}
        />
      )}
    </div>
  );
}
