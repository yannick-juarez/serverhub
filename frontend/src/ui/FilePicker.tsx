import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { HiDocument, HiOutlineArrowRight, HiOutlineCheck, HiOutlineChevronDown, HiOutlineClock, HiOutlineMagnifyingGlass, HiOutlineSquares2X2 } from 'react-icons/hi2';
import ScrollArea from './ScrollArea';
import { revealInScrollArea } from './scrollArea';
import ShortcutKey from './ShortcutKey';
import { useContextMenu, type ContextMenuItem, type ContextMenuItems } from './useContextMenu';
import Skeleton from './Skeleton';
import { pushRecentFile, readRecentFiles, RECENT_FILES_MAX as RECENT_MAX } from './filePickerRecent';

/**
 * File picker of the top status bar: shows the file an app has open (coloured icon + name) and opens a large
 * dropdown to switch to another one: Recent, All, then the app's own sections (Address books, Graphs, Folders…).
 * Apps hand it to the header with `useAppHeader({ picker })`; it can also be rendered anywhere on its own.
 */
export type FilePickerAction = { label: string; icon?: ReactNode; disabled?: boolean; onSelect: () => void };
export type FilePickerSection = { id: string; label: string; icon?: ReactNode };
export type FilePickerItem = {
  id: string;
  name: string;
  /** Id of the section the item is listed in. */
  section: string;
  /** Icon drawn in `color`; a file icon by default. */
  icon?: ReactNode;
  color?: string;
  /** Second line: kind, size, last change… */
  detail?: string;
  /** Beside the name: a count, a status… */
  meta?: ReactNode;
  /** ISO date: orders Recent before the picker has any history. */
  updatedAt?: string;
  /** Extra words matched by the search. */
  keywords?: string;
  /** Shown on hover beside the item; choosing one closes the picker. */
  actions?: FilePickerAction[];
  /** Right click on the item: listed after Open and `actions`; choosing one closes the picker. */
  menu?: ContextMenuItems;
};
export type FilePickerProps = {
  /** What a file is called here, e.g. "Address books": accessible name and search placeholder. */
  label: string;
  items: FilePickerItem[];
  sections: FilePickerSection[];
  /** Ids of the open files: one, or several with `multiple`. */
  selected: string[];
  /** `additive`: ⌘/Ctrl-click, ⌘/Ctrl-Enter or a click on the check mark in a `multiple` picker, to add or remove the item instead of opening it alone. */
  onSelect: (id: string, options: { additive: boolean }) => void;
  multiple?: boolean;
  /** Trigger text when nothing is open: "Open file" by default. */
  placeholder?: string;
  /** Storage key remembering the files picked last in the active environment, for Recent. */
  recentKey?: string;
  /** Footer buttons: New…, Show all… */
  actions?: FilePickerAction[];
  /** The list is being read: the first time, the trigger shows a skeleton rather than the placeholder. */
  loading?: boolean;
  error?: string;
  /** Shown when there is no file at all. */
  emptyText?: string;
  disabled?: boolean;
  /** Called each time the picker opens: a chance to refresh the list. */
  onOpen?: () => void;
  /** ⌘/Ctrl+O opens the picker. On by default. */
  shortcut?: boolean;
};

/** The actions of an item, then its own menu; `before` runs ahead of whichever is chosen. */
const itemMenu = (item: FilePickerItem, before: () => void = () => undefined): ContextMenuItems => [
  ...(item.actions ?? []), { type: 'separator' } as const, ...(item.menu ?? []),
].map((entry) => !entry || !('onSelect' in entry) ? entry as ContextMenuItem | false : { ...entry, onSelect: () => { before(); entry.onSelect(); } });

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function FilePickerIcon({ item, className = 'h-4 w-4' }: { item?: Pick<FilePickerItem, 'icon' | 'color'>; className?: string }) {
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full ${className}`}
    style={{ color: item?.color ?? 'rgb(148 163 184)' }}>
    {item?.icon ?? <HiDocument />}
  </span>;
}

export default function FilePicker(props: FilePickerProps) {
  const { label, items, selected, placeholder = 'Open file', disabled, loading, shortcut = true } = props;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const current = useMemo(() => selected.map((id) => items.find((item) => item.id === id)).filter((item): item is FilePickerItem => !!item), [selected, items]);
  const first = current[0];
  // Until the first load ends, whether a file is open is unknown (part of the items may come early): the trigger does
  // not claim that none is. Later refreshes keep the placeholder. By label: the header reuses the picker between apps.
  const [loadedLabel, setLoadedLabel] = useState<string | null>(null);
  useEffect(() => { if (!loading) setLoadedLabel(label); }, [loading, label]);
  const pending = !!loading && !first && loadedLabel !== label;
  // Right click on the open file: its menu, without opening the list.
  const { openAt, menu } = useContextMenu('File actions');
  const names = current.length ? current.map((item) => item.name).join(', ') : pending ? 'Loading…' : placeholder;

  useEffect(() => {
    if (!shortcut || disabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'o' || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.defaultPrevented) return;
      event.preventDefault();
      buttonRef.current?.click();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcut, disabled]);

  return <Popover className="relative min-w-0">
    <PopoverButton ref={buttonRef} disabled={disabled} onContextMenu={(event) => { if (current.length === 1) openAt(event, itemMenu(first)); }} aria-label={`${label}: ${names}`}
      title={`${names}${shortcut ? ` (${isMac() ? '⌘' : 'Ctrl+'}O)` : ''}`}
      className="group flex max-w-80 items-center gap-2 rounded-md px-2 py-1 text-gray-200 outline-none hover:bg-white/10 focus-visible:ring-1 focus-visible:ring-white/40 disabled:opacity-50 data-[open]:bg-white/10">
      <FilePickerIcon item={first} />
      {pending ? <Skeleton className="h-3.5 w-28" />
        : <span className={`truncate font-semibold ${first ? '' : 'text-gray-400'}`}>{first?.name ?? placeholder}</span>}
      {current.length > 1 && <span className="shrink-0 rounded bg-white/10 px-1 text-[10px] tabular-nums text-gray-300">+{current.length - 1}</span>}
      <HiOutlineChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-gray-400 transition group-data-[open]:rotate-180" />
    </PopoverButton>
    <PopoverPanel anchor={{ to: 'bottom', gap: 6 }} transition
      className="z-[80] flex w-[min(46rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-white/10 bg-zinc-950/95 text-white shadow-2xl backdrop-blur-md transition duration-100 ease-out focus:outline-none data-[closed]:-translate-y-1 data-[closed]:opacity-0">
      {({ close }) => <FilePickerPanel {...props} close={close} />}
    </PopoverPanel>
    {menu}
  </Popover>;
}

type View = 'recent' | 'all' | string;

function FilePickerPanel({ label, items, sections, selected, onSelect, multiple, recentKey, actions, loading, error, emptyText, onOpen, close }: FilePickerProps & { close: () => void }) {
  const [query, setQuery] = useState('');
  const recentIds = useMemo(() => readRecentFiles(recentKey), [recentKey]);
  const hasRecent = !!recentKey || items.some((item) => item.updatedAt);
  const [view, setView] = useState<View>('all');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { openAt, openFrom, menu } = useContextMenu('File actions');
  const listId = useId();
  const multiKey = isMac() ? '⌘' : 'Ctrl';
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  // The panel mounts each time the picker opens.
  useEffect(() => { onOpenRef.current?.(); }, []);

  const recent = useMemo(() => {
    const byId = new Map(items.map((item) => [item.id, item]));
    const picked = recentIds.map((id) => byId.get(id)).filter((item): item is FilePickerItem => !!item);
    const rest = items.filter((item) => item.updatedAt && !recentIds.includes(item.id))
      .sort((a, b) => Date.parse(b.updatedAt!) - Date.parse(a.updatedAt!));
    return [...picked, ...rest].slice(0, RECENT_MAX);
  }, [items, recentIds]);

  // Groups listed on the right: one per section, or a single list for Recent. A search looks through everything.
  const groups = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    const match = (item: FilePickerItem) => !needle || `${item.name} ${item.detail ?? ''} ${item.keywords ?? ''}`.toLocaleLowerCase().includes(needle);
    if (view === 'recent' && !needle) return [{ id: 'recent', label: '', items: recent }];
    const shown = view === 'recent' || view === 'all' ? sections : sections.filter((section) => section.id === view);
    return shown.map((section) => ({ id: section.id, label: shown.length > 1 ? section.label : '', items: items.filter((item) => item.section === section.id && match(item)) }))
      .filter((group) => group.items.length);
  }, [view, query, recent, sections, items]);
  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const activeItem = flat.length ? flat[Math.min(active, flat.length - 1)] : undefined;

  // A new list starts on the open file when it is listed, else on the first one.
  useEffect(() => { setActive(Math.max(0, flat.findIndex((item) => selected.includes(item.id)))); }, [view, query]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (activeItem) revealInScrollArea(listRef.current?.querySelector(`[data-id="${CSS.escape(activeItem.id)}"]`));
  }, [activeItem]);

  const pick = (item: FilePickerItem, additive: boolean) => {
    const add = !!multiple && additive;
    if (!add || !selected.includes(item.id)) pushRecentFile(recentKey, item.id);
    onSelect(item.id, { additive: add });
    if (!add) close();
  };
  const runAction = (action: FilePickerAction) => { close(); action.onSelect(); };
  const menuOf = (item: FilePickerItem): ContextMenuItems => [
    { label: 'Open', icon: <HiOutlineArrowRight />, onSelect: () => pick(item, false) },
    multiple && { label: selected.includes(item.id) ? 'Remove from the ones shown' : 'Add to the ones shown', icon: <HiOutlineCheck />, hint: `${multiKey}-click`,
      onSelect: () => { pick(item, true); searchRef.current?.focus(); } },
    ...itemMenu(item, close),
  ];
  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if ((event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) && activeItem) {
      event.preventDefault();
      const row = listRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(activeItem.id)}"]`);
      if (row) openFrom(row, menuOf(activeItem), true);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!flat.length) return;
      setActive((index) => (Math.min(index, flat.length - 1) + (event.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length);
    } else if (event.key === 'Enter' && activeItem) {
      event.preventDefault();
      pick(activeItem, event.metaKey || event.ctrlKey);
    }
  };

  const count = (id: string) => items.filter((item) => item.section === id).length;
  const navButton = (id: View, text: string, icon: ReactNode, total?: number) => <button key={id} type="button" aria-pressed={view === id}
    onClick={() => setView(id)}
    className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${view === id ? 'bg-white/10 text-white' : 'text-gray-400 hover:bg-white/5 hover:text-white'}`}>
    <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full">{icon}</span>
    <span className="min-w-0 flex-1 truncate">{text}</span>
    {total !== undefined && <span className="shrink-0 text-[10px] tabular-nums text-gray-500">{total}</span>}
  </button>;

  return <>
    <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
      <HiOutlineMagnifyingGlass aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-500" />
      <input ref={searchRef} autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onKeyDown}
        role="combobox" aria-expanded="true" aria-controls={listId} aria-activedescendant={activeItem ? `${listId}-${activeItem.id}` : undefined}
        aria-label={`Search ${label.toLowerCase()}`} placeholder={`Search ${label.toLowerCase()}…`}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-gray-500" />
      {loading && <span role="status" aria-label="Loading" className="h-3 w-3 shrink-0 animate-spin rounded-full border border-gray-400 border-r-transparent" />}
      <ShortcutKey>Esc</ShortcutKey>
    </div>
    <div className="flex h-[min(26rem,60vh)] min-h-0">
      <nav aria-label={`${label} sections`} className="hidden min-h-0 w-44 shrink-0 flex-col border-r border-white/10 sm:flex">
        <ScrollArea label={`${label} sections`} role="presentation" focusable={false} className="flex-1" contentClassName="flex flex-col gap-0.5 p-2">
        {hasRecent && navButton('recent', 'Recent', <HiOutlineClock />)}
        {navButton('all', 'All', <HiOutlineSquares2X2 />, items.length)}
        {sections.length > 1 && <div className="mx-2 my-1.5 h-px bg-white/10" />}
        {sections.length > 1 && sections.map((section) => navButton(section.id, section.label, section.icon ?? <HiDocument />, count(section.id)))}
        </ScrollArea>
      </nav>
      <div ref={listRef} id={listId} role="listbox" aria-label={label} aria-multiselectable={multiple || undefined} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <ScrollArea label={label} role="presentation" focusable={false} className="flex-1" contentClassName="p-2">
        {error && <p role="alert" className="px-2 py-1.5 text-xs text-rose-300">{error}</p>}
        {!error && !loading && items.length === 0 && <p className="px-2 py-6 text-center text-xs text-gray-500">{emptyText ?? `No ${label.toLowerCase()} yet.`}</p>}
        {!error && items.length > 0 && flat.length === 0 && <p className="px-2 py-6 text-center text-xs text-gray-500">
          {query ? `Nothing matches “${query}”.` : view === 'recent' ? 'Nothing opened recently.' : 'Nothing here yet.'}
        </p>}
        {groups.map((group) => <div key={group.id} role="group" aria-label={group.label || undefined} className="mb-2 last:mb-0">
          {group.label && <h3 className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-widest text-gray-500">{group.label}</h3>}
          {group.items.map((item) => {
            const isSelected = selected.includes(item.id);
            const isActive = item === activeItem;
            return <div key={item.id} data-id={item.id} id={`${listId}-${item.id}`} role="option" aria-selected={isSelected}
              // The search keeps the focus, and the arrow keys with it, once the menu closes.
              onMouseDown={(event) => { if (event.button === 2) event.preventDefault(); }}
              onContextMenu={(event) => { setActive(flat.indexOf(item)); openAt(event, menuOf(item)); }}
              onMouseMove={() => { const index = flat.indexOf(item); if (index !== active) setActive(index); }}
              className={`group/item flex items-center gap-1 rounded-lg pr-1 transition ${isActive ? 'bg-white/10' : isSelected ? 'bg-white/[0.06]' : ''}`}>
              <button type="button" tabIndex={-1} onClick={(event) => pick(item, event.metaKey || event.ctrlKey)}
                title={multiple ? `${item.name}: click to open, ${multiKey}-click to ${isSelected ? 'remove it from' : 'add it to'} the ones shown` : item.name}
                className="flex min-w-0 flex-1 items-center gap-3 px-2 py-1.5 text-left">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/10 bg-white/[0.04]">
                  <FilePickerIcon item={item} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className={`truncate text-sm ${isSelected ? 'font-semibold text-white' : 'text-gray-200'}`}>{item.name}</span>
                    {item.meta !== undefined && <span className="shrink-0 text-[11px] tabular-nums text-gray-500">{item.meta}</span>}
                  </span>
                  {item.detail && <span className="block truncate text-[11px] text-gray-500">{item.detail}</span>}
                </span>
              </button>
              {item.actions?.map((action) => <button key={action.label} type="button" tabIndex={-1} disabled={action.disabled}
                aria-label={`${action.label}: ${item.name}`} title={action.label} onClick={() => runAction(action)}
                className={`rounded p-1.5 text-gray-500 hover:bg-white/10 hover:text-white disabled:hidden [&>svg]:h-3.5 [&>svg]:w-3.5 ${isActive ? 'opacity-100' : 'opacity-0 group-hover/item:opacity-100'}`}>
                {action.icon ?? action.label}
              </button>)}
              {/* A plain click on the mark adds or removes the item, like ⌘/Ctrl-click on its row; the search keeps the focus. */}
              {multiple ? <button type="button" tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item, true)}
                aria-label={`${isSelected ? 'Remove' : 'Add'}: ${item.name}`} title={isSelected ? 'Remove from the ones shown' : 'Add to the ones shown'}
                className={`shrink-0 rounded p-1 transition hover:bg-white/10 ${isSelected ? 'text-emerald-300' : `text-gray-500 hover:text-white ${isActive ? 'opacity-100' : 'opacity-0 group-hover/item:opacity-100'}`}`}>
                <HiOutlineCheck aria-hidden="true" className="h-4 w-4" />
              </button> : <HiOutlineCheck aria-hidden="true" className={`mx-1 h-4 w-4 shrink-0 text-emerald-300 ${isSelected ? '' : 'invisible'}`} />}
            </div>;
          })}
        </div>)}
        </ScrollArea>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-1 border-t border-white/10 px-2 py-1.5">
      {actions?.map((action) => <button key={action.label} type="button" disabled={action.disabled} onClick={() => runAction(action)}
        className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-gray-300 hover:bg-white/10 hover:text-white disabled:opacity-40 [&>svg]:h-3.5 [&>svg]:w-3.5">
        {action.icon}{action.label}
      </button>)}
      <span className="ml-auto hidden px-2 text-[11px] text-gray-500 sm:inline">
        ↑↓ to move · Enter to open{multiple ? ` · ${multiKey}-click or ✓ to add or remove` : ''}
      </span>
    </div>
    {menu}
  </>;
}
