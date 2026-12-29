import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import {
  LuArrowRight, LuDatabase, LuFileSpreadsheet, LuFileText, LuFolderOpen, LuLoader, LuPlug, LuPlus, LuSettings2, LuTable2, LuUpload, LuWorkflow,
} from "react-icons/lu";
import type { ConnectionsResponse, DatabaseConnection } from "../../../api/connections";
import { fileIdOf, fileKey, filePath, formatSize, hasDraft, isCsv, isTableFile, type TableFiles } from "../files/tableFiles";
import type { InterfaceFile } from "../../../api/upload";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import ScrollArea from "../../../ui/ScrollArea";
import SearchBar from "../../../ui/SearchBar";
import Skeleton from "../../../ui/Skeleton";
import { SectionTitle } from "../../../ui/Typography";
import { readRecentFiles } from "../../../ui/filePickerRecent";
import { readPersistedSource, readPersistedTable } from "./storage";

/** Sources opened from the header picker or from this page, most recent first. */
export const RECENT_SOURCES_KEY = "databaseRecentSources";

type TableHomeProps = {
  connections: ConnectionsResponse;
  isLoading: boolean;
  error: string;
  onRetry: () => void;
  onConnect: (connection: DatabaseConnection) => void;
  onNavigate: (path: string) => void;
  files: TableFiles;
};

const ENGINE: Record<DatabaseConnection["engine"], { label: string; tile: string }> = {
  postgresql: { label: "PostgreSQL", tile: "border-sky-400/30 bg-sky-400/10 text-sky-300" },
  mysql: { label: "MySQL", tile: "border-orange-400/30 bg-orange-400/10 text-orange-300" },
};
const CSV_TILE = "border-emerald-400/30 bg-emerald-400/10 text-emerald-300";
const SHEET_TILE = "border-lime-400/30 bg-lime-400/10 text-lime-300";
const NEUTRAL_TILE = "border-white/15 bg-white/5 text-gray-300";

const CARD = "group flex items-center gap-3 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-left transition enabled:hover:border-white/20 enabled:hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed";
const GRID = "grid gap-2 sm:grid-cols-2 lg:grid-cols-4";
const QUICK_CONNECT_SEARCH_FROM = 8;

type RecentItem = { id: string; connection: DatabaseConnection; file?: undefined } | { id: string; connection?: undefined; file: InterfaceFile };

const address = (item: DatabaseConnection) => `${item.username}@${item.host}:${item.port}${item.default_database ? ` / ${item.default_database}` : ""}`;
function Tile({ className, children }: { className: string; children: ReactNode }) {
  return <span aria-hidden="true" className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border [&>svg]:h-4 [&>svg]:w-4 ${className}`}>{children}</span>;
}

function CardText({ title, detail, detailClassName = "text-gray-500" }: { title: ReactNode; detail: ReactNode; detailClassName?: string }) {
  return <span className="min-w-0 flex-1">
    <span className="block truncate text-sm font-medium text-white">{title}</span>
    <span className={`block truncate text-[11px] ${detailClassName}`}>{detail}</span>
  </span>;
}

function StatusDot({ connection }: { connection: DatabaseConnection }) {
  const check = connection.lastCheck;
  return <span aria-label={!check ? "Not tested" : check.success ? "Reachable" : "Last test failed"}
    title={!check ? "Not tested yet" : check.success ? `Tested ${new Date(check.at).toLocaleString()}` : check.error ?? "Unknown error"}
    className={`h-1.5 w-1.5 shrink-0 rounded-full ${!check ? "bg-white/20" : check.success ? "bg-emerald-400" : "bg-red-400"}`} />;
}

/** Opens the header's source picker, which listens for Ctrl/⌘+O. */
const openPicker = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "o", ctrlKey: true, bubbles: true }));

/**
 * Landing screen of the Table app when nothing is open: recent sources, ways to start something new,
 * one-click connections and shortcuts to where sources are managed.
 */
const TableHome = ({ connections, isLoading, error, onRetry, onConnect, onNavigate, files: { files, error: filesError, busy, reload, importFile, uploadFiles, createFile } }: TableHomeProps) => {
  const [query, setQuery] = useState("");
  const [isDropping, setIsDropping] = useState(false);
  const sources = useMemo(() => connections.db.filter((item) => item.db_id !== null), [connections]);
  const lastUsedId = readPersistedSource()?.id ?? null;
  const recent = useMemo(() => {
    const ids = readRecentFiles(RECENT_SOURCES_KEY);
    if (lastUsedId && !ids.includes(lastUsedId)) ids.unshift(lastUsedId);
    return ids.flatMap((id): RecentItem[] => {
      const connection = sources.find((item) => item.db_id === id);
      const file = files?.find((item) => fileKey(item.id) === id && fileIdOf(id));
      return connection ? [{ id, connection }] : file ? [{ id, file }] : [];
    }).slice(0, 4);
  }, [sources, files, lastUsedId]);
  const quickConnect = useMemo(() => {
    const value = query.trim().toLowerCase();
    return value ? sources.filter((item) => [item.name, item.host, item.default_database, ENGINE[item.engine].label].join(" ").toLowerCase().includes(value)) : sources;
  }, [sources, query]);
  const tableFiles = useMemo(() => (files ?? []).filter(isTableFile), [files]);
  const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

  return (
    <div className="relative flex min-h-0 flex-1"
      onDragOver={(event) => { if (!hasFiles(event)) return; event.preventDefault(); setIsDropping(true); }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsDropping(false); }}
      onDrop={(event) => { if (!hasFiles(event)) return; event.preventDefault(); setIsDropping(false); void uploadFiles([...event.dataTransfer.files]); }}>
    {isDropping ? <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-emerald-400/60 bg-black/80 text-sm font-medium text-white">Drop CSV or Excel files to import them</div> : null}
    <ScrollArea label="Table home" className="min-h-0 flex-1" contentClassName="mx-auto w-full max-w-6xl space-y-8 px-6 py-10" inertia={false}>
      <header className="flex flex-wrap items-start gap-4">
        <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-yellow-400/30 bg-yellow-400/10 text-yellow-300">
          <LuTable2 className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-white">Open tabular data</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Browse the tables of a database, filter rows and run SQL. CSV files and Excel workbooks open here too.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="secondary" onClick={() => onNavigate("/sources")}><LuSettings2 className="h-4 w-4" />Manage sources</Button>
          <Button onClick={openPicker} title="Open a source (Ctrl+O)"><LuFolderOpen className="h-4 w-4" />Open…</Button>
        </div>
      </header>

      {error ? <Alert tone="danger" title={error} action={<Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>} /> : null}

      {recent.length > 0 && <section aria-labelledby="table-recent">
        <SectionTitle as="h3" id="table-recent" className="mb-1.5">Recent</SectionTitle>
        <div className={GRID}>
          {recent.map(({ id, connection, file }) => {
            if (file) return <button key={id} type="button" onClick={() => onNavigate(filePath(file.id))} title={file.name} className={CARD}>
              <Tile className={isCsv(file) ? CSV_TILE : SHEET_TILE}>{isCsv(file) ? <LuFileText /> : <LuFileSpreadsheet />}</Tile>
              <CardText title={file.name} detail={isCsv(file) ? "CSV file" : "Excel workbook"} />
            </button>;
            const table = readPersistedTable(connection.db_id);
            return <button key={id} type="button" onClick={() => onConnect(connection)} title={address(connection)} className={CARD}>
              <Tile className={ENGINE[connection.engine].tile}><LuDatabase /></Tile>
              <CardText title={connection.name} detail={table ? `${table.namespace ?? table.schema}.${table.table}` : connection.default_database || ENGINE[connection.engine].label} />
              {id === lastUsedId ? <span className="shrink-0 self-start rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-gray-300">Last used</span> : null}
            </button>;
          })}
        </div>
      </section>}

      <section aria-labelledby="table-new">
        <SectionTitle as="h3" id="table-new" className="mb-1.5">Create new</SectionTitle>
        <div className={GRID}>
          <button type="button" disabled={busy} onClick={() => { void createFile("csv"); }} className={CARD}>
            <Tile className={CSV_TILE}><LuFileText /></Tile>
            <CardText title="New CSV file" detail="Plain values, one table" />
          </button>
          <button type="button" disabled={busy} onClick={() => { void createFile("xlsx"); }} className={CARD}>
            <Tile className={SHEET_TILE}><LuFileSpreadsheet /></Tile>
            <CardText title="New Excel workbook" detail="Typed cells, .xlsx" />
          </button>
          <button type="button" disabled={busy} onClick={importFile} className={CARD}>
            <Tile className={NEUTRAL_TILE}>{busy ? <LuLoader className="animate-spin" /> : <LuUpload />}</Tile>
            <CardText title="Import a file" detail="CSV, TSV or XLSX, stored in Assets" />
          </button>
          <button type="button" onClick={() => onNavigate("/sources")} className={CARD}>
            <Tile className={NEUTRAL_TILE}><LuPlug /></Tile>
            <CardText title="New connection" detail="PostgreSQL or MySQL" />
          </button>
        </div>
      </section>

      <section aria-labelledby="table-connect">
        <div className="mb-1.5 flex flex-wrap items-center gap-3">
          <SectionTitle as="h3" id="table-connect" className="flex-1">Quick connect</SectionTitle>
          {sources.length > QUICK_CONNECT_SEARCH_FROM
            ? <div className="w-full sm:w-64"><SearchBar label="Search connections" placeholder="Name, host, database..." value={query} onChange={(event) => setQuery(event.target.value)} /></div>
            : null}
        </div>
        <div className={GRID}>
          {isLoading && sources.length === 0
            ? Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-[58px] w-full" />)
            : quickConnect.map((item) => (
              <button key={item.db_id} type="button" onClick={() => onConnect(item)} title={address(item)} className={CARD}>
                <Tile className={ENGINE[item.engine].tile}><LuDatabase /></Tile>
                <CardText title={item.name} detail={<span className="flex items-center gap-1.5"><StatusDot connection={item} />{ENGINE[item.engine].label} · {item.host}</span>} />
                <LuArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-gray-500 transition group-hover:translate-x-0.5 group-hover:text-white" />
              </button>
            ))}
          {!isLoading && query && quickConnect.length === 0 ? <p className="text-sm text-gray-500 sm:col-span-2 lg:col-span-4">No connection matches “{query}”.</p> : null}
          {!query ? (
            <button type="button" onClick={() => onNavigate("/sources")} className={`${CARD} border-dashed bg-transparent`}>
              <Tile className="border-dashed border-white/20 text-gray-400"><LuPlus /></Tile>
              <CardText title="Add connection" detail={sources.length ? "Another database server" : "No database connection yet"}
                detailClassName={sources.length ? "text-gray-500" : "text-amber-300/80"} />
            </button>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="table-files">
        <div className="mb-1.5 flex items-baseline gap-3">
          <SectionTitle as="h3" id="table-files" className="flex-1">Files</SectionTitle>
          <span className="text-[11px] text-gray-500">Drop files anywhere on this page to import them</span>
        </div>
        {filesError ? <Alert tone="danger" title={filesError} action={<Button size="sm" variant="secondary" onClick={reload}>Retry</Button>} /> : null}
        <div className={GRID}>
          {files === null
            ? filesError ? null : Array.from({ length: 2 }, (_, index) => <Skeleton key={index} className="h-[58px] w-full" />)
            : tableFiles.length === 0
              ? <p className="text-sm text-gray-500 sm:col-span-2 lg:col-span-4">No CSV file or Excel workbook yet.</p>
              : tableFiles.map((file) => (
                <button key={file.id} type="button" onClick={() => onNavigate(filePath(file.id))} title={file.name} className={CARD}>
                  <Tile className={isCsv(file) ? CSV_TILE : SHEET_TILE}>{isCsv(file) ? <LuFileText /> : <LuFileSpreadsheet />}</Tile>
                  <CardText title={file.name} detail={`${formatSize(file.size)}${file.destination && file.destination !== "/" ? ` · ${file.destination}` : ""}`} />
                  {hasDraft(file.id) ? <span className="shrink-0 self-start rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">Unsaved</span> : null}
                </button>
              ))}
        </div>
      </section>

      <section aria-labelledby="table-goto">
        <SectionTitle as="h3" id="table-goto" className="mb-1.5">Go to</SectionTitle>
        <div className={GRID}>
          {[
            { path: "/sources", icon: <LuPlug />, title: "Sources", detail: "Connections, stores, folders" },
            { path: "/files", icon: <LuFolderOpen />, title: "Files", detail: "Browse server folders" },
            { path: "/graph", icon: <LuWorkflow />, title: "Graph", detail: "Build datasets from sources" },
            { path: "/settings/databases", icon: <LuSettings2 />, title: "Table settings", detail: "Credentials, row labels" },
          ].map((item) => (
            <button key={item.path} type="button" onClick={() => onNavigate(item.path)} className={CARD}>
              <Tile className={NEUTRAL_TILE}>{item.icon}</Tile>
              <CardText title={item.title} detail={item.detail} />
              <LuArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-gray-500 transition group-hover:translate-x-0.5 group-hover:text-white" />
            </button>
          ))}
        </div>
      </section>

      {isLoading && sources.length > 0 ? <p className="flex items-center gap-2 text-xs text-gray-500"><LuLoader className="h-3.5 w-3.5 animate-spin" />Refreshing connections…</p> : null}
    </ScrollArea>
    </div>
  );
};

export default TableHome;
