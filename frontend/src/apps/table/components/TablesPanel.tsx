import { useState } from "react";
import { LuChevronDown, LuChevronRight, LuEye, LuFolder, LuLayers, LuTable } from "react-icons/lu";
import { HiOutlineDatabase } from "react-icons/hi";
import Alert from "../../../ui/Alert";
import ScrollArea from "../../../ui/ScrollArea";
import SearchBar from "../../../ui/SearchBar";
import Skeleton from "../../../ui/Skeleton";
import { ExplorerSchema, ExplorerTable } from "../../../api/db";
import { SelectedTable, sameTable } from "./types";
import type { SqlEngine } from "./tableUtils";

type TablesPanelProps = {
  schemaFilter: string;
  explorerSchemas: ExplorerSchema[];
  filteredSchemas: ExplorerSchema[];
  isLoadingExplorer: boolean;
  explorerError: string;
  selectedTable: SelectedTable | null;
  /** The connection names a database: show its schemas and tables directly. */
  scoped: boolean;
  engine: SqlEngine;
  onSchemaFilterChange: (value: string) => void;
  onSelectTable: (database: string, table: string, namespace?: string) => void;
};

const TYPE_LABEL: Partial<Record<NonNullable<ExplorerTable["type"]>, string>> = {
  view: "view",
  "materialized view": "mview",
  "foreign table": "foreign",
  "partitioned table": "partitioned",
};

/** Groups tables by PostgreSQL schema, keeping the server's order (public first). */
function groupBySchema(tables: ExplorerTable[]): Array<{ schema: string | null; tables: ExplorerTable[] }> {
  const groups = new Map<string, ExplorerTable[]>();
  for (const table of tables) {
    const key = table.schema ?? "";
    groups.set(key, [...(groups.get(key) ?? []), table]);
  }
  return [...groups].map(([schema, items]) => ({ schema: schema || null, tables: items }));
}

const TablesPanel = ({
  schemaFilter,
  explorerSchemas,
  filteredSchemas,
  isLoadingExplorer,
  explorerError,
  selectedTable,
  scoped,
  engine,
  onSchemaFilterChange,
  onSelectTable,
}: TablesPanelProps) => {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const filtering = schemaFilter.trim().length > 0;
  const toggle = (key: string) => setCollapsed((previous) => {
    const next = new Set(previous);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const isOpen = (key: string) => filtering || !collapsed.has(key);

  const scopedDatabase = scoped ? explorerSchemas[0] : undefined;
  const tableCount = filteredSchemas.reduce((total, database) => total + database.tables.length, 0);

  const renderTable = (database: string, table: ExplorerTable) => {
    const candidate: SelectedTable = table.schema ? { schema: database, table: table.name, namespace: table.schema } : { schema: database, table: table.name };
    const isSelected = sameTable(selectedTable, candidate);
    const typeLabel = table.type ? TYPE_LABEL[table.type] : undefined;
    const Icon = table.type === "view" || table.type === "materialized view" ? LuEye : LuTable;

    return (
      <button
        key={`${database}:${table.schema ?? ""}:${table.name}`}
        onClick={() => onSelectTable(database, table.name, table.schema)}
        title={table.schema ? `${table.schema}.${table.name}` : table.name}
        className={`flex w-full items-center gap-2 rounded-md border px-2 py-1 text-left text-xs transition ${
          isSelected
            ? "border-white/20 bg-white/10 text-white"
            : "border-transparent text-slate-300 hover:bg-white/5 hover:text-white"
        }`}
      >
        <Icon className="shrink-0 text-sm opacity-60" />
        <span className="truncate">{table.name}</span>
        {typeLabel ? <span className="ml-auto shrink-0 rounded bg-white/5 px-1 text-[10px] text-slate-400">{typeLabel}</span> : null}
      </button>
    );
  };

  /** A database's contents: schema groups for PostgreSQL, a flat list for MySQL. */
  const renderContents = (database: ExplorerSchema) => {
    if (database.error) {
      return <p className="px-1 text-[11px] text-rose-300">{database.error}</p>;
    }
    if (database.tables.length === 0) {
      return <p className="px-1 text-[11px] text-slate-500">{filtering ? "No matching tables" : "No tables"}</p>;
    }
    if (engine === "mysql") {
      return <div className="space-y-1">{database.tables.map((table) => renderTable(database.name, table))}</div>;
    }
    return (
      <div className="space-y-1">
        {groupBySchema(database.tables).map((group) => {
          const key = `${database.name}::${group.schema ?? ""}`;
          const open = isOpen(key);
          return (
            <div key={key}>
              <button
                onClick={() => toggle(key)}
                className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-[11px] font-medium uppercase tracking-wide text-slate-400 hover:text-slate-200"
              >
                {open ? <LuChevronDown /> : <LuChevronRight />}
                <LuFolder className="opacity-70" />
                <span className="truncate normal-case">{group.schema ?? "tables"}</span>
                <span className="ml-auto text-[10px] font-normal normal-case text-slate-500">{group.tables.length}</span>
              </button>
              {open ? <div className="mt-1 space-y-1 pl-3">{group.tables.map((table) => renderTable(database.name, table))}</div> : null}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <aside aria-label="Tables" className="flex w-full max-w-xs shrink-0 flex-col overflow-hidden border-r border-white/10 bg-black">
      <div className="space-y-3 px-3 pt-3">
        <div className="flex items-center gap-2">
          <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-white">
            {scoped ? <HiOutlineDatabase aria-hidden="true" className="shrink-0 text-slate-400" /> : null}
            <span className="truncate">{scoped ? scopedDatabase?.name ?? "Database" : "Databases"}</span>
          </h2>
        </div>

        <SearchBar
          label={scoped ? "Filter schemas and tables" : "Filter databases and tables"}
          placeholder={scoped ? "Filter schemas and tables..." : "Filter databases and tables..."}
          value={schemaFilter}
          onChange={(e) => onSchemaFilterChange(e.target.value)}
        />
      </div>

      <div className="mt-3 flex items-center justify-between px-4 py-1">
        <h3 className="text-[11px] uppercase tracking-wider text-slate-400">{scoped ? "Tables" : "Databases"}</h3>
        <span className="text-[11px] text-slate-500">{scoped ? tableCount : filteredSchemas.length}</span>
      </div>
      <ScrollArea label={scoped ? "Schemas and tables" : "Databases"} className="flex-1" contentClassName="space-y-1 px-2 pb-3">
        {isLoadingExplorer ? (
          <div className="space-y-1.5 px-1" aria-busy="true" aria-label="Loading tables">
            {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-6 w-full" />)}
          </div>
        ) : null}
        {explorerError ? (
          <Alert tone="danger" title="Unable to load tables">{explorerError}</Alert>
        ) : null}

        {scoped
          ? filteredSchemas.map((database) => <div key={database.name} className="px-1 py-1">{renderContents(database)}</div>)
          : filteredSchemas.map((database) => {
            const key = `db::${database.name}`;
            const open = isOpen(key);
            return (
              <div key={database.name} className="rounded-lg border border-white/10 px-2 py-1.5">
                <button onClick={() => toggle(key)} className="flex w-full items-center gap-2 px-1 py-1 text-left">
                  {open ? <LuChevronDown className="text-slate-400" /> : <LuChevronRight className="text-slate-400" />}
                  <LuLayers className="text-slate-400" />
                  <span className="truncate text-sm font-semibold text-white">{database.name}</span>
                  <span className="ml-auto shrink-0 text-[11px] text-slate-400">
                    {database.error ? "unavailable" : `${database.tables.length} tables`}
                  </span>
                </button>
                {open ? <div className="mt-1 pl-2">{renderContents(database)}</div> : null}
              </div>
            );
          })}

        {!isLoadingExplorer && !explorerError && explorerSchemas.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-400">No databases or tables found.</p>
        ) : null}
        {!isLoadingExplorer && !explorerError && explorerSchemas.length > 0 && filtering && !scoped && filteredSchemas.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-400">No matches for &quot;{schemaFilter}&quot;</p>
        ) : null}
      </ScrollArea>
    </aside>
  );
};

export default TablesPanel;
