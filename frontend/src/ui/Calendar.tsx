import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { HiChevronLeft, HiChevronRight } from "react-icons/hi2";
import { addDays, addMonths, isoDate, parseLocal, startOfWeek } from "./dateRange";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const monthName = (date: Date, style: "long" | "short" = "long") => date.toLocaleDateString("en-US", { month: style });
const firstOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);
const yearPage = (view: Date) => view.getFullYear() - (view.getFullYear() % 12);

type CalendarProps = {
  /** One chosen day, `YYYY-MM-DD`. */
  selected?: string;
  /** A span of days; with `from` alone, hovering previews the span. */
  range?: { from: string; to: string };
  min?: string;
  max?: string;
  months?: 1 | 2;
  /** A day of the first month shown; defaults to the selection, or today. */
  initialMonth?: string;
  onSelect: (date: string) => void;
  /** The month and the year of the title each open a grid, to travel far (birthdays, archives). */
  zoom?: boolean;
  /** `month` chooses a whole month, given to onSelect as its first day; the year opens a grid of years. */
  pick?: "day" | "month";
  label?: string;
};

/**
 * A month grid, or two side by side for ranges. Keyboard: arrows move by day and week, PageUp/PageDown by month
 * (with Shift, by year), Home/End to the week's ends, Enter or Space chooses. The month and year grids take arrows and
 * PageUp/PageDown too.
 */
export default function Calendar({ selected, range, min, max, months = 1, initialMonth, onSelect, zoom = false, pick = "day", label = "Calendar" }: CalendarProps) {
  const today = isoDate(new Date());
  const start = parseLocal(initialMonth || selected || range?.from || today) ?? new Date();
  const [view, setView] = useState(() => firstOfMonth(start));
  const [focus, setFocus] = useState(() => isoDate(parseLocal(selected || range?.from || "") ?? (start.getMonth() === new Date().getMonth() ? new Date() : start)));
  const [hover, setHover] = useState<string | null>(null);
  const [mode, setMode] = useState<"days" | "months" | "years">(pick === "month" ? "months" : "days");
  /** Where choosing a year leads: back to where the years were opened from. */
  const [afterYears, setAfterYears] = useState<"days" | "months">("months");
  const gridRef = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);

  useEffect(() => {
    if (!keyboard.current) return;
    keyboard.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus();
  }, [focus, view, mode]);
  const showMode = (next: "days" | "months" | "years") => {
    if (next === "years" && mode !== "years") setAfterYears(mode);
    keyboard.current = true;
    setMode(next);
  };

  const disabled = (date: string, bound?: "min" | "max") => (bound !== "max" && !!min && date < min.slice(0, 10)) || (bound !== "min" && !!max && date > max.slice(0, 10));
  const lastShown = addMonths(view, months - 1);
  // Tab always reaches a day, even after the arrows of the header moved away from the focused one.
  const tabDay = focus >= isoDate(view) && focus < isoDate(addMonths(lastShown, 1)) ? focus : isoDate(view);
  const moveFocus = (date: Date) => {
    const next = isoDate(date);
    keyboard.current = true;
    setFocus(next);
    if (date < view) setView(firstOfMonth(date));
    else if (date >= addMonths(lastShown, 1)) setView(firstOfMonth(addMonths(date, -(months - 1))));
  };
  const onDayKey = (event: KeyboardEvent<HTMLButtonElement>, date: Date) => {
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => addDays(date, -1), ArrowRight: () => addDays(date, 1), ArrowUp: () => addDays(date, -7), ArrowDown: () => addDays(date, 7),
      PageUp: () => addMonths(date, event.shiftKey ? -12 : -1), PageDown: () => addMonths(date, event.shiftKey ? 12 : 1),
      Home: () => startOfWeek(date), End: () => addDays(startOfWeek(date), 6),
    };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    moveFocus(move());
  };

  // The span to paint: the chosen range, or from the first click to the hovered day.
  const spanFrom = range?.from ? range.from.slice(0, 10) : "";
  const spanTo = range?.to ? range.to.slice(0, 10) : range?.from && hover ? hover : "";
  const [low, high] = spanFrom && spanTo && spanTo < spanFrom ? [spanTo, spanFrom] : [spanFrom, spanTo];

  const navButton = "flex h-7 w-7 items-center justify-center rounded-md text-gray-300 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-30";
  const titleButton = "rounded-md px-1.5 py-1 text-xs font-semibold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300";
  const step = mode === "days" ? 1 : mode === "months" ? 12 : 144;
  const header = (
    <div className="flex items-center gap-1">
      <button type="button" className={navButton} aria-label={mode === "days" ? "Previous month" : mode === "months" ? "Previous year" : "Previous years"} onClick={() => setView(addMonths(view, -step))}>
        <HiChevronLeft aria-hidden="true" className="h-4 w-4" />
      </button>
      <div className="flex flex-1 justify-around">
        {mode === "days" && Array.from({ length: months }, (_, index) => {
          const month = addMonths(view, index);
          const title = `${monthName(month)} ${month.getFullYear()}`;
          return zoom && months === 1
            ? <span key={index} className="flex items-center">
              <button type="button" aria-label={`${monthName(month)}, choose a month`} onClick={() => showMode("months")} className={titleButton}>{monthName(month)}</button>
              <button type="button" aria-label={`${month.getFullYear()}, choose a year`} onClick={() => showMode("years")} className={titleButton}>{month.getFullYear()}</button>
            </span>
            : <span key={index} aria-live="polite" className="px-2 py-1 text-xs font-semibold text-white">{title}</span>;
        })}
        {mode === "months" && <button type="button" aria-label={`${view.getFullYear()}, choose a year`} onClick={() => showMode("years")} className={titleButton}>{view.getFullYear()}</button>}
        {mode === "years" && <span className="px-2 py-1 text-xs font-semibold text-white">{yearPage(view)}–{yearPage(view) + 11}</span>}
      </div>
      <button type="button" className={navButton} aria-label={mode === "days" ? "Next month" : mode === "months" ? "Next year" : "Next years"} onClick={() => setView(addMonths(view, step))}>
        <HiChevronRight aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );

  if (mode !== "days") {
    const chosen = parseLocal(selected || range?.from || "");
    const now = new Date();
    const cells = mode === "months"
      ? Array.from({ length: 12 }, (_, month) => {
        const date = new Date(view.getFullYear(), month, 1);
        return { key: month, label: monthName(date, "short"), name: `${monthName(date)} ${date.getFullYear()}`, date, last: addDays(addMonths(date, 1), -1),
          at: month === view.getMonth(), chosen: !!chosen && isoDate(chosen).slice(0, 7) === isoDate(date).slice(0, 7), current: isoDate(now).slice(0, 7) === isoDate(date).slice(0, 7) };
      })
      : Array.from({ length: 12 }, (_, index) => {
        const year = yearPage(view) + index;
        return { key: year, label: String(year), name: String(year), date: new Date(year, view.getMonth(), 1), last: new Date(year, 11, 31),
          at: year === view.getFullYear(), chosen: chosen?.getFullYear() === year, current: now.getFullYear() === year };
      });
    const go = (date: Date) => {
      if (mode === "months" && pick === "month") { onSelect(isoDate(date)); return; }
      setView(date);
      showMode(mode === "years" ? afterYears : "days");
    };
    const onCellKey = (event: KeyboardEvent<HTMLButtonElement>) => {
      const unit = mode === "months" ? 1 : 12;
      const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, PageUp: -12, PageDown: 12 };
      const move = moves[event.key];
      if (!move) return;
      event.preventDefault();
      keyboard.current = true;
      setView(addMonths(view, move * unit));
    };
    return <div className="w-60 space-y-2" role="group" aria-label={label}>
      {header}
      {/* As tall as the days, so the popover keeps its size. */}
      <div ref={gridRef} className="grid h-[216px] grid-cols-3 grid-rows-4 gap-1">
        {cells.map((cell) => <button key={cell.key} type="button" data-cell="" tabIndex={cell.at ? 0 : -1} aria-label={cell.name}
          aria-pressed={cell.chosen} aria-current={cell.current ? "date" : undefined}
          disabled={disabled(isoDate(cell.last), "min") || disabled(isoDate(mode === "years" ? new Date(cell.key, 0, 1) : cell.date), "max")}
          onClick={() => go(cell.date)} onKeyDown={onCellKey}
          className={`relative rounded-md text-xs tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-25 ${cell.chosen ? "bg-white font-semibold text-black" : "text-gray-200 hover:bg-white/10"}`}>
          {cell.label}
          {cell.current && <span aria-hidden="true" className={`absolute bottom-2 left-1/2 h-0.5 w-0.5 -translate-x-1/2 rounded-full ${cell.chosen ? "bg-black" : "bg-emerald-300"}`} />}
        </button>)}
      </div>
    </div>;
  }

  return (
    <div className="space-y-2" role="group" aria-label={label} onMouseLeave={() => setHover(null)}>
      {header}
      <div ref={gridRef} className="flex flex-wrap gap-4">
        {Array.from({ length: months }, (_, index) => {
          const month = addMonths(view, index);
          const first = startOfWeek(month);
          return <div key={index} role="grid" aria-label={`${monthName(month)} ${month.getFullYear()}`} className="w-60">
            <div role="row" className="grid grid-cols-7">
              {WEEKDAYS.map((day) => <span key={day} role="columnheader" className="py-1 text-center text-[10.5px] font-medium text-gray-500">{day}</span>)}
            </div>
            {Array.from({ length: 6 }, (_, week) => <div key={week} role="row" className="grid grid-cols-7">
              {Array.from({ length: 7 }, (_, weekday) => {
                const date = addDays(first, week * 7 + weekday);
                const iso = isoDate(date);
                if (date.getMonth() !== month.getMonth()) return <span key={weekday} role="gridcell" className="h-8" />;
                const off = disabled(iso);
                const edge = iso === selected || iso === low || iso === high;
                const inside = !!low && !!high && iso > low && iso < high;
                const band = !!low && !!high && low !== high && (inside || iso === low || iso === high);
                return <span key={weekday} role="gridcell" aria-selected={edge || inside}
                  className={`relative flex h-8 items-center justify-center ${band ? "bg-white/[0.08]" : ""} ${band && iso === low ? "rounded-l-md" : ""} ${band && iso === high ? "rounded-r-md" : ""}`}>
                  <button type="button" data-date={iso} tabIndex={iso === tabDay ? 0 : -1} disabled={off}
                    aria-label={date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
                    aria-current={iso === today ? "date" : undefined} aria-pressed={edge}
                    onClick={() => { setFocus(iso); onSelect(iso); }} onMouseEnter={() => setHover(iso)} onFocus={() => setHover(iso)} onKeyDown={(event) => onDayKey(event, date)}
                    className={`relative h-8 w-8 rounded-md text-[11.5px] tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-25
                      ${edge ? "bg-white font-semibold text-black" : inside ? "text-white hover:bg-white/15" : "text-gray-200 hover:bg-white/10"}`}>
                    {date.getDate()}
                    {iso === today && <span aria-hidden="true" className={`absolute bottom-1 left-1/2 h-0.5 w-0.5 -translate-x-1/2 rounded-full ${edge ? "bg-black" : "bg-emerald-300"}`} />}
                  </button>
                </span>;
              })}
            </div>)}
          </div>;
        })}
      </div>
    </div>
  );
}

