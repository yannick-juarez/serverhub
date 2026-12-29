import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import {
  HiOutlineArrowPath, HiOutlineChevronDown, HiOutlineClock, HiOutlineGlobeAlt, HiOutlineKey, HiOutlineLockClosed, HiOutlineMagnifyingGlass, HiOutlinePencil, HiOutlinePlay, HiOutlinePlus,
  HiOutlineSquares2X2, HiOutlineTag, HiOutlineUserPlus, HiOutlineXMark,
} from "react-icons/hi2";
import { avatarSrc } from "../../api/account";
import { fetchHistory, type HistoryAction, type HistoryEvent, type HistoryKind } from "../../api/history";
import Button from "../../ui/Button";
import Popover from "../../ui/Popover";
import ScrollArea from "../../ui/ScrollArea";
import ShortcutKey from "../../ui/ShortcutKey";
import { UserAvatar } from "../../ui/Users";
import { actorName, byDay, describeEvent, eventMatches, eventNote, eventTime, inHistoryView, type HistoryView } from "./model";

export type HistoryPickerProps = { kind: HistoryKind; /** The open file. */ id: string; name: string };

const ACTION_ICONS: Record<HistoryAction, ReactNode> = {
  created: <HiOutlinePlus />, edited: <HiOutlinePencil />, renamed: <HiOutlineTag />, ran: <HiOutlinePlay />,
  shared: <HiOutlineUserPlus />, unshared: <HiOutlineXMark />, access: <HiOutlineLockClosed />, owner: <HiOutlineKey />,
  published: <HiOutlineGlobeAlt />, unpublished: <HiOutlineXMark />,
};

/**
 * The save status of the open file, at the left of the file picker (`children`), as a button that opens what happened
 * to the file: who created, edited, renamed or shared it. Laid out like the file picker and the share panel.
 */
export default function HistoryPicker({ kind, id, name, saved, children, centerOn }: HistoryPickerProps & {
  /** The file has just been saved, or not: the list is read again when that changes. */
  saved: boolean; children: ReactNode; centerOn?: RefObject<HTMLElement | null>;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupId = useId();
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);
  const [error, setError] = useState("");
  /** Only the last request counts. */
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    try {
      const loaded = await fetchHistory(kind, id);
      if (current === request.current) { setEvents(loaded); setError(""); }
    } catch (reason) {
      if (current === request.current) setError(reason instanceof Error ? reason.message : "The history could not be read.");
    }
  }, [kind, id]);
  useEffect(() => { if (open) void load(); }, [open, saved, load]);

  return <>
    <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined} title={`History of “${name}”`}
      onClick={() => setOpen(!open)}
      className={`flex min-w-0 max-w-56 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] outline-none hover:bg-white/10 focus-visible:ring-1 focus-visible:ring-white/40 ${open ? "bg-white/10" : ""}`}>
      {children}<span className="sr-only">, history</span>
      <HiOutlineChevronDown aria-hidden="true" className={`h-3 w-3 shrink-0 text-gray-400 transition ${open ? "rotate-180" : ""}`} />
    </button>
    <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} centerOn={centerOn} gap={6} id={popupId} label={`History of ${name}`}
      className="w-[min(46rem,calc(100vw-1rem))] !rounded-xl">
      <HistoryPanel events={events} error={error} onRetry={() => void load()} />
    </Popover>
  </>;
}

function HistoryPanel({ events, error, onRetry }: { events: HistoryEvent[] | null; error: string; onRetry: () => void }) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<HistoryView>("all");
  const needle = query.trim();
  const all = useMemo(() => events ?? [], [events]);
  // A search looks through everything, whatever the filter.
  const days = useMemo(() => byDay(all.filter((event) => needle ? eventMatches(event, needle) : inHistoryView(event, view))), [all, needle, view]);
  const people = useMemo(() => [...new Map(all.flatMap((event) => event.actor ? [[event.actor.id, event.actor] as const] : [])).values()]
    .sort((a, b) => a.displayName.localeCompare(b.displayName)), [all]);
  const count = (target: HistoryView) => all.filter((event) => inHistoryView(event, target)).length;

  const nav = (target: HistoryView, text: string, icon: ReactNode) => <button key={target} type="button" aria-pressed={!needle && view === target}
    onClick={() => { setView(target); setQuery(""); }}
    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${!needle && view === target ? "bg-white/10 text-white" : "text-gray-400 hover:bg-white/5 hover:text-white"}`}>
    <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full">{icon}</span>
    <span className="min-w-0 flex-1 truncate">{text}</span>
    <span className="shrink-0 text-[10px] tabular-nums text-gray-500">{count(target)}</span>
  </button>;

  return <>
    <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
      <HiOutlineMagnifyingGlass aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-500" />
      <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} data-clear-on-escape=""
        onKeyDown={(event) => { if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); } }}
        aria-label="Search the history" placeholder="Search a person or a change…" className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-gray-500" />
      <ShortcutKey>Esc</ShortcutKey>
    </div>
    <div className="flex h-[min(26rem,60vh)] min-h-0">
      <nav aria-label="Filter the history" className="flex min-h-0 w-32 shrink-0 flex-col border-r border-white/10 sm:w-44">
        <ScrollArea label="Filter the history" role="presentation" focusable={false} className="flex-1" contentClassName="flex flex-col gap-0.5 p-2">
          {nav("all", "All", <HiOutlineSquares2X2 />)}
          {nav("edits", "Changes", <HiOutlinePencil />)}
          {count("names") > 0 && nav("names", "Names", <HiOutlineTag />)}
          {count("runs") > 0 && nav("runs", "Runs", <HiOutlinePlay />)}
          {count("sharing") > 0 && nav("sharing", "Sharing", <HiOutlineUserPlus />)}
          {people.length > 1 && <>
            <div className="mx-2 my-1.5 h-px shrink-0 bg-white/10" />
            {people.map((person) => nav(`person:${person.id}`, person.displayName, <span className="text-[10px] font-semibold uppercase">{person.displayName.slice(0, 1)}</span>))}
          </>}
        </ScrollArea>
      </nav>
      <ScrollArea label="History" focusable={false} className="min-w-0 flex-1" contentClassName="p-2">
        {error && <div role="alert" className="flex items-center justify-between gap-3 px-2 py-1.5 text-xs text-rose-300">{error}
          <Button size="sm" variant="secondary" onClick={onRetry}><HiOutlineArrowPath className="h-3.5 w-3.5" />Retry</Button></div>}
        {!events && !error && <p role="status" className="px-2 py-6 text-center text-xs text-gray-500">Loading…</p>}
        {events && !days.length && <p className="px-2 py-6 text-center text-xs text-gray-500">{needle ? `Nothing matches “${needle}”.` : view === "all" ? "Nothing recorded yet. The next changes will show here." : "Nothing here yet."}</p>}
        {days.map((day) => <section key={day.label} aria-label={day.label} className="mb-2 last:mb-0">
          <h3 className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-widest text-gray-500">{day.label}</h3>
          <ul>{day.events.map((event) => <EventRow key={event.id} event={event} />)}</ul>
        </section>)}
      </ScrollArea>
    </div>
    <div className="flex items-center gap-1.5 border-t border-white/10 px-3 py-2 text-[11px] text-gray-500">
      <HiOutlineClock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 truncate">Who did what, and when. Changes made in a row are one line.</span>
    </div>
  </>;
}

function EventRow({ event }: { event: HistoryEvent }) {
  const note = eventNote(event);
  const name = actorName(event);
  return <li className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-white/5">
    <UserAvatar name={name} photo={avatarSrc(event.actor?.avatarUrl ?? null)} />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm text-gray-400"><span className="text-gray-100">{name}</span> {describeEvent(event)}</span>
      {note && <span className="block truncate text-[11px] text-gray-500">{note}</span>}
    </span>
    <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-gray-500 [&>svg]:h-full [&>svg]:w-full">{ACTION_ICONS[event.action]}</span>
    <time dateTime={event.at} title={new Date(event.at).toLocaleString()} className="shrink-0 text-right text-[11px] tabular-nums text-gray-500">{eventTime(event)}</time>
  </li>;
}
