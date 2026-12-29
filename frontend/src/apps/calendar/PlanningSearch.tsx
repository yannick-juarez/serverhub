import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { HiCheckCircle, HiOutlineCalendarDays, HiOutlineCheckCircle } from "react-icons/hi2";
import type { Calendar, CalendarEvent, CalendarTag, GhostPlacement, Task } from "../../api/calendar";
import Popover from "../../ui/Popover";
import ScrollArea from "../../ui/ScrollArea";
import SearchBar from "../../ui/SearchBar";
import { revealInScrollArea } from "../../ui/scrollArea";
import { searchPlanning, type SearchResult } from "./search";

const MAX_RESULTS = 50;

function describeStart(result: SearchResult): string {
  if (!result.start) return result.group === "Past" ? "Closed" : "Not scheduled";
  const allDay = result.kind === "event" && result.event.all_day;
  const date = new Date(allDay ? `${result.start.slice(0, 10)}T00:00:00` : result.start);
  const day = date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return `${day} · ${allDay ? "All day" : date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

/** The toolbar search: events and tasks on any date, listed under the field. Arrows, Enter and Escape work from the field. */
export default function PlanningSearch({ events, tasks, ghosts, calendars, tags, hiddenCalendars, selectedTagIds, disabled, onOpen, className = "" }: {
  events: CalendarEvent[];
  tasks: Task[];
  ghosts: GhostPlacement[];
  calendars: Calendar[];
  tags: CalendarTag[];
  hiddenCalendars: Set<string>;
  selectedTagIds: string[];
  disabled?: boolean;
  onOpen: (result: SearchResult) => void;
  className?: string;
}) {
  const id = useId();
  const anchorRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const shown = open && !disabled && query.trim() !== "";
  const found = shown ? searchPlanning(query, { events, tasks, ghosts, calendars, tags, hiddenCalendars, selectedTagIds }, new Date()) : [];
  const results = found.slice(0, MAX_RESULTS);
  const current = Math.min(active, results.length - 1);
  const filtered = hiddenCalendars.size > 0 || selectedTagIds.length > 0;

  useEffect(() => {
    if (shown) revealInScrollArea(listRef.current?.querySelector('[aria-selected="true"]'));
  }, [shown, current]);

  const choose = (result: SearchResult) => { setOpen(false); onOpen(result); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!shown) { setOpen(true); return; }
      if (results.length) setActive((current + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!shown) setOpen(true);
      else if (results[current]) choose(results[current]);
    } else if (event.key === "Tab") setOpen(false);
  };

  return <div ref={anchorRef} className={className}>
    <SearchBar label="Search events and tasks" placeholder="Search events, tasks..." value={query} disabled={disabled} autoComplete="off"
      role="combobox" aria-expanded={shown} aria-controls={shown ? `${id}-list` : undefined} aria-autocomplete="list"
      aria-activedescendant={shown && results.length ? `${id}-${current}` : undefined}
      onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
      onClick={() => setOpen(true)} onKeyDown={onKeyDown} />
    <Popover anchorRef={anchorRef} open={shown} onClose={() => setOpen(false)} align="end" matchWidth role="presentation" className="w-80">
      <ScrollArea label="Search results" role="presentation" focusable={false} className="max-h-96" contentClassName="p-1">
        <div ref={listRef} id={`${id}-list`} role="listbox" aria-label="Search results">
          {results.map((result, index) => {
            const item = result.kind === "event" ? result.event : result.task;
            const calendar = calendars.find((candidate) => candidate.calendar_id === item.calendar_id);
            const Icon = result.kind === "event" ? HiOutlineCalendarDays : result.task.status === "done" ? HiCheckCircle : HiOutlineCheckCircle;
            return <div key={result.kind === "event" ? `event-${result.event.event_id}` : `task-${result.task.task_id}`} role="presentation">
              {result.group !== results[index - 1]?.group && <div role="presentation" className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-gray-500">{result.group}</div>}
              <div id={`${id}-${index}`} role="option" aria-selected={index === current}
                onMouseDown={(event) => event.preventDefault()} onMouseMove={() => { if (index !== current) setActive(index); }} onClick={() => choose(result)}
                className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 ${index === current ? "bg-white/10" : ""}`}>
                <Icon aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" style={{ color: item.color ?? calendar?.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs text-white">{item.title}</span>
                  <span className="block truncate text-[11px] text-gray-400">
                    {result.kind === "task" ? "Task · " : ""}{describeStart(result)}{calendar ? ` · ${calendar.name}` : ""}
                  </span>
                </span>
              </div>
            </div>;
          })}
        </div>
        <p role="status" className={results.length && found.length <= MAX_RESULTS ? "sr-only" : "px-2 py-2 text-xs text-gray-400"}>
          {!results.length ? `No event or task found${filtered ? " with the current calendars and tags" : ""}.`
            : found.length > MAX_RESULTS ? `First ${MAX_RESULTS} of ${found.length} results: add a word to narrow them.` : `${found.length} result${found.length === 1 ? "" : "s"}`}
        </p>
      </ScrollArea>
    </Popover>
  </div>;
}
