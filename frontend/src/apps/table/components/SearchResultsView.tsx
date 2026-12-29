import { useEffect, useMemo, useState } from "react";
import {
  HiOutlineArrowPath, HiOutlineArrowRight, HiOutlineEye, HiOutlineFolder, HiOutlineMagnifyingGlass, HiOutlineTableCells,
  HiOutlineViewColumns, HiOutlineXMark,
} from "react-icons/hi2";
import { searchSource, type SearchRowHit, type SourceSearchResponse } from "../../../api/db";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import EmptyState from "../../../ui/EmptyState";
import IconButton from "../../../ui/IconButton";
import ScrollArea from "../../../ui/ScrollArea";
import Skeleton from "../../../ui/Skeleton";
import RowHitItem, { Highlighted } from "./RowHitItem";
import type { SearchTarget } from "./GlobalSearch";

type SearchResultsViewProps = {
  dbId: string;
  query: string;
  database?: string;
  onNavigate: (target: SearchTarget) => void;
  /** Opens every match of one table at once. */
  onOpenTableMatches: (database: string, hits: SearchRowHit[], query: string) => void;
  onClose: () => void;
};

const sectionTitle = "text-[11px] font-medium uppercase tracking-wider text-slate-400";
const chip = "inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-slate-200 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40";

/** Full search results: catalog matches, then row matches grouped by table with direct jumps. */
export default function SearchResultsView({ dbId, query, database, onNavigate, onOpenTableMatches, onClose }: SearchResultsViewProps) {
  const [result, setResult] = useState<SourceSearchResponse | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    searchSource(dbId, query, "full", { database, signal: controller.signal })
      .then((response) => { if (!controller.signal.aborted) setResult(response); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Search failed."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [dbId, query, database, attempt]);

  const groups = useMemo(() => {
    const byTable = new Map<string, { schema?: string; table: string; hits: SearchRowHit[]; columns: Set<string> }>();
    for (const hit of result?.rows ?? []) {
      const key = `${hit.schema ?? ""}.${hit.table}`;
      const group = byTable.get(key) ?? { schema: hit.schema, table: hit.table, hits: [], columns: new Set<string>() };
      group.hits.push(hit);
      hit.matched.forEach((column) => group.columns.add(column));
      byTable.set(key, group);
    }
    return [...byTable.values()].sort((a, b) => b.hits.length - a.hits.length);
  }, [result]);

  const empty = result && !result.tables.length && !result.columns.length && !result.schemas.length && !result.rows.length;

  return (
    <section aria-label={`Search results for ${query}`} className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-white/10">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-white/10 px-3 py-2">
        <HiOutlineMagnifyingGlass aria-hidden="true" className="h-4 w-4 text-slate-400" />
        <h2 className="text-sm font-semibold">Results for “{query}”</h2>
        {result ? <span className="text-xs text-slate-400">
          {result.rows.length} row{result.rows.length === 1 ? "" : "s"} in {groups.length} table{groups.length === 1 ? "" : "s"} · {result.stats.tablesSearched}/{result.stats.tablesTotal} tables searched · {result.stats.durationMs} ms
        </span> : null}
        <div className="ml-auto flex items-center gap-1">
          <IconButton icon={<HiOutlineArrowPath className={loading ? "animate-spin motion-reduce:animate-none" : ""} />} sizeClassName="h-7 w-7"
            className="border-white/10 bg-white/5 text-slate-300 enabled:hover:bg-white/10 disabled:opacity-30" disabled={loading}
            onClick={() => setAttempt((value) => value + 1)} title="Search again" aria-label="Search again" />
          <IconButton icon={<HiOutlineXMark />} sizeClassName="h-7 w-7" className="border-white/10 bg-white/5 text-slate-300 hover:bg-white/10"
            onClick={onClose} title="Close results" aria-label="Close results" />
        </div>
      </div>

      <ScrollArea label="Search results" className="min-h-0 flex-1" contentClassName="space-y-6 p-4">
        {loading && !result ? (
          <div className="space-y-2" aria-busy="true" aria-label="Searching">
            <Skeleton className="h-4 w-48" />
            {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-10 w-full" />)}
          </div>
        ) : null}
        {error ? <Alert tone="danger" title="Search failed" action={<Button size="sm" variant="secondary" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>}>{error}</Alert> : null}
        {result?.stats.partial ? (
          <Alert tone="warning" title="Partial results">
            {result.stats.tablesSkipped > 0 ? `${result.stats.tablesSkipped} table(s) were skipped (timeout or permission). ` : ""}
            The search stops after a time budget to protect the database; large tables are only matched on exact values. Refine the text for more precise results.
          </Alert>
        ) : null}
        {empty ? <EmptyState icon={<HiOutlineMagnifyingGlass />} title="No results" description="No table, column or value matches this text." /> : null}

        {result && (result.tables.length > 0 || result.schemas.length > 0) ? (
          <div className="space-y-2">
            <h3 className={sectionTitle}>Tables & schemas</h3>
            <div className="flex flex-wrap gap-2">
              {result.tables.map((table) => (
                <button key={`${table.schema ?? ""}.${table.name}`} type="button" className={chip}
                  onClick={() => onNavigate({ type: "table", database: result.database, table: table.name, namespace: table.schema })}>
                  {table.type === "view" ? <HiOutlineEye aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" /> : <HiOutlineTableCells aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />}
                  {table.schema && table.schema !== "public" ? <span className="text-slate-500">{table.schema}.</span> : null}
                  <Highlighted text={table.name} needle={query} />
                </button>
              ))}
              {result.schemas.map((schema) => (
                <button key={`schema:${schema}`} type="button" className={chip}
                  onClick={() => onNavigate({ type: "schema", database: result.database, namespace: schema })}>
                  <HiOutlineFolder aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" /><Highlighted text={schema} needle={query} /><span className="text-slate-500">schema</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {result && result.columns.length > 0 ? (
          <div className="space-y-2">
            <h3 className={sectionTitle}>Columns</h3>
            <div className="flex flex-wrap gap-2">
              {result.columns.map((column) => (
                <button key={`${column.schema ?? ""}.${column.table}.${column.column}`} type="button" className={chip} title={column.dataType}
                  onClick={() => onNavigate({ type: "column", database: result.database, table: column.table, namespace: column.schema, column: column.column })}>
                  <HiOutlineViewColumns aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                  <span className="text-slate-500">{column.table}.</span><Highlighted text={column.column} needle={query} />
                  <span className="font-mono text-[10px] text-slate-500">{column.dataType}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {groups.length > 0 ? (
          <div className="space-y-3">
            <h3 className={sectionTitle}>Rows</h3>
            {groups.map((group) => (
              <div key={`${group.schema ?? ""}.${group.table}`} className="overflow-hidden rounded-xl border border-white/10 bg-white/[0.02]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 pt-3">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/5 text-slate-300">
                    <HiOutlineTableCells aria-hidden="true" className="h-4 w-4" />
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-white">
                      {group.schema && group.schema !== "public" ? <span className="font-normal text-slate-500">{group.schema}.</span> : null}{group.table}
                    </span>
                    <span className="block truncate text-[11px] text-slate-500">
                      {group.hits.length}{group.hits.length >= 10 ? "+" : ""} match{group.hits.length === 1 ? "" : "es"} · in {[...group.columns].join(", ")}
                    </span>
                  </span>
                  <Button size="sm" variant="secondary" className="ml-auto" onClick={() => onOpenTableMatches(result!.database, group.hits, query)}>
                    Open all in table <HiOutlineArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                  </Button>
                </div>
                <ul className="space-y-1 px-2 pb-2">
                  {group.hits.map((hit, index) => (
                    <li key={index}>
                      <button type="button" onClick={() => onNavigate({ type: "row", database: result!.database, hit, query })}
                        title="Open this row"
                        className="group flex w-full rounded-lg border border-transparent px-3 py-2 text-left transition hover:border-white/10 hover:bg-white/5 focus-visible:border-white/20 focus-visible:bg-white/5 focus-visible:outline-none">
                        <RowHitItem hit={hit} needle={query} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : null}
      </ScrollArea>
    </section>
  );
}
