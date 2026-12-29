import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { HiOutlineShoppingBag } from "react-icons/hi2";
import { LuBan, LuBraces, LuCalendar, LuColumns3, LuCopy, LuFolder, LuFolderInput, LuGlobe, LuImage, LuMail, LuRefreshCw, LuTable2, LuTimer, LuTrash2, LuType, LuUsers, LuWandSparkles, LuX } from "react-icons/lu";
import DurationInput from "./DurationInput";
import { AgentModelSelect, AgentTest, LoopMemory, ReviewLink, TemplateInput } from "./AutomationPanels";
import type { CopilotAgentEntry } from "../../api/copilot";
import type { Calendar } from "../../api/calendar";
import type { ContactBook } from "../../api/contacts";
import type { DatabaseConnection, LocalFolderSource } from "../../api/connections";
import type { ShopifyStore } from "../../api/shopify";
import type { PrestashopStore } from "../../api/prestashop";
import type { ApiSource } from "../../api/apis";
import type { MailAccount } from "../../api/mail";
import type { TaskBoard, TaskMember } from "../../api/tasks";
import { assetHref, type Asset, type BindingWhere } from "../../api/assets";
import WhereField from "./WhereField";
import { clearGraphCache, fetchGraphTableColumns, fetchGraphTables, resetGraphOverrides, type GraphTable } from "../../api/graphs";
import type { Binding, ConfigField, DurationUnit, FileActionInput, GraphNode, NodeDefinition, NodeResult, Schema, SchemaField, SchemaId } from "../../api/graphs";
import Modal from "../../ui/Modal";
import type { InterfaceFile } from "../../api/upload";
import Button from "../../ui/Button";
import FolderPathField from "../../ui/FolderPathField";
import ScrollArea from "../../ui/ScrollArea";
import Select, { type PickerOption } from "../../ui/Select";
import { NodeIcon } from "./icons";
import { automaticColumn, categoryStyles, configValue, formatSize, nodeAction, readBinding, visibleFields } from "./model";

/** The viewer weighs hundreds of KB: loaded with the first model shown. */
const ModelPreview = lazy(() => import("../globe/components/ModelPreview"));

export type Lookups = {
  connections: DatabaseConnection[];
  shopifyStores: ShopifyStore[];
  prestashopStores: PrestashopStore[];
  mailAccounts: MailAccount[];
  apis: ApiSource[];
  folders: LocalFolderSource[];
  csvFiles: InterfaceFile[];
  /** 3D models of Assets that Globe can draw (glTF). */
  models: Asset[];
  calendars: Calendar[];
  books: ContactBook[];
  taskBoards: TaskBoard[];
  taskMembers: TaskMember[];
  agents: CopilotAgentEntry[];
};

const inputClass = "w-full rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-gray-100 outline-none transition placeholder:text-gray-600 focus:border-white/40";
const labelClass = "mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400";

export type DatabaseRef = { connectionId: string; database?: string };

export default function Inspector({ graphId, node, definition, schemas, lookups, result, columnsFor, databaseFor, canApply, applying, onConfig, onLabel, onDelete, onApply, onFileAction, onTestAgent, runVersion, onClose, onRun }: {
  /** Saved graph id; outputs that open another app need it. */
  graphId?: string;
  node: GraphNode;
  definition: NodeDefinition;
  schemas: Record<SchemaId, Schema>;
  lookups: Lookups;
  result?: NodeResult;
  columnsFor: (pin: string) => string[];
  databaseFor: (pin: string) => DatabaseRef | undefined;
  canApply: boolean;
  applying: boolean;
  onConfig: (key: string, value: unknown) => void;
  onLabel: (label: string) => void;
  /** Absent when the graph is only read. */
  onDelete?: () => void;
  onApply: () => void;
  /** Bulk action on the original files the node lists; rejects with the server's message. */
  onFileAction: (body: FileActionInput) => Promise<void>;
  /** Asks the agent of this node about its first row. */
  onTestAgent: () => Promise<{ prompt: string; answer: string }>;
  /** Changes after each real run. */
  runVersion: number;
  onClose: () => void;
  onRun: () => void;
}) {
  const style = categoryStyles[definition.category];
  const action = nodeAction(node, definition);
  const navigate = useNavigate();
  return <aside aria-label="Node settings" className="flex h-full w-full flex-col border-l border-white/10 bg-zinc-950/95">
    <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2.5">
      <NodeIcon kind={node.kind} className={`h-4 w-4 ${style.accent}`} />
      <input value={node.label ?? ""} placeholder={definition.label} onChange={(event) => onLabel(event.target.value)} aria-label="Node name"
        className="min-w-0 flex-1 bg-transparent text-sm font-semibold text-white outline-none placeholder:text-white" />
      <button type="button" className="rounded p-1 text-gray-400 hover:bg-white/10 hover:text-white" aria-label="Close settings" onClick={onClose}><LuX className="h-4 w-4" /></button>
    </div>
    <ScrollArea label="Node settings" className="flex-1" contentClassName="space-y-4 px-3 py-3" inertia={false}>
      <p className="text-xs text-gray-400">{definition.description}</p>
      {visibleFields(node, definition).map((field) => <FieldEditor key={field.key} field={field} value={configValue(node, definition, field.key)} lookups={lookups} schemas={schemas}
        columns={field.columnsFrom ? columnsFor(field.columnsFrom) : []} database={field.databaseFrom ? databaseFor(field.databaseFrom) : undefined}
        table={field.tableFrom ? String(node.config[field.tableFrom] ?? "").trim() : undefined}
        board={field.boardFrom ? String(node.config[field.boardFrom] ?? "") : undefined}
        agent={field.agentFrom ? lookups.agents.find((item) => item.id === node.config[field.agentFrom!]) : undefined}
        onChange={(value) => onConfig(field.key, value)} onRun={onRun} />)}
      {definition.fields.length === 0 && <p className="text-xs text-gray-500">This node has no settings.</p>}
      {node.kind === "agent.prompt" && <AgentTest disabled={!node.config.agentId || !String(node.config.prompt ?? "").trim()} onTest={onTestAgent} />}
      {node.kind === "flow.foreach" && graphId && <LoopMemory graphId={graphId} nodeId={node.id} version={runVersion} />}
      {(node.kind === "mail.reply" || node.kind === "mail.send") && configValue(node, definition, "delivery") === "review" && <ReviewLink />}
      {node.kind === "output.locations" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">Shows these locations on the Globe, with their list in the Locations panel. Dated ones (Start, End) appear as Globe's timeline reaches them.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/globe?locations=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <LuGlobe className="h-3.5 w-3.5" />Open in Globe
        </Button>
      </div>}
      {node.kind === "output.details" && <p className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-gray-300">
        Appears when an object of this graph is opened in Globe (Moving objects, Objects in orbit). Name this node to title its section.
      </p>}
      {node.kind === "output.tracks" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">Shows these objects moving on the Globe, with their list, trails and search in the Moving objects panel.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/globe?tracks=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <LuGlobe className="h-3.5 w-3.5" />Open in Globe
        </Button>
      </div>}
      {node.kind === "output.trajectories" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">Plays these trajectories on the Globe, with their path, and their details in Tracked objects.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/globe?trajectories=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <LuGlobe className="h-3.5 w-3.5" />Open in Globe
        </Button>
      </div>}
      {node.kind === "output.layers" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">Draws this layer over the whole Globe. Its timeline shows the period available and moves through it.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/globe?layers=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <LuGlobe className="h-3.5 w-3.5" />Open in Globe
        </Button>
      </div>}
      {node.kind === "output.orders" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">A live order feed of Orders: read from the source each time it is opened, nothing copied.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/orders?feed=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <HiOutlineShoppingBag className="h-3.5 w-3.5" />Open in Orders
        </Button>
      </div>}
      {node.kind === "output.orbits" && <OrbitsSummary graphId={graphId} nodeId={node.id} result={result} />}
      {node.kind === "output.mail" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">A mailbox of the Mail app, computed each time it is opened: read, flag and reply to these messages there.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/mail?graph=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <LuMail className="h-3.5 w-3.5" />Open in Mail
        </Button>
      </div>}
      {node.kind === "output.events" && configValue(node, definition, "mode") === "live" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">Shows these events in Planning as a calendar computed each time it is shown.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/planning?graph=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <LuCalendar className="h-3.5 w-3.5" />Open in Planning
        </Button>
      </div>}
      {node.kind === "output.contacts" && configValue(node, definition, "mode") === "live" && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">Shows these contacts in Contacts as a live book computed each time it is opened.</p>
        <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
          onClick={() => navigate(`/contacts?graph=${encodeURIComponent(`${graphId}:${node.id}`)}`)}>
          <LuUsers className="h-3.5 w-3.5" />Open in Contacts
        </Button>
      </div>}
      {graphId && (node.kind === "output.contacts" || node.kind === "output.events") && configValue(node, definition, "mode") === "live"
        && configValue(node, definition, "readOnly") === false && <LocalChanges key={node.id} graphId={graphId} nodeId={node.id} app={node.kind === "output.contacts" ? "Contacts" : "Planning"} />}
      {result?.error && <p className="rounded-md border border-rose-400/30 bg-rose-500/10 px-2.5 py-2 text-xs text-rose-200">{result.error}</p>}
      {result?.warnings?.map((warning) => <p key={warning} className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2.5 py-2 text-xs text-amber-100">{warning}</p>)}
      {(node.kind === "source.http" || node.kind === "source.remote-file") && <CacheActions kind={node.kind} config={node.config} result={result} onRun={onRun} />}
      {result?.status === "ok" && result.output && "rows" in result.output && result.output.files && result.output.files.count > 0
        && <FileActions files={result.output.files} columns={result.output.columns} saved={!!graphId} onFileAction={onFileAction} />}
      {action && <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
        <p className="text-xs text-gray-300">{action.description}</p>
        <Button className="w-full" onClick={onApply} loading={applying} disabled={!canApply || result?.status !== "ok"}
          title={!canApply ? "Save the graph first" : result?.status !== "ok" ? "Run the graph first" : undefined}>
          {action.label}
        </Button>
        {action.app !== "folders" && <p className="text-[11px] text-gray-500">Records are matched by their unique key: running again updates them instead of duplicating.</p>}
      </div>}
    </ScrollArea>
    <div className="border-t border-white/10 px-3 py-2">
      {onDelete && <Button variant="destructive" size="sm" onClick={onDelete}><LuTrash2 className="h-3.5 w-3.5" />Delete node</Button>}
    </div>
  </aside>;
}

// ── Orbits output ────────────────────────────────────────────────────────────

/** How many objects the output holds, by orbit class, and where Globe reads them. */
function OrbitsSummary({ graphId, nodeId, result }: { graphId?: string | null; nodeId: string; result?: NodeResult }) {
  const navigate = useNavigate();
  const output = result?.status === "ok" && result.output && "rows" in result.output ? result.output : undefined;
  const classes = output ? ["LEO", "MEO", "GEO", "HEO"].map((name) => [name, output.rows.filter((row) => row.orbitClass === name).length] as const) : [];
  return <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
    <p className="text-xs text-gray-300">A live catalogue of objects in orbit, offered to Globe as an orbit source.</p>
    {output && <p className="text-[11px] text-gray-400">
      {output.total.toLocaleString()} object{output.total === 1 ? "" : "s"}
      {output.total <= output.rows.length && classes.some(([, count]) => count) ? ` · ${classes.filter(([, count]) => count).map(([name, count]) => `${name} ${count.toLocaleString()}`).join(" · ")}` : ""}
    </p>}
    <Button className="w-full" disabled={!graphId} title={!graphId ? "Save the graph first" : undefined}
      onClick={() => navigate(`/globe?orbits=${encodeURIComponent(`${graphId}:${nodeId}`)}`)}>
      <LuGlobe className="h-3.5 w-3.5" />Open in Globe
    </Button>
    <p className="text-[11px] text-gray-500">
      {graphId ? <>Read by Globe from <code className="rounded bg-white/10 px-1 font-mono">/api/graphs/{graphId}/outputs/{nodeId}/orbits</code> (pages, search, LEO / MEO / GEO / HEO filter).</> : "Save the graph to offer it to Globe."}
    </p>
  </div>;
}

// ── HTTP cache actions ───────────────────────────────────────────────────────

const HEALTH = {
  fresh: { label: "OK", detail: "The data comes from the last successful refresh.", className: "border-emerald-400/30 bg-emerald-500/10 text-emerald-100" },
  stale: { label: "Stale", detail: "The last refresh failed: showing the previous download.", className: "border-amber-400/40 bg-amber-500/15 text-amber-100" },
  none: { label: "No data", detail: "Nothing could be downloaded and there is no cached data to fall back on.", className: "border-rose-400/30 bg-rose-500/10 text-rose-100" },
} as const;
const CACHE_STATUS: Record<string, string> = {
  hit: "read from the cache", miss: "downloaded", stale: "refresh failed, previous download kept",
};

function CacheActions({ kind, config, result, onRun }: {
  kind: "source.http" | "source.remote-file";
  config: Record<string, unknown>;
  result?: NodeResult;
  onRun: () => void;
}) {
  const [busy, setBusy] = useState<"reload" | "delete" | null>(null);
  const [error, setError] = useState("");
  const output = result?.status === "ok" ? result.output : undefined;
  const row = output && "rows" in output ? output.rows[0] : undefined;
  const size: number | null = kind === "source.http"
    ? (typeof row?.bodySize === "number" ? row.bodySize : null)
    : output && "files" in output && output.files && typeof output.files.size === "number"
      ? output.files.size
      : null;
  const expiresAt = kind === "source.http" && typeof row?.expiresAt === "string" ? row.expiresAt : null;
  const fetchedAt = typeof row?.fetchedAt === "string" ? row.fetchedAt : typeof row?.modified === "string" ? row.modified : null;
  const cacheStatus = typeof row?.cacheStatus === "string" ? row.cacheStatus : null;
  const health = !result || result.status === "idle" || result.status === "skipped" ? null
    : result.status === "error" ? "none" : row?.health === "stale" ? "stale" : "fresh";
  const lastError = typeof row?.lastError === "string" ? row.lastError : null;

  const clear = (reload: boolean) => {
    if (busy) return;
    if (!reload && !window.confirm("Delete the cached download? Every graph sharing this request loses it, and the next run must download again.")) return;
    setBusy(reload ? "reload" : "delete");
    setError("");
    // Reload keeps the current data: if the new download fails, the node still shows the previous one, flagged stale.
    clearGraphCache(kind, config, reload ? "refresh" : "delete")
      .then(() => { setBusy(null); if (reload) onRun(); })
      .catch((reason: unknown) => { setError(reason instanceof Error ? reason.message : "The cache action failed."); setBusy(null); });
  };

  return <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
    <div className="flex items-center justify-between gap-2">
      <p className="text-xs text-gray-300">Downloaded cache</p>
      {size !== null && <span className="text-[11px] text-gray-400">{formatSize(size)}</span>}
    </div>
    {health && <div className={`rounded-md border px-2.5 py-2 text-[11px] ${HEALTH[health].className}`}>
      <p className="font-medium">Data health: {HEALTH[health].label}</p>
      <p className="mt-0.5 opacity-80">{health === "stale" && lastError ? `Last refresh failed: ${lastError}` : HEALTH[health].detail}</p>
    </div>}
    {fetchedAt && <p className="text-[11px] text-gray-500">Downloaded {new Date(fetchedAt).toLocaleString()}</p>}
    {expiresAt && <p className="text-[11px] text-gray-500">Refreshes after {new Date(expiresAt).toLocaleString()}</p>}
    {cacheStatus && <p className="text-[11px] text-gray-500">Last run: {CACHE_STATUS[cacheStatus] ?? cacheStatus}</p>}
    {error && <p className="rounded-md border border-rose-400/30 bg-rose-500/10 px-2.5 py-2 text-xs text-rose-200">{error}</p>}
    <div className="grid grid-cols-2 gap-1.5">
      <Button size="sm" variant="secondary" loading={busy === "reload"} disabled={busy !== null} onClick={() => clear(true)}>
        <LuRefreshCw className="h-3.5 w-3.5" />Reload
      </Button>
      <Button size="sm" variant="destructive" loading={busy === "delete"} disabled={busy !== null} onClick={() => clear(false)}>
        <LuTrash2 className="h-3.5 w-3.5" />Delete cache
      </Button>
    </div>
  </div>;
}

// ── File actions ─────────────────────────────────────────────────────────────────

const ACTION_TEXT = {
  move: { title: "Move files", button: "Move", verb: "moved" },
  copy: { title: "Copy files", button: "Copy", verb: "copied" },
  delete: { title: "Delete files", button: "Delete", verb: "deleted" },
} as const;

/** Move, copy or delete the original files a node lists (not links): the grouped actions of a file list. */
function FileActions({ files, columns, saved, onFileAction }: {
  files: { count: number; size: number }; columns: string[]; saved: boolean; onFileAction: (body: FileActionInput) => Promise<void>;
}) {
  const [dialog, setDialog] = useState<FileActionInput["action"] | null>(null);
  const summary = `${files.count.toLocaleString()} file${files.count === 1 ? "" : "s"} · ${formatSize(files.size)}`;
  return <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
    <p className="text-xs text-gray-300">File actions <span className="text-gray-500">— on the original files ({summary})</span></p>
    <div className="grid grid-cols-3 gap-1.5">
      <Button size="sm" variant="secondary" disabled={!saved} title={saved ? undefined : "Save the graph first"} onClick={() => setDialog("move")}><LuFolderInput className="h-3.5 w-3.5" />Move</Button>
      <Button size="sm" variant="secondary" disabled={!saved} title={saved ? undefined : "Save the graph first"} onClick={() => setDialog("copy")}><LuCopy className="h-3.5 w-3.5" />Copy</Button>
      <Button size="sm" variant="destructive" disabled={!saved} title={saved ? undefined : "Save the graph first"} onClick={() => setDialog("delete")}><LuTrash2 className="h-3.5 w-3.5" />Delete</Button>
    </div>
    {dialog && <FileActionDialog action={dialog} files={files} summary={summary} columns={columns} onClose={() => setDialog(null)} onFileAction={onFileAction} />}
  </div>;
}

function FileActionDialog({ action, files, summary, columns, onClose, onFileAction }: {
  action: FileActionInput["action"]; files: { count: number; size: number }; summary: string; columns: string[];
  onClose: () => void; onFileAction: (body: FileActionInput) => Promise<void>;
}) {
  const [folder, setFolder] = useState("");
  const [groupBy, setGroupBy] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const text = ACTION_TEXT[action];
  const ready = action === "delete" ? confirmed : !!folder.trim();
  const submit = () => {
    if (!ready || busy) return;
    setBusy(true); setError("");
    onFileAction({ action, expectedCount: files.count, ...(action !== "delete" ? { folder: folder.trim(), ...(groupBy ? { groupBy } : {}) } : {}) })
      .then(onClose, (reason: unknown) => { setError(reason instanceof Error ? reason.message : "The action failed."); setBusy(false); });
  };
  return <Modal open title={text.title} size="sm" busy={busy} onClose={onClose}>
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <p className="text-xs leading-relaxed text-gray-300">
        {summary} will be {text.verb}. These are the original files, wherever they are (not links); a file listed on several rows counts once.
      </p>
      {action !== "delete" && <>
        <div>
          <label className={labelClass}>Destination folder<span className="text-rose-300">*</span></label>
          <FolderPathField value={folder} placeholder="archives/restaurants" onChange={setFolder} />
          <p className="mt-1 text-[11px] text-gray-500">Inside a Files location; created if needed. Existing files are never overwritten: a name already taken gets "-2".</p>
        </div>
        <div>
          <label className={labelClass}>Group into subfolders by</label>
          <select className={inputClass} value={groupBy} onChange={(event) => setGroupBy(event.target.value)}>
            <option value="">No grouping</option>
            {columns.map((column) => <option key={column} value={column}>{column}</option>)}
          </select>
        </div>
        {action === "move" && <p className="rounded-md border border-amber-400/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-100">
          Moved files leave their folder: anything that points to their old path (a database column, a website) will no longer find them.
        </p>}
      </>}
      {action === "delete" && <label className="flex cursor-pointer items-start gap-2 rounded-md border border-rose-400/30 bg-rose-500/10 p-2.5 text-xs text-rose-100">
        <input type="checkbox" className="mt-0.5 h-3.5 w-3.5 accent-rose-500" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <span>I understand that these {files.count.toLocaleString()} files are deleted permanently. This cannot be undone.</span>
      </label>}
      {error && <p className="rounded-md border border-rose-400/30 bg-rose-500/10 px-2.5 py-2 text-xs text-rose-200">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" variant={action === "delete" ? "destructive" : "primary"} disabled={!ready} loading={busy}>
          {text.button} {files.count.toLocaleString()} file{files.count === 1 ? "" : "s"}
        </Button>
      </div>
    </form>
  </Modal>;
}

function Field({ field, children }: { field: ConfigField; children: ReactNode }) {
  return <div>
    <label className={labelClass}>{field.label}{field.required && <span className="text-rose-300">*</span>}</label>
    {children}
    {field.help && <p className="mt-1 text-[11px] text-gray-500">{field.help}</p>}
  </div>;
}

function FieldEditor({ field, value, lookups, schemas, columns, database, table, board, agent, onChange, onRun }: {
  field: ConfigField; value: unknown; lookups: Lookups; schemas: Record<SchemaId, Schema>; columns: string[]; database?: DatabaseRef; table?: string; board?: string; agent?: CopilotAgentEntry;
  onChange: (value: unknown) => void; onRun: () => void;
}) {
  const text = typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
  const select = (options: { value: string; label: string }[], empty: string, footer?: ReactNode) => <Field field={field}>
    <select className={inputClass} value={text} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">{empty}</option>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      {text && !options.some((option) => option.value === text) && <option value={text}>{text} (unavailable)</option>}
    </select>
    {footer}
  </Field>;

  switch (field.type) {
    case "text":
      return <Field field={field}><input className={inputClass} value={text} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} /></Field>;
    case "template":
      return <Field field={field}><TemplateInput label={field.label} value={text} columns={columns} lines={field.lines} placeholder={field.placeholder} onChange={onChange} /></Field>;
    case "agent":
      return select(lookups.agents.map((item) => ({ value: item.id, label: `${item.name}${item.enabled ? "" : " (disabled)"}` })),
        lookups.agents.length ? "Choose an agent" : "No agent yet",
        <p className="mt-1 text-[11px] text-gray-500">Agents are managed in the settings of Copilot.</p>);
    case "agentModel":
      return <Field field={field}><AgentModelSelect agent={agent} value={text} onChange={onChange} /></Field>;
    case "number":
      return <Field field={field}><input className={inputClass} type="number" min={0} value={text} placeholder={field.placeholder}
        onChange={(event) => onChange(event.target.value === "" ? undefined : Number(event.target.value))} /></Field>;
    case "duration":
      return <Field field={field}><DurationInput value={typeof value === "number" ? value : Number(field.default ?? 0)} onChange={onChange} /></Field>;
    case "textarea":
      return <Field field={field}><textarea className={`${inputClass} min-h-20`} value={text} placeholder={field.placeholder} onChange={(event) => onChange(event.target.value)} /></Field>;
    case "sql":
      return <Field field={field}>
        <textarea className={`${inputClass} min-h-40 resize-y font-mono leading-relaxed`} spellCheck={false} value={text} placeholder={field.placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); onRun(); } }} />
        <p className="mt-1 text-[11px] text-gray-500">Read-only: one SELECT / WITH statement, run in a read-only transaction. <kbd className="rounded bg-white/10 px-1">Ctrl</kbd>+<kbd className="rounded bg-white/10 px-1">Enter</kbd> runs.</p>
      </Field>;
    case "boolean":
      return <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-200">
        <input type="checkbox" className="h-3.5 w-3.5 accent-white" checked={value === true} onChange={(event) => onChange(event.target.checked)} />
        {field.label}
      </label>;
    case "select":
      return <Field field={field}>
        <select className={inputClass} value={text || String(field.default ?? "")} onChange={(event) => onChange(event.target.value)}>
          {field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </Field>;
    case "connection":
      return select(lookups.connections.filter((item) => item.db_id).map((item) => ({ value: item.db_id!, label: `${item.name} · ${item.engine === "mysql" ? "MySQL" : "PostgreSQL"}` })),
        lookups.connections.length ? "Choose a connection" : "No database connection yet",
        <p className="mt-1 text-[11px] text-gray-500">Connections are managed in <Link className="text-white underline" to="/sources">Sources</Link>.</p>);
    case "shopifyConnection":
      return select(lookups.shopifyStores.map((item) => ({ value: item.id, label: `${item.name} · ${item.shop}${item.authorized ? "" : " (not authorized)"}` })),
        lookups.shopifyStores.length ? "Choose a store" : "No Shopify store yet",
        <p className="mt-1 text-[11px] text-gray-500">Stores are connected in <Link className="text-white underline" to="/sources">Sources → Shopify</Link>.</p>);
    case "prestashopConnection":
      return select(lookups.prestashopStores.map((item) => ({ value: item.id, label: `${item.name} · ${item.mode === "database" ? "database" : "Webservice"}` })),
        lookups.prestashopStores.length ? "Choose a store" : "No PrestaShop store yet",
        <p className="mt-1 text-[11px] text-gray-500">Stores are connected in <Link className="text-white underline" to="/sources?add=prestashop">Sources → PrestaShop</Link>.</p>);
    case "mailAccount":
      return select(lookups.mailAccounts.map((item) => ({ value: item.id, label: item.name === item.email ? item.email : `${item.name} · ${item.email}` })),
        lookups.mailAccounts.length ? "Choose an account" : "No mail account yet",
        <p className="mt-1 text-[11px] text-gray-500">Accounts are connected in <Link className="text-white underline" to="/sources?add=mail">Sources → Mail</Link>.</p>);
    case "apiConnection":
      return select(lookups.apis.map((item) => ({ value: item.id, label: `${item.name} · ${item.baseUrl.replace(/^https?:\/\//, "")}` })),
        lookups.apis.length ? "Choose an API" : "No API yet",
        <p className="mt-1 text-[11px] text-gray-500">APIs, their keys and rate limits are managed in <Link className="text-white underline" to="/sources?add=api">Sources → REST API</Link>.</p>);
    case "graphql":
      return <Field field={field}>
        <textarea className={`${inputClass} min-h-48 resize-y font-mono leading-relaxed`} spellCheck={false} value={text || String(field.default ?? "")} placeholder={field.placeholder}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter") { event.preventDefault(); onRun(); } }} />
        <p className="mt-1 text-[11px] text-gray-500">Admin GraphQL API, read-only. Explore fields in the <a className="text-white underline" href="https://shopify.dev/docs/api/admin-graphql" target="_blank" rel="noreferrer">reference</a>. <kbd className="rounded bg-white/10 px-1">Ctrl</kbd>+<kbd className="rounded bg-white/10 px-1">Enter</kbd> runs.</p>
      </Field>;
    case "localFolder":
      return select(lookups.folders.map((item) => ({ value: item.id, label: `${item.name} · ${item.path}` })),
        lookups.folders.length ? "None (use the path below)" : "No saved folder yet",
        <p className="mt-1 text-[11px] text-gray-500">Register folders as <Link className="text-white underline" to="/sources">Sources → Local folder</Link>.</p>);
    case "csvFile":
      return select(lookups.csvFiles.map((item) => ({ value: item.id, label: `${item.name} · ${item.destination}` })),
        lookups.csvFiles.length ? "Choose a file" : "No CSV file yet — upload one in Sources");
    case "where":
      return <Field field={field}><WhereField value={value as BindingWhere | undefined} columns={columns} onChange={onChange} /></Field>;
    case "modelAsset": {
      const model = lookups.models.find((item) => item.path === text);
      return select(lookups.models.map((item) => ({ value: item.path, label: item.path })),
        lookups.models.length ? "Choose a 3D model" : "No 3D model yet",
        <>
          <p className="mt-1 text-[11px] text-gray-500">.glb or .gltf files uploaded to <Link className="text-white underline" to="/files">Files → Assets</Link>.</p>
          {model && <Suspense fallback={<div className="mt-2 h-36" />}>
            <ModelPreview key={model.url} src={assetHref(model)} alt={`3D model ${model.name}`} className="mt-2 h-36 w-full rounded-md border border-white/10 bg-black/40" />
          </Suspense>}
        </>);
    }
    case "contactBook": {
      const fallback = lookups.books.find((item) => item.isDefault);
      return select(lookups.books.map((item) => ({ value: item.id, label: `${item.name}${item.isDefault ? " (default)" : ""} · ${item.count}` })),
        `Default book${fallback ? ` — ${fallback.name}` : ""}`);
    }
    case "taskBoard":
      return select(lookups.taskBoards.map((item) => ({ value: item.board_id, label: `${item.name}${item.archived_at ? " (archived)" : ""}` })), field.placeholder ?? "Choose a board");
    case "taskList": case "taskLabel": {
      const shown = lookups.taskBoards.filter((item) => !board || item.board_id === board);
      const options = shown.flatMap((item) => (field.type === "taskList" ? item.lists.map((list) => [list.list_id, list.name]) : item.labels.map((label) => [label.label_id, label.name]))
        .map(([id, name]) => ({ value: id, label: shown.length > 1 ? `${item.name} · ${name}` : name })));
      return select(options, field.placeholder ?? (field.type === "taskList" ? "Choose a column" : "Choose a label"),
        field.type === "taskLabel" ? <p className="mt-1 text-[11px] text-gray-500">Labels are managed in the settings of a board, in <Link className="text-white underline" to="/tasks">Tasks</Link>.</p> : undefined);
    }
    case "taskMember":
      return select(lookups.taskMembers.map((item) => ({ value: item.user_id, label: item.username })), "Choose a member");
    case "calendar":
      return select(lookups.calendars.map((item) => ({ value: item.calendar_id, label: item.name })), lookups.calendars.length ? "Choose a calendar" : "No calendar yet");
    case "path":
      return <Field field={field}><FolderPathField value={text} placeholder={field.placeholder} onChange={onChange} /></Field>;
    case "column":
      return <Field field={field}>
        <input className={inputClass} list={`columns-${field.key}`} value={text} placeholder={field.placeholder ?? (columns.length ? "Choose a column" : "Run the graph to list columns")}
          onChange={(event) => onChange(event.target.value)} />
        <datalist id={`columns-${field.key}`}>{columns.map((column) => <option key={column} value={column} />)}</datalist>
        {columns.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">
          {columns.slice(0, 24).map((column) => <button key={column} type="button" onClick={() => onChange(column)}
            className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${column === text ? "border-white bg-white text-zinc-950" : "border-white/10 bg-white/5 text-gray-300 hover:bg-white/10"}`}>{column}</button>)}
        </div>}
      </Field>;
    case "columns": {
      const chosen = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
      const shown = [...new Set([...columns, ...chosen])];
      return <Field field={field}>
        {shown.length === 0 ? <p className="text-[11px] text-gray-500">Run the graph to list the columns.</p>
          : <div className="flex flex-wrap gap-1">
            {shown.map((column) => {
              const on = chosen.includes(column);
              return <button key={column} type="button" aria-pressed={on}
                onClick={() => { const next = on ? chosen.filter((item) => item !== column) : [...chosen, column]; onChange(next.length ? next : undefined); }}
                className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${on ? "border-white bg-white text-zinc-950" : "border-white/10 bg-white/5 text-gray-400 hover:bg-white/10"} ${columns.includes(column) ? "" : "line-through"}`}>{column}</button>;
            })}
          </div>}
      </Field>;
    }
    case "table":
      return <Field field={field}><TablePicker value={text} database={database} placeholder={field.placeholder} onChange={onChange} /></Field>;
    case "tableColumn":
      return <Field field={field}><TableColumnSelect value={text} database={database} table={table} placeholder={field.placeholder} onChange={onChange} /></Field>;
    case "tableColumns":
      return <Field field={field}><TableColumnsPicker value={value} database={database} table={table} onChange={onChange} /></Field>;
    case "bindings":
      return field.schema ? <BindingsEditor schema={schemas[field.schema]} value={value} columns={columns} folders={lookups.folders} onChange={onChange} /> : null;
  }
}

/** Mirrors the engine: an unbound contact name becomes "first name last name". */
function derivedName(schema: Schema, key: string, bindings: Record<string, unknown>, columns: string[]): string | undefined {
  if (schema.id !== "contact" || key !== "name") return undefined;
  const part = (field: string) => {
    const binding = readBinding(bindings[field]);
    if (binding) return binding.mode === "none" ? undefined : binding.mode === "column" ? binding.column : field;
    const definition = schema.fields.find((item) => item.key === field);
    return definition && automaticColumn(definition.aliases ?? [], field, columns);
  };
  const parts = [part("givenName"), part("familyName")].filter(Boolean);
  return parts.length ? `← ${parts.join(" + ")}` : undefined;
}

// ── Table picker ───────────────────────────────────────────────────────────────

const tableCache = new Map<string, Promise<GraphTable[]>>();

/**
 * One combobox for the table: typing filters the connection's tables, a click or Enter picks one.
 * Free text stays allowed (a table the listing cannot see, or `schema.table`).
 */
function TablePicker({ value, database, placeholder, onChange }: { value: string; database?: DatabaseRef; placeholder?: string; onChange: (value: string) => void }) {
  const [tables, setTables] = useState<GraphTable[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  /** What the user typed since focusing; `null` shows every table (just focused or just picked). */
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const cacheKey = database ? `${database.connectionId}:${database.database ?? ""}` : "";
  useEffect(() => {
    if (!database) { setTables(null); return; }
    let cancelled = false;
    setError("");
    if (!tableCache.has(cacheKey)) tableCache.set(cacheKey, fetchGraphTables(database.connectionId, database.database));
    tableCache.get(cacheKey)!.then((items) => { if (!cancelled) setTables(items); })
      .catch((reason: Error) => { tableCache.delete(cacheKey); if (!cancelled) setError(reason.message); });
    return () => { cancelled = true; };
  }, [cacheKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const search = (query ?? "").trim().toLowerCase();
  const shown = (tables ?? [])
    .filter((table) => table.name.toLowerCase().includes(search))
    // Names starting with the search first, then the rest.
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(search)) - Number(!b.name.toLowerCase().startsWith(search)));
  /** Typing only filters; the node changes (and re-runs) once a table is picked, on Enter, or when leaving the field. */
  const pick = (name: string) => { if (name !== value) onChange(name); setQuery(null); setOpen(false); };
  const status = !database ? "Connect a Database node to list its tables."
    : error ? error : !tables ? "Loading tables…" : null;

  return <div className="relative">
    <input role="combobox" aria-expanded={open} aria-autocomplete="list" className={inputClass} value={query ?? value} placeholder={tables ? `${placeholder ?? "Table"} — ${tables.length} available` : placeholder}
      onFocus={() => { setOpen(true); setQuery(null); setActive(Math.max(0, (tables ?? []).findIndex((table) => table.name === value))); }}
      onBlur={() => { if (query !== null) pick(query.trim()); else setOpen(false); }}
      onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(true); }}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((index) => Math.min(shown.length - 1, index + 1)); }
        else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(0, index - 1)); }
        else if (event.key === "Enter") { event.preventDefault(); pick(open && shown[active] ? shown[active].name : (query ?? value).trim()); }
        else if (event.key === "Escape") { setOpen(false); setQuery(null); }
      }} />
    {status && <p className={`mt-1 text-[11px] ${error ? "text-rose-300" : "text-gray-500"}`}>{status}</p>}
    {open && tables && <div role="listbox" className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-md border border-white/15 bg-zinc-950 shadow-xl"
      onMouseDown={(event) => event.preventDefault()}>
      <ScrollArea label="Tables" className="max-h-56" contentClassName="py-0.5" inertia={false}>
      {shown.length === 0 && <p className="px-2 py-1.5 text-[11px] text-gray-500">No matching table — Enter keeps the name as typed.</p>}
      {shown.map((table, index) => <button key={table.name} type="button" role="option" aria-selected={table.name === value}
        onMouseEnter={() => setActive(index)} onClick={() => pick(table.name)}
        className={`flex w-full items-center justify-between gap-2 px-2 py-1 text-left font-mono text-[11px] ${index === active ? "bg-white/10" : ""} ${table.name === value ? "text-white" : "text-gray-300"}`}>
        <span className="truncate">{table.name}</span>{table.type !== "table" && <span className="shrink-0 font-sans text-[10px] text-gray-500">{table.type}</span>}
      </button>)}
      </ScrollArea>
    </div>}
  </div>;
}

// ── Table columns picker ───────────────────────────────────────────────────────

const tableColumnsCache = new Map<string, Promise<string[]>>();
/** Saved selections are a list, or text from older nodes ("id, name"). */
const chosenColumns = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === "string" ? value.split(/[,;\n]/) : [])
  .map((item) => item.trim()).filter(Boolean);

/**
 * Every column by default; a search narrows the list, checkboxes keep or drop columns.
 * Saves `undefined` while every column is kept, so new columns of the table come along.
 */
/** The columns of the node's table, loaded once per connection, database and table. */
function useTableColumns(database?: DatabaseRef, table?: string): { columns: string[] | null; error: string } {
  const [columns, setColumns] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const cacheKey = database && table ? `${database.connectionId}:${database.database ?? ""}:${table}` : "";
  useEffect(() => {
    setColumns(null); setError("");
    if (!database || !table) return;
    let cancelled = false;
    if (!tableColumnsCache.has(cacheKey)) tableColumnsCache.set(cacheKey, fetchGraphTableColumns(database.connectionId, table, database.database));
    tableColumnsCache.get(cacheKey)!.then((items) => { if (!cancelled) setColumns(items); })
      .catch((reason: Error) => { tableColumnsCache.delete(cacheKey); if (!cancelled) setError(reason.message); });
    return () => { cancelled = true; };
  }, [cacheKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return { columns, error };
}

/** One column of the node's table (e.g. Sort by), or none. */
function TableColumnSelect({ value, database, table, placeholder, onChange }: {
  value: string; database?: DatabaseRef; table?: string; placeholder?: string; onChange: (value: string | undefined) => void;
}) {
  const { columns, error } = useTableColumns(database, table);
  if (!database) return <p className="text-[11px] text-gray-500">Connect a Database node to list the columns.</p>;
  if (!table) return <p className="text-[11px] text-gray-500">Choose a table to list its columns.</p>;
  if (error || (columns && columns.length === 0)) return <>
    <input className={`${inputClass} font-mono`} value={value} placeholder={placeholder} onChange={(event) => onChange(event.target.value.trim() || undefined)} />
    <p className="mt-1 text-[11px] text-rose-300">{error || "No column found for this table."} Type the column name.</p>
  </>;
  return <select className={`${inputClass} font-mono`} value={value} disabled={!columns} onChange={(event) => onChange(event.target.value || undefined)}>
    <option value="">{columns ? placeholder ?? "None" : "Loading columns…"}</option>
    {(columns ?? []).map((column) => <option key={column} value={column}>{column}</option>)}
    {value && columns && !columns.includes(value) && <option value={value}>{value} (not in the table)</option>}
  </select>;
}

function TableColumnsPicker({ value, database, table, onChange }: { value: unknown; database?: DatabaseRef; table?: string; onChange: (value: unknown) => void }) {
  const { columns, error } = useTableColumns(database, table);
  const [search, setSearch] = useState("");

  const chosen = chosenColumns(value);
  const text = chosen.join(", ");
  if (!database) return <p className="text-[11px] text-gray-500">Connect a Database node to list the columns.</p>;
  if (!table) return <p className="text-[11px] text-gray-500">Choose a table to list its columns.</p>;
  if (error || (columns && columns.length === 0)) return <>
    <input className={inputClass} value={text} placeholder="All columns — or id, name, …" onChange={(event) => onChange(chosenColumns(event.target.value).length ? chosenColumns(event.target.value) : undefined)} />
    <p className="mt-1 text-[11px] text-rose-300">{error || "No column found for this table."} Type the columns, comma-separated.</p>
  </>;
  if (!columns) return <p className="text-[11px] text-gray-500">Loading columns…</p>;

  /** Nothing saved keeps every column; an empty list is "None", waiting for columns to be checked. */
  const all = value === undefined || value === null || value === "" || (!Array.isArray(value) && chosen.length === 0);
  const missing = chosen.filter((column) => !columns.includes(column));
  const kept = new Set(all ? columns : chosen);
  /** Table order, then names the table no longer has (struck through until removed). */
  const save = (next: Set<string>) => {
    const ordered = [...columns.filter((column) => next.has(column)), ...missing.filter((column) => next.has(column))];
    onChange(columns.every((column) => next.has(column)) && !missing.some((column) => next.has(column)) ? undefined : ordered);
  };
  const toggle = (column: string) => {
    const next = new Set(kept);
    if (next.has(column)) next.delete(column); else next.add(column);
    save(next);
  };
  const query = search.trim().toLowerCase();
  const shown = [...columns, ...missing].filter((column) => column.toLowerCase().includes(query));
  const checkedCount = columns.filter((column) => kept.has(column)).length;
  const link = "rounded px-1 text-[11px] text-gray-400 hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent";

  return <div className="space-y-1.5">
    <div className="flex items-center gap-1">
      <span className={`flex-1 text-[11px] ${kept.size ? "text-gray-400" : "text-amber-200"}`}>
        {all ? `All ${columns.length} columns` : kept.size ? `${checkedCount} of ${columns.length}` : "None — pick at least one"}
      </span>
      <button type="button" className={link} disabled={all} onClick={() => onChange(undefined)}>All</button>
      <button type="button" className={link} disabled={kept.size === 0} onClick={() => onChange([])}>None</button>
    </div>
    {columns.length > 16 && <input className={inputClass} value={search} placeholder="Filter columns…" aria-label="Filter columns"
      onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setSearch(""); }} />}
    <div className="flex flex-wrap gap-1">
      {shown.length === 0 && <p className="text-[11px] text-gray-500">No matching column.</p>}
      {shown.map((column) => {
        const on = kept.has(column);
        const gone = missing.includes(column);
        return <button key={column} type="button" aria-pressed={on} title={gone ? "This column no longer exists in the table" : undefined} onClick={() => toggle(column)}
          className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${on ? "border-white bg-white text-zinc-950" : "border-white/10 bg-white/5 text-gray-400 hover:bg-white/10"} ${gone ? "line-through" : ""}`}>{column}</button>;
      })}
    </div>
  </div>;
}

/** An editable live output: its records are edited in the app as local overrides, which this resets. */
function LocalChanges({ graphId, nodeId, app }: { graphId: string; nodeId: string; app: string }) {
  const [state, setState] = useState<{ busy: boolean; message: string; error: boolean }>({ busy: false, message: "", error: false });
  return <div className="space-y-2 rounded-lg border border-white/10 bg-white/[0.03] p-3">
    <p className="text-xs text-gray-300">Records can be edited or removed in {app}. Changes are kept as local overrides matched by unique key; the source is never written.</p>
    <Button className="w-full" variant="secondary" loading={state.busy} onClick={() => {
      setState({ busy: true, message: "", error: false });
      resetGraphOverrides(graphId, nodeId)
        .then(({ reset }) => setState({ busy: false, message: reset ? `${reset} local change${reset > 1 ? "s" : ""} dropped.` : "No local change to drop.", error: false }))
        .catch((reason: unknown) => setState({ busy: false, message: reason instanceof Error ? reason.message : "Reset failed.", error: true }));
    }}>Reset local changes</Button>
    {state.message && <p className={`text-[11px] ${state.error ? "text-rose-300" : "text-gray-500"}`}>{state.message}</p>}
  </div>;
}

// ── Bindings ───────────────────────────────────────────────────────────────────

type Mode = "auto" | Binding["mode"];

/** The ways a schema field can be filled; images and lists have one more. */
const modeOptions = (field: SchemaField): PickerOption<Mode>[] => [
  { value: "auto", label: "Auto", description: "The column with a matching name", icon: <LuWandSparkles /> },
  ...(field.kind === "image" ? [{ value: "image", label: "Image", description: "A URL or a local folder + a column", icon: <LuImage /> } as const] : []),
  { value: "column", label: "Column", description: "One input column", icon: <LuTable2 /> },
  ...(field.duration ? [{ value: "duration", label: "Duration", description: "Start + a duration column", icon: <LuTimer /> } as const] : []),
  ...(field.list || field.fallback ? [{ value: "columns", label: "Several columns", description: field.fallback ? "The first with a value" : "Merged into one list", icon: <LuColumns3 /> } as const] : []),
  { value: "template", label: "Template", description: "Text mixing {columns}", icon: <LuBraces /> },
  { value: "constant", label: "Constant", description: "The same value on every row", icon: <LuType /> },
  { value: "none", label: "Not bound", description: "Leave this field empty", icon: <LuBan /> },
];

const DURATION_UNITS: PickerOption<DurationUnit>[] = (["milliseconds", "seconds", "minutes", "hours", "days", "weeks"] as const)
  .map((unit) => ({ value: unit, label: unit[0].toUpperCase() + unit.slice(1) }));
const durationColumn = (columns: string[]) => columns.find((column) => /dur(ation|[ée]e)/i.test(column)) ?? columns[0] ?? "";

/** One input column; a saved column the input no longer has stays shown, and says so in the list once the columns are known. */
function ColumnSelect({ label, value, columns, onChange }: { label: string; value: string; columns: string[]; onChange: (column: string) => void }) {
  const options: PickerOption[] = columns.map((column) => ({ value: column, label: column }));
  if (value && !columns.includes(value)) options.unshift({ value, label: value, description: columns.length ? "Not in the input columns" : undefined });
  return <Select label={label} className="w-full" monospace options={options} value={value} disabled={!options.length}
    placeholder={options.length ? "Choose a column" : "Run to list input columns"} searchPlaceholder="Filter columns…" onChange={onChange} />;
}

function BindingsEditor({ schema, value, columns, folders, onChange }: {
  schema: Schema; value: unknown; columns: string[]; folders: Lookups["folders"]; onChange: (value: unknown) => void;
}) {
  const bindings = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const set = (key: string, binding: Binding | undefined) => {
    const next = { ...bindings };
    if (binding) next[key] = binding; else delete next[key];
    onChange(next);
  };
  return <div className="space-y-2.5">
    <div className="flex items-baseline justify-between">
      <p className={labelClass}>Bindings → {schema.label}</p>
      {!columns.length && <span className="text-[10.5px] text-gray-500">Run to list input columns</span>}
    </div>
    {schema.fields.map((field) => {
      const binding = readBinding(bindings[field.key]);
      const mode: Mode = binding?.mode ?? "auto";
      const auto = field.manual ? undefined : automaticColumn(field.aliases ?? [], field.key, columns);
      return <div key={field.key} className="rounded-md border border-white/10 bg-white/[0.03] p-2">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-gray-100">{field.label}{field.required && <span className="text-rose-300">*</span>}
            {field.list && <span className="ml-1 font-mono text-[10px] font-normal text-gray-500">[list]</span>}</span>
          <Select label={`${field.label} binding`} size="sm" align="end" className="shrink-0" options={modeOptions(field)} value={mode}
            onChange={(next) => {
              if (next === mode) return;
              set(field.key, next === "auto" ? undefined
                : next === "column" ? { mode: "column", column: auto ?? columns[0] ?? "" }
                  : next === "duration" ? { mode: "duration", column: durationColumn(columns), unit: "seconds" }
                  : next === "columns" ? { mode: "columns", columns: auto ? [auto] : [] }
                    : next === "template" ? { mode: "template", template: auto ? `{${auto}}` : "" }
                      : next === "constant" ? { mode: "constant", value: "" }
                      : next === "image" ? { mode: "image", source: "url", prefix: "https://", folderId: folders[0]?.id ?? "", column: auto ?? columns[0] ?? "" }
                        : { mode: "none" });
            }} />
        </div>
        {mode === "auto" && <p className="font-mono text-[10.5px] text-gray-500">{auto ? `← ${auto}` : derivedName(schema, field.key, bindings, columns) ?? (field.manual ? "— not bound" : "— no matching column")}</p>}
        {binding?.mode === "column" && <ColumnSelect label={`${field.label} column`} value={binding.column} columns={columns}
          onChange={(column) => set(field.key, { mode: "column", column })} />}
        {binding?.mode === "duration" && <div className="flex items-center gap-1.5">
          <div className="min-w-0 flex-1"><ColumnSelect label="Duration column" value={binding.column} columns={columns}
            onChange={(column) => set(field.key, { ...binding, column })} /></div>
          <Select label="Duration unit" className="shrink-0" options={DURATION_UNITS} value={binding.unit}
            onChange={(unit) => set(field.key, { ...binding, unit })} />
        </div>}
        {binding?.mode === "columns" && <div className="flex flex-wrap gap-1">
          {(columns.length ? columns : binding.columns).map((column) => {
            const on = binding.columns.includes(column);
            return <button key={column} type="button" aria-pressed={on}
              onClick={() => set(field.key, { mode: "columns", columns: on ? binding.columns.filter((item) => item !== column) : [...binding.columns, column] })}
              className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${on ? "border-white bg-white text-zinc-950" : "border-white/10 bg-white/5 text-gray-400"}`}>{on && field.fallback ? `${binding.columns.indexOf(column) + 1}. ` : ""}{column}</button>;
          })}
        </div>}
        {binding?.mode === "template" && <input className={`${inputClass} font-mono`} value={binding.template} placeholder="{first_name} {last_name}"
          onChange={(event) => set(field.key, { mode: "template", template: event.target.value })} />}
        {binding?.mode === "image" && <ImageBinding binding={binding} columns={columns} folders={folders} onChange={(next) => set(field.key, next)} />}
        {binding?.mode === "constant" && <input className={inputClass} value={binding.value} onChange={(event) => set(field.key, { mode: "constant", value: event.target.value })} />}
        {field.hint && <p className="mt-1 text-[10.5px] leading-snug text-gray-500">{field.hint}</p>}
      </div>;
    })}
    <p className="text-[10.5px] leading-snug text-gray-500">List fields split text on commas, semicolons and new lines, and flatten array columns. Templates use <span className="font-mono">{"{column}"}</span>.</p>
  </div>;
}

/** Photo from a URL prefix + column (https://cdn.app.com/ + image_name) or from a local folder source + column. */
function ImageBinding({ binding, columns, folders, onChange }: {
  binding: Extract<Binding, { mode: "image" }>; columns: string[]; folders: Lookups["folders"]; onChange: (binding: Binding) => void;
}) {
  const update = (patch: Partial<Extract<Binding, { mode: "image" }>>) => onChange({ ...binding, ...patch });
  const folder = folders.find((item) => item.id === binding.folderId);
  return <div className="space-y-1.5">
    <div className="flex gap-1 text-[11px]">
      {(["url", "folder"] as const).map((source) => <button key={source} type="button" aria-pressed={binding.source === source} onClick={() => update({ source })}
        className={`flex-1 rounded border px-1.5 py-1 ${binding.source === source ? "border-white bg-white text-zinc-950" : "border-white/10 bg-white/5 text-gray-400"}`}>
        {source === "url" ? "URL prefix" : "Local folder"}
      </button>)}
    </div>
    {binding.source === "url"
        ? <input aria-label="URL prefix" className={`${inputClass} font-mono`} value={binding.prefix} placeholder="https://cdn.app.com/avatars/" onChange={(event) => update({ prefix: event.target.value })} />
        : <Select label="Local folder" className="w-full" value={folder?.id} disabled={!folders.length}
          options={folders.map((item) => ({ value: item.id, label: item.name, description: item.path, icon: <LuFolder /> }))}
          placeholder={folders.length ? "Choose a folder" : "No local folder — add one in Sources"} searchPlaceholder="Filter folders…"
          onChange={(folderId) => update({ folderId })} />}
    <div className="flex items-center gap-1.5">
      <span className="shrink-0 text-[11px] text-gray-500">+ column</span>
      <ColumnSelect label="File name column" value={binding.column} columns={columns} onChange={(column) => update({ column })} />
    </div>
    <p className="truncate font-mono text-[10.5px] text-gray-500" title="Example">
      {binding.source === "url" ? `${binding.prefix}{${binding.column || "column"}}` : `${folder?.path ?? "/folder"}/{${binding.column || "column"}}`}
    </p>
  </div>;
}
