import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { HiChevronDown, HiOutlineCalendarDays, HiOutlineClock } from "react-icons/hi2";
import Button from "./Button";
import Calendar from "./Calendar";
import PickerTrigger, { type PickerSize } from "./PickerTrigger";
import Popover from "./Popover";
import ScrollArea from "./ScrollArea";
import { revealInScrollArea } from "./scrollArea";
import Select from "./Select";
import {
  DEFAULT_RANGE_PRESETS, RELATIVE_UNITS, addDays, addMonths, datePart, describeDateRange, formatLocal, isoDate, isoDateTime, parseLocal, resolveDateRange, sameRange, startOfWeek, timePart, unitLabel,
  type DateRange, type RangePreset, type RelativeUnit,
} from "./dateRange";

const nowTime = () => isoDateTime(new Date()).slice(11, 16);
const openKeys = (open: () => void) => (event: KeyboardEvent<HTMLButtonElement>) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); open(); }
};
/** Focus the first element matching one of the selectors, once the popover is laid out. */
function useFocusOnOpen(open: boolean, ref: RefObject<HTMLElement | null>, selectors: string[]) {
  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      for (const selector of selectors) {
        const element = ref.current?.querySelector<HTMLElement>(selector);
        if (element) { element.focus({ preventScroll: true }); revealInScrollArea(element); return; }
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

function TimeInput({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label className="inline-flex items-center gap-1.5 rounded-md border border-white/15 bg-white/5 px-2 py-1 text-xs text-gray-200 focus-within:ring-2 focus-within:ring-emerald-300">
    <HiOutlineClock aria-hidden="true" className="h-3.5 w-3.5 text-gray-500" />
    <span className="sr-only">{label}</span>
    <input type="time" value={value} onChange={(event) => onChange(event.target.value)} className="bg-transparent tabular-nums text-white [color-scheme:dark] focus:outline-none" />
  </label>;
}

type CommonProps = {
  label: string;
  showLabel?: boolean;
  prefix?: string;
  /** Earliest and latest days that can be chosen, `YYYY-MM-DD`. */
  min?: string;
  max?: string;
  disabled?: boolean;
  size?: PickerSize;
  align?: "start" | "end";
  className?: string;
};

/**
 * One day, or a day and a time with withTime. The value is a local string: `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`,
 * empty when none. The month and the year of the calendar's title open grids to jump far.
 */
export default function DatePicker({ label, showLabel = false, prefix, value, onChange, withTime = false, placeholder = "Pick a date", clearable = true, min, max, disabled, size, align, className = "" }: CommonProps & {
  value: string;
  onChange: (value: string) => void;
  withTime?: boolean;
  placeholder?: string;
  clearable?: boolean;
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useFocusOnOpen(open, contentRef, ['[data-date][tabindex="0"]']);
  const close = () => { setOpen(false); triggerRef.current?.focus(); };
  const pick = (date: string) => {
    if (!withTime) { onChange(date); close(); return; }
    onChange(`${date}T${timePart(value) || nowTime()}`);
  };
  const display = value ? formatLocal(value) : "";

  return (
    <div className={`inline-flex min-w-0 flex-col gap-1.5 ${className}`}>
      {showLabel && <span aria-hidden="true" className="text-xs font-medium text-gray-200">{label}</span>}
      <PickerTrigger ref={triggerRef} open={open} disabled={disabled} size={size} popup="dialog" popupId={`${id}-popup`} icon={<HiOutlineCalendarDays />}
        label={`${label}: ${display || placeholder}`} prefix={prefix} placeholder={placeholder}
        onClick={() => setOpen(!open)} onKeyDown={openKeys(() => setOpen(true))} onClear={clearable ? () => onChange("") : undefined} clearLabel={`Clear ${label.toLowerCase()}`}>
        {display}
      </PickerTrigger>
      <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} align={align} id={`${id}-popup`} label={label}>
        {/* Native scrolling (ui-library styled): the calendar's arrow keys must not scroll the area too. */}
        <div ref={contentRef} className="flex min-h-0 flex-col"><ScrollArea label={label} role="presentation" focusable={false} inertia={false} contentClassName="space-y-3 p-3">
          <Calendar selected={value ? datePart(value) : undefined} min={min} max={max} zoom onSelect={pick} label={label} />
          <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
            <Button size="sm" variant="secondary" disabled={(!!min && isoDate(new Date()) < min) || (!!max && isoDate(new Date()) > max)}
              onClick={() => pick(isoDate(new Date()))}>Today</Button>
            {withTime && <TimeInput label={`${label}: time`} value={timePart(value)} onChange={(time) => time && onChange(`${value ? datePart(value) : isoDate(new Date())}T${time}`)} />}
            <span className="flex-1" />
            {withTime && <Button size="sm" onClick={close}>Done</Button>}
          </div>
        </ScrollArea></div>
      </Popover>
    </div>
  );
}

/**
 * The title of a calendar view ("21 – 27 December 2026") as a button that travels: it opens a calendar to choose
 * the day, the week or, for a month view, the month and year shown. The value is a `YYYY-MM-DD` day of the period;
 * a chosen month is given as its first day.
 */
export function DateTitlePicker({ label, title, value, onChange, period = "day", min, max, align, className = "" }: Pick<CommonProps, "label" | "min" | "max" | "align" | "className"> & {
  title: string;
  value: string;
  onChange: (value: string) => void;
  period?: "day" | "week" | "month";
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useFocusOnOpen(open, contentRef, ['[data-date][tabindex="0"]', '[data-cell][tabindex="0"]']);
  const pick = (date: string) => { onChange(date); setOpen(false); triggerRef.current?.focus(); };
  const today = isoDate(new Date());
  const monday = startOfWeek(parseLocal(value) ?? new Date());

  return <>
    <button ref={triggerRef} type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? `${id}-popup` : undefined}
      aria-label={`${title}, ${label.toLowerCase()}`} title={label} onClick={() => setOpen(!open)} onKeyDown={openKeys(() => setOpen(true))}
      className={`inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-sm font-semibold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${open ? "bg-white/10" : ""} ${className}`}>
      <span className="truncate">{title}</span>
      <HiChevronDown aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-gray-500 transition ${open ? "rotate-180" : ""}`} />
    </button>
    <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} align={align} id={`${id}-popup`} label={label}>
      <div ref={contentRef} className="flex min-h-0 flex-col"><ScrollArea label={label} role="presentation" focusable={false} inertia={false} contentClassName="space-y-3 p-3">
        <Calendar key={period} zoom pick={period === "month" ? "month" : "day"} initialMonth={value} min={min} max={max} onSelect={pick} label={label}
          {...(period === "week" ? { range: { from: isoDate(monday), to: isoDate(addDays(monday, 6)) } } : { selected: value })} />
        <div className="border-t border-white/10 pt-3">
          <Button size="sm" variant="secondary" disabled={(!!min && today < min) || (!!max && today > max)} onClick={() => pick(today)}>Today</Button>
        </div>
      </ScrollArea></div>
    </Popover>
  </>;
}

const unitOptions = (withTime: boolean) => RELATIVE_UNITS.filter((unit) => withTime || unit !== "minute").map((unit) => ({ value: unit, label: unitLabel(unit, 2) }));

/**
 * A span of time: quick ranges ("Last 7 days", "This month"…), any "Last N hours / days / weeks…",
 * or days picked on two calendars (with times when withTime). Relative choices stay relative: "Last 7 days" moves
 * with the clock. `null` is all time; read the instants with resolveDateRange or rangeToISO.
 */
export function DateRangePicker({ label, showLabel = false, prefix, value, onChange, presets = DEFAULT_RANGE_PRESETS, withTime = false, relative = true, allTimeLabel = "All time", clearable = false, min, max, disabled, size, align, className = "" }: CommonProps & {
  value: DateRange | null;
  onChange: (value: DateRange | null) => void;
  presets?: RangePreset[];
  withTime?: boolean;
  /** Offers "Last N units" with any N. */
  relative?: boolean;
  allTimeLabel?: string;
  /** A × back to all time. */
  clearable?: boolean;
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ from: "", to: "" });
  const [times, setTimes] = useState({ from: "00:00", to: "23:59" });
  const [dirty, setDirty] = useState(false);
  const [amount, setAmount] = useState("14");
  const [unit, setUnit] = useState<RelativeUnit>("day");
  const [months, setMonths] = useState<1 | 2>(2);
  useFocusOnOpen(open, contentRef, ['[data-preset][aria-pressed="true"]', "[data-preset]"]);

  const show = () => {
    const { from, to } = resolveDateRange(value);
    const end = to ?? (from ? new Date() : null);
    setDraft({ from: from ? isoDate(from) : "", to: end ? isoDate(end) : "" });
    setTimes({ from: from && withTime ? isoDateTime(from).slice(11) : "00:00", to: to && withTime ? isoDateTime(to).slice(11) : "23:59" });
    if (value?.type === "relative") { setAmount(String(value.amount)); setUnit(value.unit); }
    setDirty(false);
    setMonths(window.innerWidth >= 760 ? 2 : 1);
    setOpen(true);
  };
  const close = () => { setOpen(false); triggerRef.current?.focus(); };
  const commit = (next: DateRange | null) => { onChange(next); close(); };
  const absolute = (from: string, to: string): DateRange => withTime
    ? { type: "absolute", from: from ? `${from}T${times.from}` : "", to: to ? `${to}T${times.to}` : "" }
    : { type: "absolute", from, to };
  const pick = (date: string) => {
    setDirty(true);
    if (!draft.from || draft.to) { setDraft({ from: date, to: "" }); return; }
    const [from, to] = date < draft.from ? [date, draft.from] : [draft.from, date];
    setDraft({ from, to });
    if (!withTime) commit({ type: "absolute", from, to });
  };
  const apply = () => {
    if (!dirty) { close(); return; }
    if (draft.from) commit(absolute(draft.from, draft.to || draft.from));
  };
  const count = Math.floor(Number(amount));
  const validAmount = Number.isFinite(count) && count >= 1 && count <= 9999;
  const applyRelative = () => { if (validAmount) commit({ type: "relative", amount: count, unit }); };
  const display = describeDateRange(value, allTimeLabel);
  const pending = draft.from && !draft.to;
  const initialMonth = months === 2 ? isoDate(addMonths(new Date(`${draft.to || draft.from || isoDate(new Date())}T12:00`), -1)) : draft.from || undefined;

  return (
    <div className={`inline-flex min-w-0 flex-col gap-1.5 ${className}`}>
      {showLabel && <span aria-hidden="true" className="text-xs font-medium text-gray-200">{label}</span>}
      <PickerTrigger ref={triggerRef} open={open} disabled={disabled} size={size} popup="dialog" popupId={`${id}-popup`} icon={<HiOutlineCalendarDays />}
        active={value !== null} label={`${label}: ${display}`} prefix={prefix}
        onClick={() => (open ? setOpen(false) : show())} onKeyDown={openKeys(show)} onClear={clearable && value ? () => onChange(null) : undefined} clearLabel={`Clear ${label.toLowerCase()}`}>
        {display}
      </PickerTrigger>
      <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} align={align} id={`${id}-popup`} label={label}>
        <div ref={contentRef} className="flex min-h-0 flex-col"><ScrollArea label={label} role="presentation" focusable={false} inertia={false} contentClassName="flex flex-col sm:flex-row">
          {/* As tall as the calendars, never taller: the quick ranges scroll, "Last…" stays at the bottom. */}
          <div className="relative shrink-0 border-b border-white/10 sm:w-44 sm:border-b-0 sm:border-r">
          <div className="flex flex-col gap-0.5 p-2 sm:absolute sm:inset-0">
            <span className="shrink-0 px-2 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wider text-gray-500">Quick ranges</span>
            <ScrollArea label="Quick ranges" role="presentation" focusable={false} className="sm:flex-1" contentClassName="grid grid-cols-2 gap-0.5 sm:grid-cols-1">
              {presets.map((preset) => {
                const on = sameRange(preset.value, value);
                return <button key={preset.label} type="button" data-preset="" aria-pressed={on} onClick={() => commit(preset.value)}
                  className={`rounded-md px-2 py-1.5 text-left text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${on ? "bg-white text-black" : "text-gray-300 hover:bg-white/10 hover:text-white"}`}>{preset.label}</button>;
              })}
            </ScrollArea>
            {relative && <form className="mt-2 shrink-0 space-y-1.5 border-t border-white/10 px-1 pt-2" onSubmit={(event) => { event.preventDefault(); applyRelative(); }}>
              <span className="block px-1 text-[10px] font-semibold uppercase tracking-wider text-gray-500">Last…</span>
              <div className="flex items-center gap-1">
                <input type="number" min={1} max={9999} value={amount} aria-label="How many" onChange={(event) => setAmount(event.target.value)}
                  className="h-7 w-14 rounded-md border border-white/15 bg-white/5 px-2 text-xs tabular-nums text-white focus:outline-none focus:ring-2 focus:ring-emerald-300" />
                <Select label="Unit" size="sm" value={unit} options={unitOptions(withTime)} onChange={setUnit} className="min-w-0 flex-1" />
              </div>
              <Button type="submit" size="sm" variant="secondary" className="w-full" disabled={!validAmount}>Last {validAmount ? count : "N"} {unitLabel(unit, validAmount ? count : 2)}</Button>
            </form>}
          </div>
          </div>
          <div className="flex min-w-0 flex-col gap-3 p-3">
            <Calendar months={months} range={draft} min={min} max={max} initialMonth={initialMonth} onSelect={pick} label={`${label}: days`} />
            {withTime && <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-400">
              <span>From</span><TimeInput label="Start time" value={times.from} onChange={(time) => { if (time) { setTimes({ ...times, from: time }); setDirty(true); } }} />
              <span>to</span><TimeInput label="End time" value={times.to} onChange={(time) => { if (time) { setTimes({ ...times, to: time }); setDirty(true); } }} />
            </div>}
            <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
              <span role="status" className="min-w-0 flex-1 truncate text-[11px] text-gray-400">
                {!draft.from ? "Click a first day." : pending ? `From ${formatLocal(draft.from)} — click the last day.` : describeDateRange(absolute(draft.from, draft.to))}
              </span>
              <Button size="sm" variant="secondary" onClick={close}>Cancel</Button>
              <Button size="sm" disabled={!draft.from} onClick={apply}>Apply</Button>
            </div>
          </div>
        </ScrollArea></div>
      </Popover>
    </div>
  );
}
