import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { HiCheck, HiOutlineMagnifyingGlass } from "react-icons/hi2";
import ScrollArea from "./ScrollArea";
import { revealInScrollArea } from "./scrollArea";

export type PickerOption<T extends string = string> = {
  value: T;
  label: string;
  description?: string;
  icon?: ReactNode;
  /** A CSS color, shown as a dot (statuses, tags). */
  color?: string;
  /** A figure shown on the right, e.g. how many rows have this value. */
  count?: number;
  disabled?: boolean;
  /** Consecutive options with the same group are shown under its heading. */
  group?: string;
  /** Extra words the search matches. */
  keywords?: string;
};

type BaseProps<T extends string> = {
  options: PickerOption<T>[];
  /** Accessible name of the list. */
  label: string;
  /** Shows a filter field; on by default from 8 options. */
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyText?: string;
  autoFocus?: boolean;
  className?: string;
  /** Height of the scrolling rows, e.g. "max-h-72". */
  listClassName?: string;
  monospace?: boolean;
  /** Called after a choice in single mode, and on Tab: a dropdown closes there. */
  onDone?: () => void;
};
type SingleProps<T extends string> = BaseProps<T> & { multiple?: false; value: T | null | undefined; onChange: (value: T) => void };
type MultipleProps<T extends string> = BaseProps<T> & {
  multiple: true;
  value: T[];
  onChange: (value: T[]) => void;
  /** "All" and "None" above the rows; on by default. */
  bulkActions?: boolean;
};
export type OptionListProps<T extends string> = SingleProps<T> | MultipleProps<T>;

const fold = (text: string): string => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function Highlight({ text, query }: { text: string; query: string }) {
  const index = query ? fold(text).indexOf(fold(query)) : -1;
  if (index < 0 || fold(text).length !== text.length) return <>{text}</>;
  return <>{text.slice(0, index)}<mark className="rounded-sm bg-amber-300/25 text-inherit">{text.slice(index, index + query.length)}</mark>{text.slice(index + query.length)}</>;
}

/**
 * A filterable list of options, single or multiple choice. Used inline (a column picker, a settings panel)
 * or inside Select / MultiSelect. Keyboard: arrows, Home/End, PageUp/PageDown, Enter to choose (toggle in multiple
 * mode, Space too when there is no search field), Alt+Enter keeps only the active row, Shift+click selects a span.
 */
export default function OptionList<T extends string>(props: OptionListProps<T>) {
  const { options, label, searchPlaceholder = "Filter…", emptyText = "No match.", autoFocus = false, className = "", listClassName = "max-h-72", monospace = false, onDone } = props;
  const searchable = props.searchable ?? options.length >= 8;
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const lastClicked = useRef<number | null>(null);
  const typeahead = useRef({ text: "", at: 0 });
  const [query, setQuery] = useState("");

  const selected = useMemo(() => new Set<string>(props.multiple ? props.value : props.value ? [props.value] : []), [props.multiple, props.value]);
  const shown = useMemo(() => {
    const needle = fold(query.trim());
    if (!needle) return options;
    return options.filter((option) => fold(`${option.label} ${option.description ?? ""} ${option.keywords ?? ""} ${option.value}`).includes(needle));
  }, [options, query]);
  const enabled = (index: number) => !!shown[index] && !shown[index].disabled;

  const [active, setActive] = useState(() => Math.max(0, shown.findIndex((option) => selected.has(option.value) && !option.disabled)));
  // The list changed under the active row (typing a filter): back to the first available row.
  useEffect(() => { setActive((current) => (enabled(current) ? current : Math.max(0, shown.findIndex((option) => !option.disabled)))); }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { revealInScrollArea(listRef.current?.querySelector(`[data-index="${active}"]`)); }, [active]);
  useEffect(() => {
    if (!autoFocus) return;
    const frame = window.requestAnimationFrame(() => (searchable ? inputRef.current : listRef.current)?.focus({ preventScroll: true }));
    return () => window.cancelAnimationFrame(frame);
  }, [autoFocus, searchable]);

  /** Keeps the options' order; values that are no longer offered stay selected at the end. */
  const emit = (next: Set<string>) => {
    if (!props.multiple) return;
    const known = options.filter((option) => next.has(option.value)).map((option) => option.value);
    const unknown = props.value.filter((value) => next.has(value) && !options.some((option) => option.value === value));
    props.onChange([...known, ...unknown]);
  };

  const choose = (index: number, event?: { shiftKey?: boolean; altKey?: boolean }) => {
    const option = shown[index];
    if (!option || option.disabled) return;
    setActive(index);
    if (!props.multiple) { props.onChange(option.value); onDone?.(); return; }
    if (event?.altKey) { emit(new Set([option.value])); return; }
    const next = new Set(selected);
    const turnOn = !selected.has(option.value);
    const from = event?.shiftKey && lastClicked.current !== null ? Math.min(lastClicked.current, index) : index;
    const to = event?.shiftKey && lastClicked.current !== null ? Math.max(lastClicked.current, index) : index;
    for (let position = from; position <= to; position += 1) {
      const item = shown[position];
      if (!item || item.disabled) continue;
      if (turnOn) next.add(item.value); else next.delete(item.value);
    }
    lastClicked.current = index;
    emit(next);
  };

  const move = (delta: number, absolute?: number) => {
    if (!shown.length) return;
    let index = absolute ?? active + delta;
    const step = absolute !== undefined ? (absolute === 0 ? 1 : -1) : delta > 0 ? 1 : -1;
    index = Math.max(0, Math.min(shown.length - 1, index));
    while (!enabled(index) && index >= 0 && index < shown.length) index += step;
    if (enabled(index)) setActive(index);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.floor((listRef.current?.clientHeight ?? 280) / 32));
    switch (event.key) {
      case "ArrowDown": event.preventDefault(); move(1); return;
      case "ArrowUp": event.preventDefault(); move(-1); return;
      case "PageDown": event.preventDefault(); move(page); return;
      case "PageUp": event.preventDefault(); move(-page); return;
      case "Home": if (!searchable) { event.preventDefault(); move(0, 0); } return;
      case "End": if (!searchable) { event.preventDefault(); move(0, shown.length - 1); } return;
      case "Enter": event.preventDefault(); choose(active, { altKey: event.altKey }); return;
      case "Tab": if (onDone) { event.preventDefault(); onDone(); } return;
      case " ":
        if (!searchable) { event.preventDefault(); choose(active); }
        return;
    }
    if (!searchable && event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      const now = Date.now();
      typeahead.current = { text: (now - typeahead.current.at > 700 ? "" : typeahead.current.text) + fold(event.key), at: now };
      const start = typeahead.current.text.length === 1 ? active + 1 : active;
      const order = [...shown.keys()].map((offset) => (start + offset) % shown.length);
      const match = order.find((index) => enabled(index) && fold(shown[index].label).startsWith(typeahead.current.text));
      if (match !== undefined) setActive(match);
    }
  };

  const shownEnabled = shown.filter((option) => !option.disabled);
  const selectedCount = options.filter((option) => selected.has(option.value)).length;
  const bulk = props.multiple && (props.bulkActions ?? true);
  const link = "rounded px-1.5 py-0.5 text-[11px] text-gray-400 transition hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent";
  const activeId = shown[active] ? `${id}-option-${active}` : undefined;
  const listboxId = `${id}-listbox`;

  return (
    <div className={`flex min-h-0 flex-col ${className}`} onKeyDown={onKeyDown}>
      {searchable && <div className="relative shrink-0 border-b border-white/10">
        <HiOutlineMagnifyingGlass aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-500" />
        <input ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls={listboxId} aria-activedescendant={activeId} aria-autocomplete="list"
          aria-label={`${label}: filter`} value={query} placeholder={searchPlaceholder} spellCheck={false} autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
          data-clear-on-escape="" onKeyDown={(event) => { if (event.key === "Escape" && query) { event.preventDefault(); event.stopPropagation(); setQuery(""); } }}
          className="w-full bg-transparent py-2 pl-8 pr-3 text-xs text-white placeholder:text-gray-500 focus:outline-none" />
      </div>}
      {bulk && <div className="flex shrink-0 items-center gap-1 border-b border-white/10 px-2 py-1">
        <span className="flex-1 text-[11px] text-gray-500">{selectedCount ? `${selectedCount} of ${options.length} selected` : "None selected"}</span>
        <button type="button" tabIndex={-1} className={link} onMouseDown={(event) => event.preventDefault()}
          disabled={shownEnabled.every((option) => selected.has(option.value))}
          onClick={() => emit(new Set([...selected, ...shownEnabled.map((option) => option.value)]))}>{query ? "All shown" : "All"}</button>
        <button type="button" tabIndex={-1} className={link} onMouseDown={(event) => event.preventDefault()}
          disabled={!shown.some((option) => selected.has(option.value))}
          onClick={() => { const next = new Set(selected); shown.forEach((option) => next.delete(option.value)); emit(next); }}>None</button>
      </div>}
      <div ref={listRef} id={listboxId} role="listbox" aria-label={label} aria-multiselectable={props.multiple || undefined}
        tabIndex={searchable ? -1 : 0} aria-activedescendant={searchable ? undefined : activeId}
        className="flex min-h-0 flex-col focus:outline-none">
        {/* The listbox keeps the focus outside the scrolled area, so arrow keys move the active row and never scroll twice. */}
        <ScrollArea label={label} role="presentation" focusable={false} className={listClassName} contentClassName="p-1">
        {shown.length === 0 && <p className="px-2.5 py-3 text-center text-[11px] text-gray-500">{emptyText}</p>}
        {shown.map((option, index) => {
          const on = selected.has(option.value);
          const heading = option.group && option.group !== shown[index - 1]?.group;
          return <Fragment key={option.value}>
            {heading && <div role="presentation" className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wider text-gray-500">{option.group}</div>}
            <div id={`${id}-option-${index}`} data-index={index} role="option" aria-selected={on} aria-disabled={option.disabled || undefined}
              onMouseMove={() => { if (!option.disabled && active !== index) setActive(index); }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event: MouseEvent) => choose(index, event)}
              className={`group flex min-h-8 cursor-pointer select-none items-center gap-2 rounded-md px-2 py-1.5 ${index === active ? "bg-white/10 text-white" : "text-gray-200"} ${option.disabled ? "cursor-not-allowed opacity-40" : ""}`}>
              {props.multiple && <span aria-hidden="true" className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition ${on ? "border-white bg-white text-black" : "border-white/25 bg-white/5"}`}>
                {on && <HiCheck className="h-3 w-3" />}
              </span>}
              {option.color && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: option.color }} />}
              {option.icon && <span aria-hidden="true" className="flex h-4 w-4 shrink-0 items-center justify-center text-gray-400 [&>svg]:h-3.5 [&>svg]:w-3.5">{option.icon}</span>}
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${monospace ? "font-mono text-[11px]" : ""}`}><Highlight text={option.label} query={query.trim()} /></span>
                {option.description && <span className="block truncate text-[11px] text-gray-500">{option.description}</span>}
              </span>
              {props.multiple && !option.disabled && <button type="button" tabIndex={-1} aria-hidden="true" title="Select only this one (Alt+Enter)"
                onMouseDown={(event) => event.preventDefault()} onClick={(event) => { event.stopPropagation(); choose(index, { altKey: true }); }}
                className={`shrink-0 rounded px-1.5 text-[10.5px] text-gray-400 transition-opacity hover:bg-white/10 hover:text-white ${index === active ? "opacity-100" : "opacity-0"}`}>Only</button>}
              {option.count !== undefined && <span className="shrink-0 tabular-nums text-[11px] text-gray-500">{option.count.toLocaleString("en-US")}</span>}
              {!props.multiple && <HiCheck aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 text-emerald-300 ${on ? "" : "invisible"}`} />}
            </div>
          </Fragment>;
        })}
        </ScrollArea>
      </div>
    </div>
  );
}
