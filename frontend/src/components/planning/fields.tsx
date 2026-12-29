import { useEffect, useRef, useState } from "react";
import { CheckIcon, ClockIcon, MapPinIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { geocodeLocation, type CalendarEvent, type GeocodeResult } from "../../api/calendar";
import { environmentStorage } from "../../core/environments/storage";
import ShortcutKey from "../../ui/ShortcutKey";
import { PRESET_COLORS } from "./constants";
import { normalizeSearch } from "./text";

/** Fields shared by the event form of Planning and the task forms of Planning and Tasks. */

export function ColorOverridePicker({ value, defaultColor, onChange }: {
  value: string | null;
  defaultColor: string;
  onChange: (color: string | null) => void;
}) {
  return (
    <div>
      <span className="mb-1.5 block text-xs font-medium text-gray-200">Color</span>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Color">
        <button type="button" title="Calendar color" aria-label="Calendar color" aria-pressed={value === null}
          onClick={() => onChange(null)} style={{ backgroundColor: defaultColor }}
          className={`flex h-6 w-6 items-center justify-center rounded border ${value === null ? "border-white ring-1 ring-white/50" : "border-white/20"}`}>
          {value === null && <CheckIcon className="h-3.5 w-3.5 text-white drop-shadow" />}
        </button>
        <span className="h-4 w-px bg-white/10" />
        {PRESET_COLORS.map((color) => (
          <button key={color} type="button" title={color} aria-label={`Color ${color}`} aria-pressed={value === color}
            onClick={() => onChange(color)} style={{ backgroundColor: color }}
            className={`h-6 w-6 rounded border ${value === color ? "border-white ring-1 ring-white/50" : "border-white/20"}`} />
        ))}
      </div>
    </div>
  );
}

export function ModalActions({ onClose, onDelete, saving, submitLabel = "Save", readOnly = false }: {
  onClose: () => void;
  onDelete?: () => void;
  saving: boolean;
  submitLabel?: string;
  readOnly?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-2 pt-1">
      {onDelete && !readOnly ? (
        <button type="button" onClick={onDelete} disabled={saving} aria-keyshortcuts="Backspace"
          title="Delete — Backspace, outside input fields"
          className="text-xs text-red-400 hover:text-red-300 transition-colors disabled:opacity-50">
          <ShortcutKey className="mr-1.5">⌫</ShortcutKey>Delete
        </button>
      ) : <span />}
      <div className="flex gap-2">
        <button type="button" onClick={onClose} disabled={saving} aria-keyshortcuts="Escape" title="Close — Escape"
          className="px-3 py-1.5 text-xs rounded-lg bg-white/5 hover:bg-white/10 text-white/60 hover:text-white transition-all disabled:opacity-50">
          <ShortcutKey className="mr-1.5">Esc</ShortcutKey>{readOnly ? "Close" : "Cancel"}
        </button>
        {!readOnly && (
          <button type="submit" disabled={saving} aria-keyshortcuts="Enter" title={`${submitLabel} — Enter`}
            className="px-3 py-1.5 text-xs rounded-lg bg-white hover:bg-white/90 text-neutral-900 font-medium transition-all disabled:opacity-50">
            <ShortcutKey className="mr-1.5">↵</ShortcutKey>{saving ? "…" : submitLabel}
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Location autocomplete input ──────────────────────────────────────────────

type LocationInputProps = {
  value: string;
  onChange: (value: string) => void;
  onSelect: (result: GeocodeResult) => void;
  placeholder?: string;
};

export function LocationInput({ value, onChange, onSelect, placeholder = "Location (optional)" }: LocationInputProps) {
  const [recentResults, setRecentResults] = useState<GeocodeResult[]>(() => {
    try {
      const stored = JSON.parse(environmentStorage.getItem("calendar_recent_locations") ?? "[]") as unknown;
      if (!Array.isArray(stored)) return [];
      return stored.filter((item): item is GeocodeResult => {
        if (!item || typeof item !== "object") return false;
        const candidate = item as Partial<GeocodeResult>;
        return typeof candidate.display_name === "string" && typeof candidate.lat === "number" && typeof candidate.lon === "number";
      }).slice(0, 5);
    } catch {
      return [];
    }
  });
  const [results, setResults] = useState<GeocodeResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const normalizedQuery = value.trim().toLocaleLowerCase("en-GB");
  const matchingRecent = recentResults.filter((result) =>
    !normalizedQuery || result.display_name.toLocaleLowerCase("en-GB").includes(normalizedQuery),
  );
  const recentNames = new Set(matchingRecent.map((result) => result.display_name));
  const suggestions = [
    ...matchingRecent,
    ...results.filter((result) => !recentNames.has(result.display_name)),
  ];

  function handleChange(v: string) {
    onChange(v);
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!v.trim() || v.trim().length < 3) {
      setResults([]);
      const normalizedValue = v.trim().toLocaleLowerCase("en-GB");
      setOpen(recentResults.some((result) => !normalizedValue || result.display_name.toLocaleLowerCase("en-GB").includes(normalizedValue)));
      return;
    }
    timerRef.current = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await geocodeLocation(v.trim());
        setResults(res);
        const normalizedValue = v.trim().toLocaleLowerCase("en-GB");
        const hasRecentMatch = recentResults.some((result) =>
          result.display_name.toLocaleLowerCase("en-GB").includes(normalizedValue),
        );
        setOpen(res.length > 0 || hasRecentMatch);
      } finally {
        setLoading(false);
      }
    }, 400);
  }

  function handleSelect(r: GeocodeResult) {
    const nextRecent = [r, ...recentResults.filter((result) => result.display_name !== r.display_name)].slice(0, 5);
    setRecentResults(nextRecent);
    environmentStorage.setItem("calendar_recent_locations", JSON.stringify(nextRecent));
    onChange(r.display_name);
    onSelect(r);
    setOpen(false);
    setResults([]);
  }

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  return (
    <div ref={wrapRef} className="relative flex-1">
      <div className="flex items-center gap-2">
        <MapPinIcon className="h-4 w-4 text-white/40 shrink-0" />
        <input
          value={value}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white placeholder:text-white/30 focus:outline-none focus:border-white/30"
          placeholder={placeholder}
          autoComplete="off"
        />
        {loading && <span className="text-[10px] text-white/30 shrink-0">…</span>}
      </div>
      {open && suggestions.length > 0 && (
        <div className="absolute left-7 right-0 top-full mt-1 z-50 bg-neutral-900 border border-white/10 rounded-lg shadow-xl overflow-hidden">
          {suggestions.map((r) => {
            const isRecent = recentResults.some((recent) => recent.display_name === r.display_name);
            return (
            <button
              key={`${r.display_name}-${r.lat}-${r.lon}`}
              type="button"
              onClick={() => handleSelect(r)}
              className="flex w-full items-center gap-2 border-b border-white/5 px-3 py-2 text-left text-xs text-white/70 transition-colors last:border-0 hover:bg-white/5 hover:text-white"
            >
              {isRecent && <ClockIcon className="h-3.5 w-3.5 shrink-0 text-white/30" />}
              <span className="min-w-0 flex-1">
                <span className="block truncate">{r.display_name}</span>
                <span className="text-[10px] text-white/30">{r.lat.toFixed(4)}, {r.lon.toFixed(4)}</span>
              </span>
            </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── LinkedDateInput ──────────────────────────────────────────────────────────
// Smart date/event input: type an event title → suggest matching events,
// type a date/number → suggest a hard date. On select, calls onSelect with
// a resolved ISO string and an optional linked event id.

type LinkedDateSuggestion =
  | { kind: "event"; event: CalendarEvent }
  | { kind: "date"; iso: string; label: string };

type LinkedDateInputProps = {
  label: string;
  value: string;           // display string shown in the input
  linkedEventId: string | null;
  events: CalendarEvent[];
  placeholder?: string;
  onChange: (display: string) => void;
  onSelect: (iso: string, eventId: string | null) => void;
  onClear: () => void;
};

export function LinkedDateInput({ label, value, linkedEventId, events, placeholder, onChange, onSelect, onClear }: LinkedDateInputProps) {
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<LinkedDateSuggestion[]>([]);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  function compute(q: string) {
    if (!q.trim()) { setSuggestions([]); setOpen(false); return; }
    const results: LinkedDateSuggestion[] = [];
    // Date suggestions: if input looks like a date fragment
    const dateMatch = q.match(/(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2,4}))?/);
    if (dateMatch) {
      const [, d, m, y] = dateMatch;
      const year = y ? (y.length === 2 ? 2000 + parseInt(y) : parseInt(y)) : new Date().getFullYear();
      const candidate = new Date(year, parseInt(m) - 1, parseInt(d), 0, 0, 0);
      if (!isNaN(candidate.getTime())) {
        results.push({ kind: "date", iso: candidate.toISOString(), label: candidate.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) });
      }
    }
    // Event suggestions: fuzzy match on title
    const lower = normalizeSearch(q);
    events
      .filter((ev) => normalizeSearch(ev.title).includes(lower))
      .sort((a, b) => a.start_at.localeCompare(b.start_at))
      .slice(0, 6)
      .forEach((ev) => results.push({ kind: "event", event: ev }));
    setSuggestions(results);
    setOpen(results.length > 0);
  }

  function handleChange(v: string) {
    onClear();
    onChange(v);
    compute(v);
  }

  function pick(s: LinkedDateSuggestion) {
    if (s.kind === "event") {
      onChange(`📅 ${s.event.title}`);
      onSelect(s.event.start_at, s.event.event_id);
    } else {
      onChange(s.label);
      onSelect(s.iso, null);
    }
    setOpen(false);
    setSuggestions([]);
  }

  const linkedEvent = linkedEventId ? events.find((e) => e.event_id === linkedEventId) : null;

  return (
    <div ref={wrapRef} className="relative">
      {label && <label className="mb-1.5 block text-xs font-medium text-gray-200">{label}</label>}
      <div className="flex items-center gap-1">
        <input
          value={value}
          onChange={(e) => handleChange(e.target.value)}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          placeholder={placeholder ?? "Event name or date (e.g. 31/08)"}
          className="flex-1 bg-white/5 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white placeholder:text-white/25 focus:outline-none focus:border-white/30 [color-scheme:dark]"
          autoComplete="off"
        />
        {(value || linkedEventId) && (
          <button type="button" onClick={() => { onClear(); onChange(""); setSuggestions([]); setOpen(false); }}
            className="text-white/30 hover:text-white/70 transition-colors shrink-0">
            <XMarkIcon className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {linkedEvent && (
        <p className="text-[10px] text-purple-300/70 mt-0.5">
          → {linkedEvent.title} · {new Date(linkedEvent.start_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
        </p>
      )}
      {open && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-neutral-900 border border-white/10 rounded-lg shadow-xl overflow-hidden">
          {suggestions.map((s, i) => (
            <button key={i} type="button" onClick={() => pick(s)}
              className="w-full text-left px-3 py-2 text-xs hover:bg-white/5 border-b border-white/5 last:border-0 transition-colors">
              {s.kind === "event" ? (
                <span className="flex items-center gap-2">
                  <span className="text-purple-300">📅</span>
                  <span className="text-white/80 truncate flex-1">{s.event.title}</span>
                  <span className="text-white/30 shrink-0 text-[10px]">
                    {new Date(s.event.start_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}
                  </span>
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <span className="text-blue-300">📆</span>
                  <span className="text-white/80">{s.label}</span>
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
