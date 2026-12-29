import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  HiOutlineEye, HiOutlineFolder, HiOutlineMagnifyingGlass, HiOutlineQueueList, HiOutlineTableCells, HiOutlineViewColumns,
} from "react-icons/hi2";
import { searchSource, type ExplorerSchema, type SearchRowHit, type SourceSearchResponse } from "../../../api/db";
import SearchBar from "../../../ui/SearchBar";
import ShortcutKey from "../../../ui/ShortcutKey";
import Skeleton from "../../../ui/Skeleton";
import RowHitItem from "./RowHitItem";

export type SearchTarget =
  | { type: "table"; database: string; table: string; namespace?: string }
  | { type: "schema"; database: string; namespace: string }
  | { type: "column"; database: string; table: string; namespace?: string; column: string }
  | { type: "row"; database: string; hit: SearchRowHit; query: string }
  | { type: "everywhere"; query: string };

type Suggestion = { id: string; group: string; icon: ReactNode; label: ReactNode; detail?: string; target: SearchTarget };

type GlobalSearchProps = {
  dbId: string | null;
  databases: ExplorerSchema[];
  /** Database searched for rows (the scoped one, or the database of the selected table). */
  activeDatabase: string | null;
  onNavigate: (target: SearchTarget) => void;
};

const MAX_LOCAL = 6;

function rank(name: string, needle: string): number {
  const value = name.toLowerCase();
  if (value === needle) return 0;
  if (value.startsWith(needle)) return 1;
  if (value.includes(needle)) return 2;
  return -1;
}

function Highlight({ text, needle }: { text: string; needle: string }) {
  const index = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (index < 0) return <>{text}</>;
  return <>{text.slice(0, index)}<mark className="rounded-sm bg-white/20 text-white">{text.slice(index, index + needle.length)}</mark>{text.slice(index + needle.length)}</>;
}

export default function GlobalSearch({ dbId, databases, activeDatabase, onNavigate }: GlobalSearchProps) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<SourceSearchResponse | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const needle = query.trim();

  // Ctrl/Cmd+K or "/" focuses the search from anywhere in the app.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.isContentEditable || target?.matches("input, textarea, select");
      if (((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") || (event.key === "/" && !typing)) {
        event.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        setOpen(true);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  // Quick server search while typing: catalog names plus exact (index-friendly) value matches.
  useEffect(() => {
    setRemote(null);
    if (!dbId || needle.length < 2) { setRemoteLoading(false); return; }
    const controller = new AbortController();
    setRemoteLoading(true);
    const timer = window.setTimeout(() => {
      searchSource(dbId, needle, "quick", { database: activeDatabase ?? undefined, signal: controller.signal })
        .then((result) => { if (!controller.signal.aborted) setRemote(result); })
        .catch(() => undefined)
        .finally(() => { if (!controller.signal.aborted) setRemoteLoading(false); });
    }, 350);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [dbId, needle, activeDatabase]);

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!needle) return [];
    const lower = needle.toLowerCase();
    const list: Suggestion[] = [];

    const tables = databases.flatMap((database) => database.tables.map((table) => ({ database: database.name, table })))
      .map((entry) => ({ ...entry, score: rank(entry.table.name, lower) }))
      .filter((entry) => entry.score >= 0)
      .sort((a, b) => a.score - b.score || a.table.name.length - b.table.name.length)
      .slice(0, MAX_LOCAL);
    for (const { database, table } of tables) {
      const isView = table.type === "view" || table.type === "materialized view";
      list.push({
        id: `t:${database}:${table.schema ?? ""}:${table.name}`, group: "Tables",
        icon: isView ? <HiOutlineEye /> : <HiOutlineTableCells />,
        label: <Highlight text={table.name} needle={needle} />,
        detail: [databases.length > 1 ? database : "", table.schema, isView ? table.type : ""].filter(Boolean).join(" · "),
        target: { type: "table", database, table: table.name, namespace: table.schema },
      });
    }

    const schemas = [...new Set(databases.flatMap((database) => database.tables.flatMap((table) => table.schema ? [`${database.name}\u0000${table.schema}`] : [])))]
      .map((key) => key.split("\u0000") as [string, string])
      .filter(([, schema]) => rank(schema, lower) >= 0)
      .slice(0, 3);
    for (const [database, schema] of schemas) {
      list.push({ id: `s:${database}:${schema}`, group: "Schemas", icon: <HiOutlineFolder />, label: <Highlight text={schema} needle={needle} />,
        detail: databases.length > 1 ? database : "schema", target: { type: "schema", database, namespace: schema } });
    }

    if (remote && remote.query === needle) {
      for (const column of remote.columns.slice(0, 4)) {
        list.push({
          id: `c:${column.schema ?? ""}:${column.table}:${column.column}`, group: "Columns", icon: <HiOutlineViewColumns />,
          label: <><span className="text-slate-400">{column.table}.</span><Highlight text={column.column} needle={needle} /></>,
          detail: column.dataType,
          target: { type: "column", database: remote.database, table: column.table, namespace: column.schema, column: column.column },
        });
      }
      remote.rows.forEach((hit, index) => {
        list.push({
          id: `r:${index}`, group: "Rows", icon: <HiOutlineQueueList />,
          label: <RowHitItem hit={hit} needle={needle} compact showTable />,
          target: { type: "row", database: remote.database, hit, query: needle },
        });
      });
    }

    list.push({
      id: "everywhere", group: "Search", icon: <HiOutlineMagnifyingGlass />,
      label: <>Search everywhere for “<span className="text-white">{needle}</span>”</>,
      detail: "Tables, columns and values across the database", target: { type: "everywhere", query: needle },
    });
    return list;
  }, [needle, databases, remote]);

  useEffect(() => { setActive(0); }, [needle]);

  const choose = (suggestion: Suggestion | undefined) => {
    if (!suggestion) return;
    onNavigate(suggestion.target);
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((index) => Math.min(index + 1, suggestions.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
    else if (event.key === "Enter") {
      event.preventDefault();
      // Shift+Enter always opens the full results page.
      if (event.shiftKey && needle) choose(suggestions[suggestions.length - 1]);
      else choose(suggestions[active]);
    } else if (event.key === "Escape") { setOpen(false); inputRef.current?.blur(); }
  };

  const showPanel = open && needle.length > 0 && suggestions.length > 0;
  let previousGroup = "";

  return (
    <div ref={containerRef} className="relative min-w-[200px] flex-1">
      <SearchBar
        ref={inputRef}
        label="Search tables, columns and rows"
        placeholder={dbId ? "Search tables, columns, values...  (Ctrl+K)" : "Select a source to search"}
        disabled={!dbId}
        value={query}
        role="combobox"
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showPanel ? `${listId}-${active}` : undefined}
        onFocus={() => setOpen(true)}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
        onKeyDown={onKeyDown}
      />
      {showPanel ? (
        <div className="absolute left-0 top-full z-50 mt-1 w-full min-w-[28rem] max-w-[40rem] overflow-hidden rounded-lg border border-white/10 bg-zinc-950/95 shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-md">
          <ul id={listId} role="listbox" aria-label="Search suggestions" className="max-h-[60vh] overflow-y-auto p-1">
            {suggestions.map((suggestion, index) => {
              const header = suggestion.group !== previousGroup ? suggestion.group : null;
              previousGroup = suggestion.group;
              return (
                <li key={suggestion.id} role="presentation">
                  {header ? <p className="px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wider text-slate-500">{header}</p> : null}
                  <div
                    id={`${listId}-${index}`}
                    role="option"
                    aria-selected={index === active}
                    onPointerMove={() => setActive(index)}
                    onPointerDown={(event) => { event.preventDefault(); choose(suggestion); }}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs ${index === active ? "bg-white/10 text-white" : "text-slate-200"}`}
                  >
                    <span aria-hidden="true" className="shrink-0 text-slate-400 [&>svg]:h-4 [&>svg]:w-4">{suggestion.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 truncate">{suggestion.label}</span>
                      {suggestion.detail ? <span className="block truncate text-[11px] text-slate-500">{suggestion.detail}</span> : null}
                    </span>
                    {index === active ? <ShortcutKey>↵</ShortcutKey> : null}
                  </div>
                </li>
              );
            })}
            {remote && remote.query === needle && remote.stats.partial && !remoteLoading ? (
              <li role="presentation" className="px-2.5 py-1.5 text-[11px] text-slate-500">Large tables are only matched exactly here; ⇧↵ searches them all.</li>
            ) : null}
            {remoteLoading ? (
              <li role="presentation" className="space-y-1 px-2.5 py-2" aria-label="Searching values">
                <Skeleton className="h-3 w-2/3" /><Skeleton className="h-3 w-1/2" />
              </li>
            ) : null}
          </ul>
          <p className="border-t border-white/10 px-3 py-1.5 text-[10px] text-slate-500">↑↓ to move · ↵ to open · ⇧↵ search everywhere · Esc to close</p>
        </div>
      ) : null}
    </div>
  );
}
