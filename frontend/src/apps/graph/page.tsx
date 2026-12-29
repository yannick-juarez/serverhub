import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Menu, MenuButton, MenuItem, MenuItems } from "@headlessui/react";
import { LuChevronDown, LuChevronRight, LuCopy, LuExternalLink, LuFoldVertical, LuLoader, LuPencil, LuPanelBottom, LuPlay, LuPlus, LuRedo2, LuSquare, LuZap, LuSquareDashed, LuSquareKanban, LuTrash2, LuUndo2, LuUnfoldVertical } from "react-icons/lu";
import { fetchCalendars } from "../../api/calendar";
import { tasksApi } from "../../api/tasks";
import { listContactBooks } from "../../api/contacts";
import { fetchConnections, fetchLocalFolders } from "../../api/connections";
import { fetchShopifyStores } from "../../api/shopify";
import { fetchPrestashopStores } from "../../api/prestashop";
import { fetchApiSources } from "../../api/apis";
import { fetchMailAccounts } from "../../api/mail";
import { fetchAgents } from "../../api/copilot";
import { ApiError } from "../../api/http";
import {
  applyGraphOutput, createGraph, deleteGraph, exportGraphNode, fetchGraph, fetchGraphCatalog, fetchGraphRuns, fetchGraphs, executeGraph, openTaskBoardGraph, stopGraph, testGraphAgent, runGraph, runGraphFileAction, updateGraph,
  type ApplyResult, type FileActionInput, type Graph, type GraphCatalog, type GraphDocument, type GraphNode, type GraphSummary, type NodeDefinition, type RunProgress, type RunResult, type ZoneDirection,
} from "../../api/graphs";
import { listPublications } from "../../api/publications";
import { fetchInterfaceFiles } from "../../api/upload";
import { useEnvironments } from "../../core/environments/context";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import AppToolbar from "../../ui/AppToolbar";
import type { FilePickerItem, FilePickerProps } from "../../ui/FilePicker";
import type { SharePickerProps } from "../../core/sharing/SharePicker";
import { shareMenuItems } from "../../core/sharing/fileMenu";
import type { ContextMenuItems } from "../../ui/ContextMenu";
import RenameDialog from "../../ui/RenameDialog";
import type { FileRole } from "../../api/shares";
import { pushRecentFile, readRecentFiles } from "../../ui/filePickerRecent";
import { useAppHeader } from "../../components/Header/appHeader";
import ScrollArea from "../../ui/ScrollArea";
import Toggle from "../../ui/Toggle";
import SearchBar from "../../ui/SearchBar";
import SegmentedControl from "../../ui/SegmentedControl";
import { SectionTitle } from "../../ui/Typography";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import EmptyState from "../../ui/EmptyState";
import { describeWhere, fetchAssets, type BindingWhere } from "../../api/assets";
import Modal from "../../ui/Modal";
import LoadingView from "../../ui/LoadingView";
import { app } from "./app";
import { useToaster } from "../../ui/toaster-context";
import GraphCanvas, { type PaletteRequest, type View } from "./GraphCanvas";
import {
  COPY_OFFSET, annotationIcons, annotationLabels, copyItems, duplicateItems, emptySelection, isBold, newAnnotation, pasteItems, removeItems, selectAnnotations, selectNodes, updateAnnotation, type AnnotationTool, type Clip, type Selection,
} from "./annotations";
import { byPublisher, communityItem, mainKind, officialItems, type GalleryItem, type PublisherFilter } from "./gallery";
import { GraphOutputIcon, NodeIcon } from "./icons";
import TemplateCard, { PublisherOf, TemplateDetails } from "./TemplateCard";
import Inspector, { type Lookups } from "./Inspector";
import { arrange, boundsOf, boxesOf, detectDirection, layoutSignature, measureCanvas, nudge, selectedRoots, tidy, zoneAround, type Arrangement } from "./layout";
import { AnnotationPanel, SelectionPanel } from "./LayoutPanels";
import LayoutToolbar from "./LayoutToolbar";
import NodePalette from "./NodePalette";
import PreviewPanel from "./PreviewPanel";
import SaveAsDialog from "./SaveAsDialog";
import {
  GRID, NODE_WIDTH, canvasPointer, compatiblePin, connect, definitionsOf, logicSignature, newNode, record, redo, snap, inCategory, staleNodes, templateCategories, textMatcher, toCsv, type TemplateFilter, undo,
  upstreamColumns, type Definitions, type History,
  adapters, insertBetween, pinColors, realActions,
  chooseApis, nodeTheme, configValue, formatSize, outputLink,
} from "./model";

export default function GraphPage() {
  useDocumentTitle("GRAPH - SERVERHUB");
  const { active } = useEnvironments();
  return <GraphApp key={active?.id ?? "none"} />;
}

type SaveState = "saved" | "saving" | "unsaved" | "error";
/** What the File menu of the top bar asks of the open editor. */
type EditorActions = { rename: (name: string) => Promise<boolean>; save: () => void; saveAs: () => void; remove: () => void; open: (to: string) => void };
/** An output of the open graph that an app shows: "Open in Contacts", or "Open in Globe: Stores" when several outputs do. */
type OpenTarget = { nodeId: string; label: string; to: string };
const noTargets: OpenTarget[] = [];
/** `fraction`: how much of its load the running node did (0 to 1), null when that is unknown. */
type LiveRun = { node: string | null; fraction: number | null; results: RunResult["nodes"] };
const RECENT_GRAPHS_KEY = "serverhub.graph.recent";
const SHOW_UNAVAILABLE_KEY = "serverhub.graph.showUnavailable";
/** Sections of the file picker: graphs grouped by what their first output produces, tinted like it. */
const pickerSections = [
  { id: "contacts", label: "Contacts", color: "#f59e0b" },
  { id: "events", label: "Events", color: "#f87171" },
  { id: "locations", label: "Locations", color: "#34d399" },
  { id: "orbits", label: "Orbits", color: "#a78bfa" },
  { id: "tracks", label: "Moving objects", color: "#5eead4" },
  { id: "trajectories", label: "Trajectories", color: "#fb923c" },
  { id: "layers", label: "Globe layers", color: "#7dd3fc" },
  { id: "orders", label: "Orders", color: "#f472b6" },
  { id: "mail", label: "Mail", color: "#38bdf8" },
  { id: "tasks", label: "Tasks", color: "#fb923c" },
  { id: "files", label: "Files", color: "#60a5fa" },
  { id: "details", label: "Object details", color: "#5eead4" },
  { id: "table", label: "Tables", color: "#cbd5e1" },
  { id: "none", label: "No output", color: "#c4b5fd" },
];
const emptyLookups: Lookups = { connections: [], shopifyStores: [], prestashopStores: [], mailAccounts: [], apis: [], folders: [], csvFiles: [], models: [], calendars: [], books: [], taskBoards: [], taskMembers: [], agents: [] };
const isEditable = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
const timeAgo = (iso: string) => {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
  return new Date(iso).toLocaleDateString();
};

function GraphApp() {
  const { graphId } = useParams<{ graphId?: string }>();
  const navigate = useNavigate();
  const toaster = useToaster();
  const { appAccess, active } = useEnvironments();
  const readOnly = appAccess("graph") === "read";
  const [catalog, setCatalog] = useState<GraphCatalog | null>(null);
  const [graphs, setGraphs] = useState<GraphSummary[] | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [listError, setListError] = useState("");
  const [lookups, setLookups] = useState<Lookups>(emptyLookups);
  const [lookupsReady, setLookupsReady] = useState(false);
  // Shared by the gallery and the New graph dialog. Until the sources are read, none counts as missing.
  const [showUnavailable, setShowUnavailableState] = useState(() => localStorage.getItem(SHOW_UNAVAILABLE_KEY) !== "off");
  const setShowUnavailable = (next: boolean) => { setShowUnavailableState(next); localStorage.setItem(SHOW_UNAVAILABLE_KEY, next ? "on" : "off"); };
  const missingFor = (kinds: string[]) => lookupsReady ? missingSources(kinds, lookups) : [];
  const availability: Availability = { showUnavailable, setShowUnavailable, missingFor };
  const [creating, setCreating] = useState(false);
  const [createTemplate, setCreateTemplate] = useState<string | undefined>();
  // Templates published by users of the platform, read again each time the gallery or the New graph dialog shows.
  const [published, setPublished] = useState<GalleryItem[] | null>(null);
  const [publishedError, setPublishedError] = useState(false);
  const loadPublished = useCallback(() => {
    if (readOnly) return;
    listPublications("graph").then((items) => { setPublished(items.map(communityItem)); setPublishedError(false); }).catch(() => setPublishedError(true));
  }, [readOnly]);
  const browsing = !graphId || creating;
  useEffect(() => { if (browsing) loadPublished(); }, [browsing, loadPublished]);
  const items = useMemo(() => [...published ?? [], ...officialItems], [published]);

  const loadGraphs = useCallback(async () => {
    try { setGraphs(await fetchGraphs()); setListError(""); }
    catch (error) { setListError(error instanceof Error ? error.message : "Unable to load graphs."); setGraphs([]); }
  }, []);
  const loadLookups = useCallback(async () => {
    const [connections, shopifyStores, prestashopStores, mailAccounts, apis, folders, csvFiles, models, calendars, books, taskBoards, taskMembers, agents] = await Promise.all([
      fetchConnections().then((data) => data.db).catch(() => []),
      fetchShopifyStores().then((data) => data.stores).catch(() => []),
      fetchPrestashopStores().then((data) => data.stores).catch(() => []),
      fetchMailAccounts().then((data) => data.accounts).catch(() => []),
      fetchApiSources().then((data) => data.apis).catch(() => []),
      fetchLocalFolders().catch(() => []),
      fetchInterfaceFiles().then((files) => files.filter((file) => /\.(csv|tsv)$/i.test(file.name))).catch(() => []),
      fetchAssets("model").then((data) => data.assets.filter((item) => item.extension === "glb" || item.extension === "gltf")).catch(() => []),
      fetchCalendars().catch(() => []),
      listContactBooks().catch(() => []),
      tasksApi.fetchBoards().catch(() => []),
      tasksApi.fetchMembers().catch(() => []),
      fetchAgents().catch(() => []),
    ]);
    setLookups({ connections, shopifyStores, prestashopStores, mailAccounts, apis, folders, csvFiles, models, calendars, books, taskBoards, taskMembers, agents });
    setLookupsReady(true);
  }, []);

  const loadCatalog = useCallback(() => {
    setCatalogError("");
    fetchGraphCatalog().then(setCatalog).catch((error: Error) => setCatalogError(error.message || "Unable to load the node catalog."));
  }, []);

  useEffect(() => {
    loadCatalog();
    void loadGraphs();
    void loadLookups();
    // Sources may change in another tab or app: refresh pickers when coming back.
    const onFocus = () => { void loadLookups(); };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadCatalog, loadGraphs, loadLookups]);

  const definitions = useMemo(() => catalog ? definitionsOf(catalog) : new Map<string, NodeDefinition>(), [catalog]);

  const createFrom = async (name: string, description: string, built: GraphDocument) => {
    const document = chooseApis(built, lookups.apis);
    const graph = await createGraph({ name, description, document });
    setCreating(false);
    await loadGraphs();
    // A template with a file, an API or a 3D model to choose opens on that node's settings.
    const model = document.nodes.find((node) => (node.kind === "source.csv" && !node.config.fileId) || ((node.kind === "orbits.model" || node.kind === "trajectories.model") && !node.config.asset) || (node.kind === "source.api" && !node.config.connectionId));
    navigate(`/graph/${graph.id}${model ? `?node=${encodeURIComponent(model.id)}` : ""}`);
  };
  const create = async (name: string, templateId: string) => {
    const template = items.find((item) => item.id === templateId);
    await createFrom(name, template?.description ?? "", template ? await template.load() : { nodes: [], edges: [] });
  };
  const openNew = useCallback((template?: string) => {
    if (readOnly) { toaster.warning("Your group can only look at graphs here"); return; }
    setCreateTemplate(template); setCreating(true);
  }, [readOnly, toaster]);

  // Other apps link to /graph?template=<id> (Orders onboarding): the New graph dialog opens on that template.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedTemplate = searchParams.get("template");
  useEffect(() => {
    if (!linkedTemplate) return;
    if (officialItems.some((item) => item.id === linkedTemplate)) openNew(linkedTemplate);
    setSearchParams({}, { replace: true });
  }, [linkedTemplate, openNew, setSearchParams]);

  // A board of Tasks opens as its graph of automations: picked here, or linked by /graph?tasks=<board>.
  const openTaskBoard = useCallback(async (boardId: string) => {
    try {
      const { graphId: id, created } = await openTaskBoardGraph(boardId);
      if (created) await loadGraphs();
      navigate(`/graph/${id}`);
    } catch (error) {
      toaster.error("Unable to open this board", { description: error instanceof Error ? error.message : undefined });
    }
  }, [loadGraphs, navigate, toaster]);
  const linkedBoard = searchParams.get("tasks");
  useEffect(() => {
    if (!linkedBoard) return;
    setSearchParams({}, { replace: true });
    void openTaskBoard(linkedBoard);
  }, [linkedBoard, openTaskBoard, setSearchParams]);

  // Graphs are switched from the file picker of the top bar.
  useEffect(() => { if (graphId) pushRecentFile(RECENT_GRAPHS_KEY, graphId); }, [graphId]);
  // Opening the app reopens the last graph; "Templates & quick starts" later still reaches the gallery.
  // Until that is settled the gallery stays hidden. Arriving with a template, no graph is reopened behind the dialog.
  const [reopening, setReopening] = useState(!graphId && !linkedTemplate && !linkedBoard);
  useEffect(() => {
    if (!reopening) return;
    if (graphId) { setReopening(false); return; }
    if (graphs === null) return;
    const last = readRecentFiles(RECENT_GRAPHS_KEY).find((id) => graphs.some((graph) => graph.id === id));
    if (last) navigate(`/graph/${last}`, { replace: true });
    else setReopening(false);
  }, [reopening, graphs, graphId, navigate]);
  // ── Context menu of the graphs in the file picker ─────────────────────────
  const editor = useRef<EditorActions | null>(null);
  const [renaming, setRenaming] = useState<GraphSummary | null>(null);
  const [deleting, setDeleting] = useState<GraphSummary | null>(null);
  const [removing, setRemoving] = useState(false);
  const failed = useCallback((title: string) => (error: unknown) => { toaster.error(title, { description: error instanceof Error ? error.message : undefined }); }, [toaster]);
  /** The open graph is renamed by its editor, which knows the version it replaces. */
  const rename = async (name: string) => {
    if (!renaming) return false;
    if (renaming.id === graphId && editor.current) return editor.current.rename(name);
    try { await updateGraph(renaming.id, { name }); await loadGraphs(); return true; }
    catch (error) { failed("Unable to rename the graph")(error); return false; }
  };
  const remove = async () => {
    if (!deleting) return;
    setRemoving(true);
    try {
      await deleteGraph(deleting.id);
      if (deleting.id === graphId) navigate("/graph");
      await loadGraphs();
      toaster.success("Graph deleted");
    } catch (error) { failed("Deletion failed")(error); } finally { setRemoving(false); setDeleting(null); }
  };
  const duplicate = useCallback(async (id: string) => {
    try {
      const source = await fetchGraph(id);
      const copy = await createGraph({ name: `${source.name.slice(0, 90)} copy`, description: source.description, document: source.document });
      await loadGraphs();
      navigate(`/graph/${copy.id}`);
    } catch (error) { failed("Unable to duplicate the graph")(error); }
  }, [loadGraphs, navigate, failed]);
  const menuFor = useCallback((graph: GraphSummary): ContextMenuItems => [
    ...shareMenuItems({ kind: "graph", id: graph.id, access: graph.access, environmentId: active?.id, toaster, from: graph.from, open: () => navigate(`/graph/${graph.id}`) }),
    { type: "separator" },
    !readOnly && graph.access !== "viewer" && { label: "Rename…", icon: <LuPencil />, onSelect: () => setRenaming(graph) },
    !readOnly && { label: graph.from ? "Duplicate here" : "Duplicate", icon: <LuCopy />, title: graph.from ? "A copy of your own in this environment: choose its sources again" : "A copy of your own, private until you share it", onSelect: () => void duplicate(graph.id) },
    { type: "separator" },
    !readOnly && graph.access === "owner" && { label: "Delete…", icon: <LuTrash2 />, tone: "danger", onSelect: () => setDeleting(graph) },
  ], [active?.id, toaster, navigate, readOnly, duplicate]);
  const picker = useMemo((): FilePickerProps => {
    const sectionOf = (graph: GraphSummary) => pickerSections.find((section) => section.id === graph.outputs[0]) ?? pickerSections[pickerSections.length - 1];
    const items = (graphs ?? []).map((graph): FilePickerItem => ({
      id: graph.id, name: graph.name, section: sectionOf(graph).id, color: sectionOf(graph).color,
      icon: <GraphOutputIcon outputs={graph.outputs} />, updatedAt: graph.updated_at, keywords: graph.description,
      detail: `${graph.from ? `From ${graph.from.name} · ` : ""}${graph.outputs.length ? graph.outputs.join(", ") : "no output"} · ${graph.nodeCount} nodes · ${timeAgo(graph.updated_at)}`,
      menu: menuFor(graph),
    }));
    items.push(...lookups.taskBoards.filter((board) => !board.archived_at).map((board): FilePickerItem => ({
      id: `board:${board.board_id}`, name: board.name, section: "boards", color: board.color, icon: <LuSquareKanban />, updatedAt: board.updated_at,
      detail: `${board.lists.length} columns · opens its automations`,
    })));
    return {
      label: "Graphs", items, selected: graphId ? [graphId] : [], recentKey: RECENT_GRAPHS_KEY,
      sections: pickerSections.filter((section) => items.some((item) => item.section === section.id))
        .map((section) => ({ id: section.id, label: section.label, icon: <NodeIcon kind={section.id === "none" ? "graph" : `output.${section.id}`} /> }))
        .concat(items.some((item) => item.section === "boards") ? [{ id: "boards", label: "Task boards", icon: <LuSquareKanban /> }] : []),
      loading: graphs === null || reopening, error: listError || catalogError || undefined, emptyText: "No graph yet. Create one to start combining your sources.",
      onSelect: (id) => { if (id.startsWith("board:")) void openTaskBoard(id.slice(6)); else navigate(`/graph/${id}`); },
      onOpen: () => { void loadGraphs(); },
      actions: readOnly ? [] : [
        { label: "New graph", icon: <LuPlus />, onSelect: () => openNew() },
        { label: "Templates & quick starts", icon: <LuChevronRight />, onSelect: () => navigate("/graph") },
      ],
    };
  }, [graphs, graphId, reopening, listError, catalogError, navigate, loadGraphs, openNew, openTaskBoard, lookups.taskBoards, readOnly, menuFor]);
  // Save state of the open graph, shown beside the picker; null until a graph is loaded.
  const [saveState, setSaveState] = useState<SaveState | null>(null);
  const noGraph = saveState === null;
  const [openTargets, setOpenTargets] = useState<OpenTarget[]>(noTargets);
  // The list tells the role as it is now, after the graph was shared or handed over.
  const openGraph = graphId ? graphs?.find((graph) => graph.id === graphId) : undefined;
  const openAccess = openGraph?.access;
  const fileStatus = useMemo(() => graphId && saveState && !readOnly ? openAccess === "viewer" ? { tone: "idle" as const, text: "View only" } : ({
    saved: { tone: "success", text: "Saved" }, saving: { tone: "pending", text: "Saving…" },
    unsaved: { tone: "warning", text: "Unsaved changes" }, error: { tone: "error", text: "Not saved" },
  } as const)[saveState] : undefined, [graphId, saveState, readOnly, openAccess]);
  const openName = openGraph?.name;
  const history = useMemo(() => graphId && !noGraph && openName !== undefined ? { kind: "graph" as const, id: graphId, name: openName } : undefined, [graphId, noGraph, openName]);
  const share = useMemo((): SharePickerProps | undefined => graphId && !noGraph && openName !== undefined ? {
    kind: "graph", id: graphId, name: openName,
    onChanged: (sharing) => { void loadGraphs(); if (!sharing) navigate("/graph"); },
  } : undefined, [graphId, noGraph, openName, loadGraphs, navigate]);
  useAppHeader(useMemo(() => ({
    menus: [{ label: "File", items: [
      { name: "New graph...", disabled: readOnly, action: () => openNew() },
      { name: "Templates & quick starts", action: () => navigate("/graph") },
      { name: "Save", shortcut: "Ctrl+S", disabled: noGraph || readOnly || openAccess === "viewer", action: () => editor.current?.save() },
      { name: "Save as...", shortcut: "Ctrl+Shift+S", disabled: noGraph || readOnly, action: () => editor.current?.saveAs() },
      ...openTargets.map((target) => ({ name: target.label, action: () => editor.current?.open(target.to) })),
      { name: "Delete graph...", disabled: noGraph || readOnly || openAccess !== "owner", action: () => editor.current?.remove() },
    ] }],
    picker,
    fileStatus, history, share,
  }), [picker, fileStatus, history, share, noGraph, openTargets, openNew, navigate, readOnly, openAccess]));

  return <div className="flex h-full w-full flex-col bg-black text-white">
    <style>{`.graph-wire{transition:stroke .25s,stroke-opacity .25s}.graph-wire-running{animation:graph-wire-dash .7s linear infinite}@keyframes graph-wire-dash{to{stroke-dashoffset:-24}}.graph-load{width:35%;transform:translateX(-100%);animation:graph-load 1.1s ease-in-out .4s infinite}@keyframes graph-load{to{transform:translateX(290%)}}@media (prefers-reduced-motion:reduce){.graph-wire{transition:none}.graph-wire-running{animation:none}.graph-load{animation:none;transform:none;width:100%;opacity:.5}}`}</style>
    <div className="flex min-h-0 flex-1">

      <main className="flex min-w-0 flex-1 flex-col">
        {graphId && catalog
          ? <GraphEditor key={graphId} graphId={graphId} appReadOnly={readOnly} access={openAccess} catalog={catalog} definitions={definitions} lookups={lookups}
            onSaved={(graph) => setGraphs((current) => current?.map((item) => item.id === graph.id
              ? { ...item, name: graph.name, updated_at: graph.updated_at, nodeCount: graph.document.nodes.length,
                outputs: [...new Set(graph.document.nodes.flatMap((node) => node.kind.startsWith("output.") ? [node.kind.slice(7)] : node.kind.startsWith("tasks.on-") ? ["tasks"] : []))] }
              : item) ?? null)}
            onDeleted={() => { void loadGraphs(); navigate("/graph"); toaster.success("Graph deleted"); }}
            onSaveAs={async (name, description, document) => { await createFrom(name, description, document); toaster.success(`Saved as "${name}"`); }}
            onBack={() => navigate("/graph")} onSaveStateChange={setSaveState} onOpenTargetsChange={setOpenTargets} actions={editor} />
          : graphId && catalogError
          ? <div className="m-auto p-6"><EmptyState title="Graph unavailable" description={catalogError}
            action={<Button variant="secondary" onClick={loadCatalog}>Retry</Button>} /></div>
          : graphId || reopening ? <GraphLoading />
          : <Welcome readOnly={readOnly} items={items} published={published} publishedError={publishedError} onReloadPublished={loadPublished} definitions={definitions} availability={availability} graphs={graphs} onOpen={(id) => navigate(`/graph/${id}`)} onNew={openNew} onCreate={createFrom} />}
      </main>
    </div>
    <NewGraphModal open={creating} items={items} availability={availability} initialTemplate={createTemplate} onClose={() => setCreating(false)} onCreate={create} />
    <RenameDialog open={!!renaming} title="Rename graph" name={renaming?.name ?? ""} maxLength={100} onRename={rename} onClose={() => setRenaming(null)} />
    <ConfirmDialog open={!!deleting} tone="danger" title="Delete this graph?" confirmLabel="Delete graph" loading={removing}
      description={`Delete "${deleting?.name ?? ""}"? Contacts, events and files it already synced stay where they are. If you published it, it leaves the templates too.`}
      onCancel={() => setDeleting(null)} onConfirm={() => { void remove(); }} />
  </div>;
}

/** Stands for the canvas while the last graph is found, then read: the same picture through both steps. */
function GraphLoading() {
  return <LoadingView app={app} title="Graph" step="Loading graph…" className="min-h-0 flex-1" />;
}

type QuickStart = { id: string; name: string; description: string; kind?: string };
const quickStarts: QuickStart[] = [
  { id: "empty", name: "Blank canvas", description: "Add nodes yourself" },
  { id: "source.database", name: "From a database", description: "Saved SQL connection", kind: "source.database" },
  { id: "source.folder", name: "From a folder", description: "Local folder of files", kind: "source.folder" },
  { id: "source.csv", name: "From a CSV file", description: "Table file from Sources", kind: "source.csv" },
  { id: "source.http", name: "HTTP request", description: "Download a public URL", kind: "source.http" },
  { id: "source.api", name: "REST API", description: "Saved API with its key", kind: "source.api" },
  { id: "source.remote-file", name: "Remote file", description: "Download and cache a file", kind: "source.remote-file" },
  { id: "source.shopify", name: "Shopify store", description: "Orders, customers, products, GraphQL", kind: "source.shopify" },
  { id: "source.prestashop", name: "PrestaShop store", description: "Orders, customers, products", kind: "source.prestashop" },
  { id: "source.mail", name: "Mail account", description: "Messages of a folder, unread or flagged", kind: "source.mail" },
];

/** Sources a template or quick start needs, and whether this environment already has one. */
const sourceAvailability = (kind: string, lookups: Lookups) => ({
  "source.database": { label: "a database connection", count: lookups.connections.length },
  "source.shopify": { label: "a Shopify store", count: lookups.shopifyStores.length },
  "source.prestashop": { label: "a PrestaShop store", count: lookups.prestashopStores.length },
  "source.mail": { label: "a mail account", count: lookups.mailAccounts.length },
  "source.api": { label: "a REST API", count: lookups.apis.length },
  "source.folder": { label: "a local folder", count: lookups.folders.length },
  "source.csv": { label: "a CSV file", count: lookups.csvFiles.length },
  "source.http": { label: "an HTTP URL", count: 1 },
  "source.remote-file": { label: "a remote file URL", count: 1 },
} as Record<string, { label: string; count: number } | undefined>)[kind];

const missingSources = (kinds: string[], lookups: Lookups) =>
  [...new Set(kinds)].map((kind) => sourceAvailability(kind, lookups)).filter((item) => item && item.count === 0).map((item) => item!.label);

/** Whether templates and quick starts whose source is missing are listed, and the sources each one lacks. */
type Availability = { showUnavailable: boolean; setShowUnavailable: (next: boolean) => void; missingFor: (kinds: string[]) => string[] };

/** Shown when no graph is open: quick starts, templates of Polarstar and those users published, like a marketplace. */
function Welcome({ readOnly, items, published, publishedError, onReloadPublished, definitions, availability: { showUnavailable, setShowUnavailable, missingFor }, graphs, onOpen, onNew, onCreate }: {
  readOnly: boolean;
  items: GalleryItem[]; /** Null until they are read. */ published: GalleryItem[] | null; publishedError: boolean; onReloadPublished: () => void;
  definitions: Definitions; availability: Availability; graphs: GraphSummary[] | null; onOpen: (id: string) => void; onNew: (template?: string) => void;
  onCreate: (name: string, description: string, document: GraphDocument) => Promise<void>;
}) {
  const toaster = useToaster();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, name: string, description: string, load: () => Promise<GraphDocument>) => {
    if (busy) return;
    setBusy(id);
    try { await onCreate(name, description, await load()); }
    catch (reason) { toaster.error("Unable to create the graph", { description: reason instanceof Error ? reason.message : undefined }); setBusy(null); }
  };
  const quickStart = (item: QuickStart) => {
    const definition = item.kind ? definitions.get(item.kind) : undefined;
    const document: GraphDocument = { nodes: definition ? [newNode(definition, 0, 0)] : [], edges: [] };
    void run(item.id, item.id === "empty" ? "Untitled graph" : `${definition?.label ?? item.name} graph`, "", async () => document);
  };
  const createFromTemplate = (item: GalleryItem) => void run(item.id, item.name, item.description, item.load);
  const [details, setDetails] = useState<GalleryItem | null>(null);
  const [publisher, setPublisher] = useState<PublisherFilter>("all");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<TemplateFilter>("all");
  const filtering = Boolean(query.trim()) || filter !== "all";
  // Recently opened graphs first, then the most recently edited ones.
  const ordered = useMemo(() => {
    if (!graphs?.length) return [];
    const opened = readRecentFiles(RECENT_GRAPHS_KEY).map((id) => graphs.find((graph) => graph.id === id)).filter((graph): graph is GraphSummary => Boolean(graph));
    const rest = graphs.filter((graph) => !opened.includes(graph)).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    return [...opened, ...rest];
  }, [graphs]);
  // The search and the category look through every graph and template; without them, only the recent graphs show.
  const found = useMemo(() => {
    const matches = textMatcher(query);
    const labels = (kinds: string[]) => kinds.map((kind) => definitions.get(kind)?.label ?? "");
    return {
      graphs: ordered.filter((graph) => matches(graph.name, graph.description, ...labels(graph.outputs.map((output) => `output.${output}`)))),
      templates: readOnly ? [] : items.filter((item) => matches(item.name, item.description, item.publication?.publisher.displayName ?? "Polarstar official",
        templateCategories.find((category) => category.id === item.category)?.label ?? "", ...labels(item.kinds))),
    };
  }, [query, ordered, definitions, readOnly, items]);
  const graphsIn = (category: TemplateFilter) => found.graphs.filter((graph) => inCategory(category, graph.outputs));
  // Templates and quick starts whose source this environment does not have can be hidden; graphs already made always show.
  const fromPublisher = found.templates.filter((item) => byPublisher(item, publisher));
  const usableTemplates = showUnavailable ? fromPublisher : fromPublisher.filter((item) => !missingFor(item.kinds).length);
  const shownQuickStarts = showUnavailable ? quickStarts : quickStarts.filter((item) => !item.kind || !missingFor([item.kind]).length);
  const templatesIn = (category: TemplateFilter) => usableTemplates.filter((item) => category === "all" || item.category === category);
  // Recent stays above the search, which must not move while typing; the graphs it finds show below it.
  const recentGraphs = ordered.slice(0, 8);
  const foundGraphs = filtering ? graphsIn(filter) : [];
  const shownTemplates = templatesIn(filter);
  const categories: { id: TemplateFilter; label: string }[] = [{ id: "all", label: "All" }, ...templateCategories];

  const graphSection = (id: string, title: string, items: GraphSummary[]) => items.length > 0 && <section aria-labelledby={id}>
    <SectionTitle as="h3" id={id} className="mb-1.5">{title}</SectionTitle>
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((graph) => {
        const output = graph.outputs[0] ? `output.${graph.outputs[0]}` : "graph";
        return <button key={graph.id} type="button" onClick={() => onOpen(graph.id)} title={graph.description || undefined}
          className="group flex items-center gap-3 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-left transition hover:border-white/20 hover:bg-white/[0.06]">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${nodeTheme(output).tile}`}>
            <GraphOutputIcon outputs={graph.outputs} />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{graph.name}</span>
            <span className="block truncate text-[11px] text-gray-500">{graph.nodeCount} nodes · {timeAgo(graph.updated_at)}</span>
          </span>
        </button>;
      })}
    </div>
  </section>;

  const templateSection = (id: string, title: string, listed: GalleryItem[]) => listed.length > 0 && <section aria-labelledby={id}>
    <SectionTitle as="h3" id={id} className="mb-1.5">{title}</SectionTitle>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {listed.map((item) => <TemplateCard key={item.id} item={item} definitions={definitions} missing={missingFor(item.kinds)} busy={busy === item.id} disabled={Boolean(busy)}
        onSelect={() => { if (item.publication) setDetails(item); else createFromTemplate(item); }} onName={() => onNew(item.id)} />)}
    </div>
  </section>;

  return <ScrollArea label="Graph gallery" className="h-full" contentClassName="mx-auto w-full max-w-6xl space-y-8 px-6 py-10" inertia={false}>
      <header className="flex flex-wrap items-start gap-4">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border ${nodeTheme("graph").tile}`}>
          <NodeIcon kind="graph" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Build datasets from your sources</h2>
          <p className="mt-1 max-w-2xl text-sm text-gray-400">
            Connect your sources, shape their data, and send the result to your apps.
          </p>
        </div>
        {!readOnly && <Button onClick={() => onNew()}><LuPlus className="h-4 w-4" />New graph…</Button>}
      </header>

      {graphSection("graph-recent", "Recent", recentGraphs)}

      <div className="space-y-3">
        <SearchBar label="Search graphs and templates" placeholder="Search graphs and templates…" value={query}
          onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setQuery(""); }} />
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div role="group" aria-label="Category" className="flex min-w-0 flex-wrap gap-1.5">
            {categories.map((item) => {
              const count = graphsIn(item.id).length + templatesIn(item.id).length;
              return <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}
                className={`flex items-center gap-2 rounded-full border px-3 py-1 text-xs transition ${filter === item.id ? "border-white/30 bg-white/15 font-semibold text-white" : "border-white/10 bg-white/[0.03] text-gray-400 hover:bg-white/[0.08] hover:text-gray-200"}`}>
                {item.label}<span className="tabular-nums text-gray-500">{count}</span>
              </button>;
            })}
          </div>
          {!readOnly && <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <SegmentedControl<PublisherFilter> label="Published by" hideLabel value={publisher} onChange={setPublisher}
              options={[{ value: "all", label: "Everyone" }, { value: "official", label: "Polarstar" }, { value: "community", label: "Community" }]} />
            <Toggle label="Show unavailable" checked={showUnavailable} onChange={setShowUnavailable} className="shrink-0 py-0.5" />
          </div>}
        </div>
      </div>

      {graphSection("graph-found", "Your graphs", foundGraphs)}

      {!filtering && !readOnly && <section aria-labelledby="graph-quick-start">
        <SectionTitle as="h3" id="graph-quick-start" className="mb-1.5">Quick start</SectionTitle>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {shownQuickStarts.map((item) => {
            const missing = item.kind ? missingFor([item.kind]) : [];
            const unavailable = Boolean(item.kind && !definitions.has(item.kind));
            return <button key={item.id} type="button" disabled={Boolean(busy) || unavailable} onClick={() => quickStart(item)}
              title={missing.length ? `No ${missing[0].replace(/^an? /, "")} yet: add one in Sources.` : undefined}
              className="group flex items-center gap-3 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-left transition hover:border-white/20 hover:bg-white/[0.06] disabled:cursor-not-allowed disabled:opacity-50">
              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${item.kind ? nodeTheme(item.kind).tile : "border-dashed border-white/20 text-gray-300"}`}>
                {busy === item.id ? <LuLoader className="h-4 w-4 animate-spin" /> : item.kind ? <NodeIcon kind={item.kind} className="h-4 w-4" /> : <LuPlus className="h-4 w-4" />}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">{item.name}</span>
                <span className={`block truncate text-[11px] ${missing.length ? "text-amber-300/80" : "text-gray-500"}`}>
                  {missing.length ? `No ${missing[0].replace(/^an? /, "")} yet` : item.description}
                </span>
              </span>
            </button>;
          })}
        </div>
      </section>}

      {!readOnly && templateSection("graph-community", "From the community", shownTemplates.filter((item) => item.publication))}
      {!readOnly && !filtering && publisher !== "official" && published !== null && !published.length && <p className="rounded-lg border border-dashed border-white/15 bg-white/[0.03] px-4 py-3 text-xs text-gray-400">
        <span className="font-medium text-gray-200">No community template yet.</span> Open one of your graphs, then Share → Publish, to offer it to every user of the platform.
      </p>}
      {!readOnly && publishedError && publisher !== "official" && <p role="alert" className="text-xs text-amber-200">The community templates could not be loaded. <button type="button" onClick={onReloadPublished} className="underline underline-offset-2">Retry</button></p>}
      {!readOnly && templateSection("graph-templates", "By Polarstar", shownTemplates.filter((item) => !item.publication))}
      {details?.publication && <TemplateDetails item={details} publication={details.publication} definitions={definitions} missing={missingFor(details.kinds)} busy={busy === details.id}
        onClose={() => setDetails(null)} onUse={() => createFromTemplate(details)} onRemoved={() => { setDetails(null); onReloadPublished(); }} />}

      {!(filtering ? foundGraphs : recentGraphs).length && !shownTemplates.length && <div role="status" className="py-8 text-center text-sm text-gray-400">
        <p>No graph or template found.</p>
        {usableTemplates.length < fromPublisher.length && <p className="mt-1 text-xs text-gray-500">Templates that need a missing source are hidden: turn on “Show unavailable” to see them.</p>}
        <button type="button" onClick={() => { setQuery(""); setFilter("all"); setPublisher("all"); }} className="mt-2 text-gray-200 underline underline-offset-2">Clear search and filter</button>
      </div>}

      <p className="text-[11px] text-gray-500">
        In a graph: right-click, double-click or <kbd className="rounded border border-white/15 px-1">Shift</kbd>+<kbd className="rounded border border-white/15 px-1">A</kbd> adds a node ·
        drop a wire on the canvas to pick a compatible node · <kbd className="rounded border border-white/15 px-1">Ctrl</kbd>+<kbd className="rounded border border-white/15 px-1">Enter</kbd> runs.
      </p>
  </ScrollArea>;
}


function NewGraphModal({ open, items, availability: { showUnavailable, setShowUnavailable, missingFor }, initialTemplate, onClose, onCreate }: {
  open: boolean; items: GalleryItem[]; availability: Availability; initialTemplate?: string; onClose: () => void; onCreate: (name: string, template: string) => Promise<void>;
}) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState("contacts");
  const [filter, setFilter] = useState<TemplateFilter>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Read when the dialog opens only: the list arriving later must not undo what was typed.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => {
    if (!open) return;
    const initial = itemsRef.current.find((item) => item.id === initialTemplate);
    setName(""); setTemplate(initial?.id ?? "contacts"); setError("");
    setFilter(initial?.category ?? "all");
  }, [open, initialTemplate]);
  const missingOf = (item: GalleryItem) => missingFor(item.kinds);
  // The template asked for (another app links to it) is listed even when its source is missing.
  const usable = items.filter((item) => showUnavailable || item.id === initialTemplate || !missingOf(item).length);
  const listed = usable.filter((item) => filter === "all" || item.category === filter);
  const count = (category: TemplateFilter) => usable.filter((item) => category === "all" || item.category === category).length;
  // Never create from a template that was hidden after being chosen.
  const selected = usable.some((item) => item.id === template) ? template : "empty";
  const submit = async () => {
    setBusy(true); setError("");
    try { await onCreate(name.trim() || items.find((item) => item.id === selected)?.name || "Untitled graph", selected); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to create the graph."); }
    finally { setBusy(false); }
  };
  const option = (active: boolean) => `flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition focus-within:ring-2 focus-within:ring-white/40 ${active ? "border-white/60 bg-white/10" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"}`;
  const filters: { id: TemplateFilter; label: string }[] = [{ id: "all", label: "All templates" }, ...templateCategories];
  return <Modal open={open} title="New graph" size="lg" busy={busy} onClose={onClose}>
    <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-400">Name</span>
        <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Contacts"
          className="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm outline-none focus:border-white/25" />
      </label>
      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-gray-400">Start from</legend>
        <div className="grid gap-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
          <div className="space-y-3">
            <label className={`${option(selected === "empty")} border-dashed`}>
              <input type="radio" name="template" value="empty" checked={selected === "empty"} onChange={() => setTemplate("empty")} className="sr-only" />
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-white/15 bg-white/5 text-gray-200">
                <LuSquareDashed className="h-4 w-4" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">Empty graph</span>
                <span className="mt-0.5 block text-xs text-gray-400">Start from a blank canvas.</span>
              </span>
            </label>
            <nav aria-label="Template categories" className="flex flex-wrap gap-1 sm:flex-col sm:flex-nowrap">
              {filters.map((item) => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}
                className={`flex shrink-0 items-center justify-between gap-3 rounded-md px-3 py-1.5 text-left text-sm transition ${filter === item.id ? "bg-white/10 font-semibold text-white" : "text-gray-400 hover:bg-white/[0.06] hover:text-gray-200"}`}>
                <span>{item.label}</span>
                <span className="text-xs tabular-nums text-gray-500">{count(item.id)}</span>
              </button>)}
            </nav>
            <Toggle label="Show unavailable" checked={showUnavailable} onChange={setShowUnavailable} className="px-3" />
          </div>
          <ScrollArea key={filter} label="Templates" className="h-[min(55vh,30rem)] rounded-lg border border-white/10 bg-black/20" contentClassName="grid gap-2 p-2 md:grid-cols-2">
            {listed.map((item) => {
              const output = mainKind(item);
              const missing = missingOf(item);
              return <label key={item.id} className={option(selected === item.id)}>
                <input type="radio" name="template" value={item.id} checked={selected === item.id} onChange={() => setTemplate(item.id)} className="sr-only" />
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${nodeTheme(output).tile}`}>
                  <NodeIcon kind={output === "graph" ? "graph" : output} className="h-4 w-4" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{item.name}</span>
                  <PublisherOf publication={item.publication} className="mt-1" />
                  <span className="mt-1 block break-words text-xs text-gray-400">{item.description}</span>
                  {missing.length > 0 && <span className="mt-1 block text-[11px] text-amber-300/80">Needs {missing.join(" and ")} — add it in Sources.</span>}
                </span>
              </label>;
            })}
          </ScrollArea>
        </div>
      </fieldset>
      {error && <p className="text-sm text-rose-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button type="submit" loading={busy}>Create graph</Button>
      </div>
    </form>
  </Modal>;
}

// ── Editor ─────────────────────────────────────────────────────────────────────

const ORDER_LABELS: Record<string, string> = { newest: "newest first", oldest: "oldest first", updated: "recently updated", id_desc: "id ↓", id_asc: "id ↑" };

/** A node's title: the name given to it, else what it reads (connection, table, file…), else its kind. */
function titleOf(node: GraphNode, lookups: Lookups, definitions: Definitions): string {
  const text = (key: string) => typeof node.config[key] === "string" ? (node.config[key] as string).trim() : "";
  const url = () => { try { return new URL(text("url")); } catch { return null; } };
  const read = () => {
    switch (node.kind) {
      case "source.database": return [lookups.connections.find((item) => item.db_id === node.config.connectionId)?.name, text("database")].filter(Boolean).join(" · ");
      case "source.shopify": return lookups.shopifyStores.find((item) => item.id === node.config.connectionId)?.name;
      case "source.prestashop": return lookups.prestashopStores.find((item) => item.id === node.config.connectionId)?.name;
      case "source.mail": return lookups.mailAccounts.find((item) => item.id === node.config.accountId)?.email;
      case "source.api": return lookups.apis.find((item) => item.id === node.config.connectionId)?.name;
      case "source.folder": return lookups.folders.find((item) => item.id === node.config.folderId)?.name ?? text("path");
      case "source.csv": return lookups.csvFiles.find((item) => item.id === node.config.fileId)?.name;
      case "output.layers": {
      const definition = definitions.get(node.kind);
      const label = (key: string) => definition?.fields.find((field) => field.key === key)?.options?.find((option) => option.value === configValue(node, definition, key))?.label;
      return [label("display"), label("gradient"), text("unit")].filter(Boolean).join(" · ");
    }
    case "source.http": return url()?.hostname;
      case "source.remote-file": return text("fileName") || url()?.pathname.split("/").pop() || url()?.hostname;
      case "query.table": return text("table");
      case "agent.prompt": { const agent = lookups.agents.find((item) => item.id === node.config.agentId); return agent && `Ask ${agent.name}`; }
    }
  };
  return node.label || read() || definitions.get(node.kind)?.label || node.kind;
}

function summarize(node: GraphNode, lookups: Lookups, definitions: Definitions): string {
  const config = node.config;
  const text = (key: string) => typeof config[key] === "string" ? (config[key] as string).trim() : "";
  const listName = (id: string) => lookups.taskBoards.flatMap((item) => item.lists).find((item) => item.list_id === id)?.name ?? "";
  /** The read order, shown when it is not the node's default. */
  const order = () => {
    const chosen = text("order");
    const fallback = definitions.get(node.kind)?.fields.find((field) => field.key === "order")?.default;
    return chosen && chosen !== fallback ? ORDER_LABELS[chosen] ?? chosen : "";
  };
  switch (node.kind) {
    case "source.database": {
      const connection = lookups.connections.find((item) => item.db_id === config.connectionId);
      return connection ? `${connection.name}${text("database") ? ` · ${text("database")}` : ""}` : "No connection";
    }
    case "source.shopify": {
      const store = lookups.shopifyStores.find((item) => item.id === config.connectionId);
      return store ? `${store.name} · ${store.shop}` : "No store";
    }
    case "shopify.orders": case "shopify.customers": case "shopify.products":
      return [text("search") || "All", typeof config.days === "number" && config.days > 0 ? `${config.days} days` : "", order(), config.mode === "bulk" ? "bulk" : ""].filter(Boolean).join(" · ");
    case "source.prestashop": {
      const store = lookups.prestashopStores.find((item) => item.id === config.connectionId);
      return store ? `${store.name}${store.shopId ? ` · shop ${store.shopId}` : ""} · ${store.mode === "database" ? "database" : "Webservice"}` : "No store";
    }
    case "prestashop.orders": case "prestashop.customers": case "prestashop.products":
      return [text("search") || "All", typeof config.days === "number" && config.days > 0 ? `${config.days} days` : "", order()].filter(Boolean).join(" · ");
    case "source.mail": {
      const account = lookups.mailAccounts.find((item) => item.id === config.accountId);
      return account ? account.email : "No account";
    }
    case "mail.messages": {
      const shown = { unread: "Unread", read: "Read", flagged: "Flagged" }[text("filter")] ?? "All";
      return [text("folder") || "INBOX", shown, text("search") ? `“${text("search")}”` : "", typeof config.days === "number" && config.days > 0 ? `${config.days} days` : "", order()].filter(Boolean).join(" · ");
    }
    case "tasks.on-create": case "tasks.on-move": case "tasks.on-update": case "tasks.on-ready": case "tasks.on-deadline": case "tasks.list": {
      const board = lookups.taskBoards.find((item) => item.board_id === config.boardId);
      return [node.kind === "tasks.list" ? "" : config.active === true ? "Active" : "Off", board?.name ?? (config.boardId ? "Missing board" : "Every board"),
        [listName(text("fromListId")), listName(text("toListId") || text("listId"))].filter(Boolean).join(" → ")].filter(Boolean).join(" · ");
    }
    case "output.tasks": return [lookups.taskBoards.find((item) => item.board_id === config.boardId)?.name ?? "No board", listName(text("listId")), config.auto === true ? "Automatic" : ""].filter(Boolean).join(" · ");
    case "tasks.move": return listName(text("listId")) || "No column";
    case "tasks.create": return [listName(text("listId")) || "No column", text("title")].filter(Boolean).join(" · ");
    case "tasks.label": {
      const label = lookups.taskBoards.flatMap((item) => item.labels).find((item) => item.label_id === config.labelId);
      return label ? `${config.mode === "remove" ? "Remove" : "Add"} ${label.name}` : "No label";
    }
    case "tasks.comment": return text("text") || "No text";
    case "flow.foreach": return [config.once === false ? "Every row, each time" : "Each row once", config.active === true ? "runs by itself" : ""].filter(Boolean).join(" · ");
    case "agent.prompt": return text("prompt").replace(/\s+/g, " ").slice(0, 120) || "No prompt";
    case "calendar.events": return lookups.calendars.find((item) => item.calendar_id === config.calendarId)?.name ?? "Every calendar";
    case "calendar.create": return [lookups.calendars.find((item) => item.calendar_id === config.calendarId)?.name ?? "No calendar", text("title")].filter(Boolean).join(" · ");
    case "files.write": return [text("folder") || "No folder", text("name")].filter(Boolean).join(" · ");
    case "files.move": case "files.copy": return text("folder") || "No folder";
    case "contacts.create": return text("name") || "No name";
    case "notes.create": return text("body").replace(/\s+/g, " ").slice(0, 80) || "No text";
    case "mail.reply": case "mail.send": return [config.delivery === "send" ? "Sent without review" : "To review in Mail", text("to")].filter(Boolean).join(" · ");
    case "input.search": return text("default") ? `“${text("default")}” until searched` : "Everything until searched";
    case "source.api": return lookups.apis.find((item) => item.id === config.connectionId)?.baseUrl.replace(/^https?:\/\//, "") ?? "No API";
    case "api.request": return text("path") || "The API's address";
    case "input.details": return text("example") ? `When opened · example: ${text("example")}` : "When an object is opened";
    case "output.details": {
      const facts = Array.isArray(config.facts) ? config.facts.length : 0;
      return ["Shown in the object's details", facts ? `${facts} value${facts > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
    }
    case "output.tracks": {
      const definition = definitions.get(node.kind);
      const trail = Number(configValue(node, definition, "trail"));
      return `Every ${configValue(node, definition, "refresh")} s${trail > 0 ? ` · ${trail} min trail` : ""}`;
    }
    case "output.mail": {
      const account = lookups.mailAccounts.find((item) => item.id === config.replyAccountId);
      return `${text("name") || "Mailbox"}${account ? ` · replies from ${account.email}` : ""}`;
    }
    case "shopify.graphql": return (text("query") || "locations…").replace(/\s+/g, " ").slice(0, 80);
    case "source.folder": return lookups.folders.find((item) => item.id === config.folderId)?.name ?? (text("path") || "No folder");
    case "source.csv": return lookups.csvFiles.find((item) => item.id === config.fileId)?.name ?? "No file";
    case "output.trajectories": return configValue(node, definitions.get(node.kind), "playback") === "loop" ? "Repeated without end" : "When it was recorded";
    case "orbits.model": case "trajectories.model": {
      const where = configValue(node, definitions.get(node.kind), "where") as BindingWhere;
      return `${text("asset").split("/").slice(-2).join("/") || "No model"} if ${describeWhere(where, node.kind === "orbits.model" ? "any object" : "any trajectory")}`;
    }
    case "source.http": return text("url") ? `${text("method") || "GET"} · ${text("url")}` : "No URL";
    case "source.remote-file": return text("url") || "No URL";
    case "transform.parse-csv": return text("column") ? `From ${text("column")}${config.convertNumbers === false ? "" : " · numbers"}` : "No CSV column";
    case "transform.date": {
      const parts = ["year", "month", "day", ...(config.time === false ? [] : ["hour", "minute", "second"])].map(text).filter(Boolean);
      return `${parts.length ? parts.join(" + ") : "Automatic columns"} → ${text("target") || "date"}`;
    }
    case "transform.key": {
      const from = config.mode === "column" ? text("column") || "No key column" : config.mode === "number" ? "Row number" : "Row content";
      return `${from} → ${text("target") || "id"}`;
    }
    case "transform.parse-json": return text("column") ? `From ${text("column")}${text("path") ? ` · ${text("path")}` : ""}` : "No JSON column";
    case "query.sql": return text("sql").replace(/\s+/g, " ") || "No query";
    case "query.table": return text("table") ? [`${text("table")}${text("columns") ? ` (${text("columns")})` : ""}`,
      text("orderBy") ? `${text("orderBy")} ${config.direction === "desc" ? "↓" : "↑"}` : "newest first", Number(config.limit) > 0 ? `first ${config.limit}` : ""].filter(Boolean).join(" · ") : "No table";
    case "contacts.link": return text("label")
      ? `${text("label")}: ${text("fromColumn") || "?"} → ${text("toColumn") || "?"}`
      : "Name the dimension";
    case "transform.join": {
      if (!text("leftKey") || !text("rightKey")) return "Choose the keys";
      const type = String(config.joinType ?? "left").toUpperCase();
      const joined = Array.isArray(config.columns) && config.columns.length ? config.columns.join(", ") : text("replaceWith") || "all columns";
      const replace = config.keyMode === "replace" || (config.keyMode === undefined && !!text("replaceWith"));
      return `${type} ${text("leftKey")} = ${text("rightKey")} · ${replace ? `${text("leftKey")} → ${joined}` : `+ ${joined}`}`;
    }
    case "locations.timeline": return text("eventKey")
      ? `${text("eventKey")} = ${text("locationKey") || "key"} · ${text("start") || "auto dates"}${text("end") ? ` → ${text("end")}` : ""}`
      : "Choose the event column";
    case "files.list": return `${text("extensions") || "all files"}${config.recursive ? " · recursive" : ""}`;
    case "files.photo": return config.located === false ? "Every photo" : "Photos with a GPS position";
    case "output.locations": return text("display") === "images" ? `Images · ${text("size") || "medium"}` : "Points";
    case "files.match": return text("column") ? `by ${text("column")}` : "Choose the file column";
    case "transform.filter": {
      const operator = definitions.get(node.kind)?.fields.find((field) => field.key === "operator")?.options?.find((option) => option.value === (config.operator ?? "equals"))?.label;
      return text("column") ? `${text("column")} ${operator ?? ""} ${["empty", "not_empty"].includes(String(config.operator)) ? "" : `"${text("value")}"`}` : "No condition";
    }
    case "transform.sort": return [text("column") ? `${text("column")} ${config.direction === "desc" ? "↓" : "↑"}` : "newest first", Number(config.limit) > 0 && `first ${config.limit}`].filter(Boolean).join(" · ");
    case "bind.contact": case "bind.event": case "bind.file": case "bind.location": case "bind.orbit": case "bind.track": {
      const bound = Object.values((config.bindings ?? {}) as Record<string, { mode?: string }>).filter((binding) => binding?.mode && binding.mode !== "none").length;
      return bound ? `${bound} field${bound > 1 ? "s" : ""} bound, others auto` : "Automatic bindings";
    }
    case "output.contacts": {
      if (configValue(node, definitions.get(node.kind), "mode") === "live") return `Live book in Contacts · ${configValue(node, definitions.get(node.kind), "readOnly") === false ? "editable" : "read-only"}`;
      const book = lookups.books.find((item) => item.id === config.bookId) ?? (config.bookId ? undefined : lookups.books.find((item) => item.isDefault));
      return [config.bookId && !book ? "Missing address book" : book?.name ?? "Default book", text("tag") ? `tag: ${text("tag")}` : ""].filter(Boolean).join(" · ");
    }
    case "output.events": {
      if (configValue(node, definitions.get(node.kind), "mode") === "live") return `Live calendar in Planning · ${configValue(node, definitions.get(node.kind), "readOnly") === false ? "editable" : "read-only"}`;
      return lookups.calendars.find((item) => item.calendar_id === config.calendarId)?.name ?? "No calendar";
    }
    case "output.files": return text("folder") ? `${text("folder")} · ${config.mode === "copy" ? "copies" : "links"}` : "No folder";
    default: return "";
  }
}

const TOOL_KEYS: Record<string, AnnotationTool | undefined> = { z: "zone", t: "text", n: "note", i: "line" };
/** With Alt; Shift turns the two centers into distributions. */
const ALIGN_KEYS: Record<string, Arrangement> = { a: "left", d: "right", w: "top", s: "bottom", h: "center", v: "middle" };
const NUDGES: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
/** What was last copied and where its last copy went. Outlives the editor, so it can be pasted into another graph. */
let clipboard: { clip: Clip; offset: { x: number; y: number } } | null = null;

/** The letter pressed; on a Mac, Alt types another character and only the key's place tells. */
const letterOf = (event: KeyboardEvent) => /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : event.code.replace(/^Key/, "").toLowerCase();

function GraphEditor({ graphId, appReadOnly, access, catalog, definitions, lookups, onSaved, onSaveAs, onDeleted, onBack, onSaveStateChange, onOpenTargetsChange, actions }: {
  graphId: string; /** Their group only looks at graphs. */ appReadOnly: boolean; /** Their role on this graph, as the list knows it. */ access?: FileRole; catalog: GraphCatalog; definitions: Definitions; lookups: Lookups;
  onSaved: (graph: Graph) => void; onDeleted: () => void; onBack: () => void;
  /** Creates a new graph from the document on screen, then opens it. */
  onSaveAs: (name: string, description: string, document: GraphDocument) => Promise<void>;
  /** The save state is shown in the top status bar, beside the file picker; null while no graph is loaded. */
  onSaveStateChange: (state: SaveState | null) => void;
  /** The outputs an app can show, also listed in the File menu; empty while no graph is loaded. */
  onOpenTargetsChange: (targets: OpenTarget[]) => void;
  actions: RefObject<EditorActions | null>;
}) {
  const navigate = useNavigate();
  const toaster = useToaster();
  const [graph, setGraph] = useState<Graph | null>(null);
  const readOnly = appReadOnly || (access ?? graph?.access) === "viewer";
  const [loadError, setLoadError] = useState("");
  const [history, setHistory] = useState<History | null>(null);
  const [draft, setDraft] = useState<GraphDocument | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const [selection, setSelection] = useState<Selection>(emptySelection);
  // ?node=<id> (from Orders, for instance): that node comes selected, its settings open in the inspector.
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedNode = searchParams.get("node");
  const [run, setRun] = useState<RunResult | null>(null);
  const [running, setRunning] = useState(false);
  /** The document `run` belongs to. */
  const [ranDocument, setRanDocument] = useState<GraphDocument | null>(null);
  /** The run as the canvas shows it, node by node; null once it is over. */
  const [live, setLive] = useState<LiveRun | null>(null);
  const [autoRun, setAutoRun] = useState(() => localStorage.getItem("serverhub.graph.autorun") !== "off");
  // Headers only: hides node bodies to see the whole flow at once.
  const [compact, setCompactState] = useState(() => localStorage.getItem("serverhub.graph.compact") === "on");
  // Data preview of the selected node; with no node selected there is nothing to preview, so it hides.
  const [previewOpen, setPreviewOpenState] = useState(() => localStorage.getItem("serverhub.graph.preview") !== "off");
  const setPreviewOpen = (next: boolean) => { setPreviewOpenState(next); localStorage.setItem("serverhub.graph.preview", next ? "on" : "off"); };
  const setCompact = (next: boolean) => { setCompactState(next); localStorage.setItem("serverhub.graph.compact", next ? "on" : "off"); };
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const loaded = graph !== null;
  useEffect(() => { if (loaded) onSaveStateChange(saveState); }, [loaded, saveState, onSaveStateChange]);
  useEffect(() => () => onSaveStateChange(null), [onSaveStateChange]);
  const [palette, setPalette] = useState<PaletteRequest | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savingAs, setSavingAs] = useState(false);
  const [previewHeight, setPreviewHeight] = useState(() => Number(localStorage.getItem("serverhub.graph.previewHeight")) || 240);
  const [name, setName] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetchGraph(graphId).then((loaded) => {
      if (cancelled) return;
      setGraph(loaded); setName(loaded.name);
      setHistory({ past: [], present: loaded.document, future: [] });
    }).catch((error: Error) => { if (!cancelled) setLoadError(error.message); });
    return () => { cancelled = true; };
  }, [graphId]);

  const document = draft ?? history?.present ?? null;
  const documentRef = useRef(document);
  documentRef.current = document;
  const hasDocument = document !== null;
  useEffect(() => {
    if (!linkedNode || !hasDocument) return;
    if (documentRef.current?.nodes.some((node) => node.id === linkedNode)) {
      setSelection(selectNodes([linkedNode]));
      // The inspector that opens narrows the canvas: frame the graph again once it is there.
      requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new Event("graph:fit"))));
    }
    setSearchParams((params) => { const next = new URLSearchParams(params); next.delete("node"); return next; }, { replace: true });
  }, [linkedNode, hasDocument, setSearchParams]);

  /** The last recorded document, without what is being dragged. */
  const presentRef = useRef(history?.present);
  presentRef.current = history?.present;
  const definitionsRef = useRef(definitions);
  definitionsRef.current = definitions;
  const change = useCallback((next: GraphDocument, options?: { transient?: boolean; coalesce?: string }) => {
    // Every edit goes through here: a reader moves around, selects and runs, and the graph stays as it is saved.
    if (readOnly) return;
    if (options?.transient) { setDraft(next); return; }
    setDraft(null);
    const previous = presentRef.current;
    // Auto layout arranges within the same undo step as the change that called for it.
    const moved = next.autoLayout && previous && (!previous.autoLayout || layoutSignature(next) !== layoutSignature(previous));
    const recorded = moved ? tidy(next, definitionsRef.current, measureCanvas()) : next;
    presentRef.current = recorded;
    setHistory((current) => current ? record(current, recorded, options?.coalesce) : current);
  }, [readOnly]);

  // ── Saving ──────────────────────────────────────────────────────────────────
  const savedDocument = useRef<string>("");
  const graphRef = useRef(graph);
  graphRef.current = graph;
  useEffect(() => { if (graph && !savedDocument.current) savedDocument.current = JSON.stringify(graph.document); }, [graph]);

  const saveNow = useCallback(async (requested: { name?: string; document?: GraphDocument }): Promise<boolean> => {
    const current = graphRef.current;
    if (!current) return false;
    // Only what still differs from the saved graph: an earlier save may have covered it.
    const patch = {
      ...(requested.name !== undefined && requested.name !== current.name ? { name: requested.name } : {}),
      ...(requested.document && JSON.stringify(requested.document) !== savedDocument.current ? { document: requested.document } : {}),
    };
    if (!Object.keys(patch).length) {
      setSaveState(JSON.stringify(documentRef.current) === savedDocument.current ? "saved" : "unsaved");
      return true;
    }
    setSaveState("saving");
    try {
      const saved = await updateGraph(current.id, { ...patch, expectedUpdatedAt: current.updated_at });
      graphRef.current = saved;
      setGraph(saved);
      if (patch.document) savedDocument.current = JSON.stringify(patch.document);
      setSaveState(JSON.stringify(documentRef.current) === savedDocument.current ? "saved" : "unsaved");
      onSaved(saved);
      return true;
    } catch (error) {
      setSaveState("error");
      const conflict = error instanceof ApiError && error.status === 409;
      toaster.error(conflict ? "Graph changed elsewhere" : "Saving failed", {
        description: error instanceof Error ? error.message : undefined,
        ...(conflict ? { action: { label: "Reload", onClick: () => window.location.reload() } } : {}),
      });
      return false;
    }
  }, [onSaved, toaster]);
  // One save at a time: each one names the version it replaces, so two at once would conflict with each other.
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const save = useCallback((patch: { name?: string; document?: GraphDocument }): Promise<boolean> => {
    const next = saveQueue.current.then(() => saveNow(patch));
    saveQueue.current = next;
    return next;
  }, [saveNow]);

  const present = history?.present;
  useEffect(() => {
    if (!present || JSON.stringify(present) === savedDocument.current) return;
    setSaveState("unsaved");
    const timer = window.setTimeout(() => { void save({ document: present }); }, 700);
    return () => window.clearTimeout(timer);
  }, [present, save]);

  const flush = () => save({ document: present });
  /** File > Save: the name being typed and the document, without waiting for the automatic save. */
  const saveManually = async () => {
    if (!graph || readOnly) return;
    if (!name.trim()) setName(graph.name);
    if (await save({ name: name.trim() || graph.name, document: present })) toaster.success("Graph saved");
  };
  /** Saves first: the other app reads the saved graph, and leaving drops the automatic save. */
  const openOutput = async (to: string) => { if (await flush()) navigate(to); };
  useImperativeHandle(actions, () => ({
    open: (to) => { void openOutput(to); },
    rename: (next) => { setName(next); return save({ name: next }); },
    save: () => { void saveManually(); }, saveAs: () => setSavingAs(true), remove: () => setDeleting(true),
  }));

  // ── Running ─────────────────────────────────────────────────────────────────
  const runController = useRef<AbortController | null>(null);
  /** A real run of the saved graph: "here" when this page follows it, "elsewhere" when it was started before or by someone else. */
  const [real, setReal] = useState<"here" | "elsewhere" | null>(null);
  const [confirmReal, setConfirmReal] = useState(false);
  const [runVersion, setRunVersion] = useState(0);
  const execute = useCallback(async (target: GraphDocument) => {
    runController.current?.abort();
    const controller = new AbortController();
    runController.current = controller;
    setRunning(true);
    setLive({ node: null, fraction: null, results: {} });
    // Most nodes take a few milliseconds: each one stays lit long enough to be followed, about a second in all.
    const step = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : Math.min(160, 1200 / Math.max(1, target.nodes.length));
    let shown = Promise.resolve();
    const show = (progress: RunProgress) => {
      shown = shown.then(async () => {
        if (controller.signal.aborted) return;
        setLive((current) => progress.type === "start" ? { node: progress.id, fraction: null, results: current?.results ?? {} }
          : progress.type === "progress" ? { node: progress.id, fraction: progress.fraction, results: current?.results ?? {} }
          : { node: null, fraction: null, results: { ...current?.results, [progress.id]: progress.result } });
        if (progress.type === "start" && step) await new Promise((resolve) => window.setTimeout(resolve, step));
      });
    };
    try {
      const result = await runGraph(target, graphId, controller.signal, show);
      if (!controller.signal.aborted) { setRun(result); setRanDocument(target); }
      await shown;
    } catch (error) {
      if (!controller.signal.aborted) toaster.error("Run failed", { description: error instanceof Error ? error.message : undefined });
    } finally {
      if (runController.current === controller) { setRunning(false); setLive(null); }
      controller.abort(); // Drops what is left to show when the run failed.
    }
  }, [toaster, graphId]);

  // Following a run started elsewhere, or before this page was opened.
  useEffect(() => {
    if (real === "here") return;
    let cancelled = false;
    const check = () => fetchGraphRuns(graphId).then(({ running: active }) => {
      if (cancelled) return;
      if (real === "elsewhere" && !active) setRunVersion((version) => version + 1);
      setReal(active ? "elsewhere" : null);
    }).catch(() => undefined);
    void check();
    const timer = window.setInterval(() => { if (window.document.visibilityState === "visible") void check(); }, real ? 4000 : 30_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [graphId, real]);

  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  /** Runs the saved graph for real: actions write, agents answer. */
  const executeReal = async () => {
    const target = documentRef.current;
    setConfirmReal(false);
    if (!target || !await save({ document: target })) return;
    runController.current?.abort();
    setReal("here"); setRunning(false);
    setLive({ node: null, fraction: null, results: {} });
    try {
      const result = await executeGraph(graphId, undefined, (progress) => {
        if (!mounted.current) return;
        setLive((current) => progress.type === "result" ? { node: null, fraction: null, results: { ...current?.results, [progress.id]: progress.result } }
          : { node: progress.id, fraction: progress.type === "progress" ? progress.fraction : null, results: current?.results ?? {} });
      });
      if (!mounted.current) return;
      setRun((current) => ({ nodes: { ...current?.nodes, ...result.nodes }, durationMs: result.durationMs }));
      setRanDocument(target);
      lastRun.current = logicSignature(target);
      const loops = Object.values(result.loops);
      const sum = (key: "done" | "failed" | "skipped" | "left") => loops.reduce((total, loop) => total + loop[key], 0);
      const errors = Object.entries(result.nodes).filter(([, item]) => item.status === "error").map(([id, item]) => `${titles[id] ?? id}: ${item.error}`);
      const rowErrors = loops.flatMap((loop) => loop.errors.map((item) => `${item.label}: ${item.error}`));
      const drafts = target.nodes.some((node) => (node.kind === "mail.reply" || node.kind === "mail.send") && node.config.delivery !== "send" && result.nodes[node.id]?.status === "ok");
      toaster.show({
        title: result.stopped ? "Run stopped" : loops.length ? `${sum("done").toLocaleString()} row${sum("done") === 1 ? "" : "s"} handled` : errors.length ? "Run finished with errors" : "Run finished",
        description: [sum("failed") ? `${sum("failed")} failed` : "", sum("skipped") ? `${sum("skipped")} already handled` : "", sum("left") ? `${sum("left")} left for the next run` : "", rowErrors[0] ?? errors[0] ?? ""].filter(Boolean).join(" · ") || undefined,
        status: errors.length || sum("failed") ? "warning" : result.stopped ? "info" : "success", duration: 10_000,
        ...(drafts ? { action: { label: "Review in Mail", onClick: () => navigate("/mail?review=1") } } : {}),
      });
    } catch (error) {
      if (mounted.current) toaster.error("Run failed", { description: error instanceof Error ? error.message : undefined });
    } finally {
      if (mounted.current) { setLive(null); setReal(null); setRunVersion((version) => version + 1); }
    }
  };
  const stopReal = () => { stopGraph(graphId).catch((error: Error) => toaster.error("The run could not be stopped", { description: error.message })); };

  const signature = present ? logicSignature(present) : "";
  const lastRun = useRef("");
  useEffect(() => {
    if (!present || !autoRun || real === "here" || signature === lastRun.current) return;
    const timer = window.setTimeout(() => { lastRun.current = signature; void execute(present); }, lastRun.current ? 650 : 0);
    return () => window.clearTimeout(timer);
  }, [signature, autoRun, present, execute, real]);
  useEffect(() => () => runController.current?.abort(), []);

  const runNow = useCallback(() => {
    const current = documentRef.current;
    if (current && real !== "here") { lastRun.current = logicSignature(current); void execute(current); }
  }, [execute, real]);

  // ── Node operations ─────────────────────────────────────────────────────────
  const selectedNode = document && selection.nodes.length === 1 && !selection.annotations.length ? document.nodes.find((node) => node.id === selection.nodes[0]) : undefined;
  const selectedDefinition = selectedNode ? definitions.get(selectedNode.kind) : undefined;

  const updateNode = (id: string, update: (node: GraphNode) => GraphNode, coalesce?: string) => {
    if (!document) return;
    change({ ...document, nodes: document.nodes.map((node) => node.id === id ? update(node) : node) }, { coalesce });
  };

  const removeSelection = useCallback(() => {
    const current = documentRef.current;
    if (!current) return;
    if (selection.edge || selection.nodes.length || selection.annotations.length) change(removeItems(current, selection));
    setSelection(emptySelection);
  }, [selection, change]);

  const duplicateSelection = useCallback(() => {
    const current = documentRef.current;
    if (!current || !(selection.nodes.length + selection.annotations.length)) return;
    const copy = duplicateItems(current, selection);
    change(copy.document);
    setSelection(copy.selection);
  }, [selection, change]);

  const copySelection = () => {
    const clip = document && copyItems(document, selection);
    if (clip) clipboard = { clip, offset: { x: 0, y: 0 } };
    return !!clip;
  };
  /** Each paste lands a little lower than the one before, or in the middle of the view when that is out of sight. */
  const pasteClipboard = () => {
    const current = documentRef.current;
    const canvas = window.document.querySelector<HTMLElement>("[data-graph-canvas]");
    const bounds = clipboard && boundsOf([...boxesOf(clipboard.clip, definitions).values()]);
    if (!current || !canvas || !clipboard || !bounds) return;
    let offset = { x: clipboard.offset.x + COPY_OFFSET, y: clipboard.offset.y + COPY_OFFSET };
    const middle = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const [x, y] = [(middle.x + offset.x) * view.zoom + view.x, (middle.y + offset.y) * view.zoom + view.y];
    if (x < 0 || y < 0 || x > canvas.clientWidth || y > canvas.clientHeight) {
      offset = { x: snap((canvas.clientWidth / 2 - view.x) / view.zoom - middle.x), y: snap((canvas.clientHeight / 2 - view.y) / view.zoom - middle.y) };
    }
    const pasted = pasteItems(current, clipboard.clip, offset);
    clipboard = { ...clipboard, offset };
    change(pasted.document);
    setSelection(pasted.selection);
  };

  // ── Layout and annotations ──────────────────────────────────────────────────
  const [tool, setTool] = useState<AnnotationTool | null>(null);
  const selectedCount = selection.nodes.length + selection.annotations.length;
  const selectedAnnotation = selectedCount === 1 ? document?.annotations?.find((item) => item.id === selection.annotations[0]) : undefined;
  const tidiesPart = (selectedCount > 1 || selectedAnnotation?.type === "zone") && !document?.autoLayout;
  /** Sets which way a zone goes, and arranges it that way at once (auto layout does it by itself). */
  const setDirection = (id: string, direction: ZoneDirection | undefined) => {
    if (!document) return;
    const next = updateAnnotation(document, id, { direction });
    change(direction && !document.autoLayout ? tidy(next, definitions, measureCanvas(), selectAnnotations([id])) : next);
  };
  const toggleBold = () => {
    const texts = (document?.annotations ?? []).filter((item) => item.type === "text" || item.type === "note").filter((item) => selection.annotations.includes(item.id));
    if (!document || !texts.length) return;
    const bold = !texts.every(isBold);
    change(texts.reduce((next, item) => updateAnnotation(next, item.id, { bold }), document));
  };
  const arrangeSelection = (how: Arrangement) => {
    if (!document || document.autoLayout) return;
    const next = arrange(document, selection, boxesOf(document, definitions, measureCanvas()), how);
    if (next !== document) change(next);
  };
  /** Arranges the selection when it holds several items or a zone, else the whole graph. */
  const tidyNow = () => {
    if (!document) return;
    const part = tidiesPart;
    const next = tidy(document, definitions, measureCanvas(), part ? selection : undefined);
    if (layoutSignature(next) !== layoutSignature(document)) change(next);
    if (!part) frameSoon();
  };
  const frameSoon = () => requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new Event("graph:fit"))));
  const setAutoLayout = (on: boolean) => {
    if (!document) return;
    const { autoLayout: _previous, ...rest } = document;
    void _previous;
    change(on ? { ...rest, autoLayout: true } : rest);
    if (on) frameSoon();
  };
  const groupSelection = () => {
    if (!document) return;
    const box = zoneAround(document, selection, boxesOf(document, definitions, measureCanvas()));
    if (!box) return;
    const zone = newAnnotation("zone", box);
    change({ ...document, annotations: [...(document.annotations ?? []), zone] });
    setSelection(selectAnnotations([zone.id]));
  };

  const addNode = (definition: NodeDefinition, request: PaletteRequest) => {
    const current = documentRef.current;
    if (!current) return;
    if (request.between) {
      const inserted = insertBetween(current, definition, request.between.from, request.between.to);
      if (inserted) { change(inserted.document); setSelection(selectNodes([inserted.node.id])); frameSoon(); }
      setPalette(null);
      return;
    }
    const pending = request.pending;
    const x = pending?.direction === "in" ? request.graph.x - NODE_WIDTH : request.graph.x;
    const node = newNode(definition, x, request.graph.y - 20);
    let next: GraphDocument = { ...current, nodes: [...current.nodes, node] };
    if (pending) {
      const pin = compatiblePin(definition, pending);
      if (pin) next = pending.direction === "out"
        ? connect(next, { from: pending.node, fromPin: pending.pin, to: node.id, toPin: pin })
        : connect(next, { from: node.id, fromPin: pin, to: pending.node, toPin: pending.pin });
    }
    change(next);
    setSelection(selectNodes([node.id]));
    setPalette(null);
  };

  /** A wire dropped on a pin that does not take it: offers what fits between the two, or says that nothing does. */
  const between = useMemo(() => {
    const target = palette?.between && document?.nodes.find((node) => node.id === palette.between!.to.node);
    if (!palette?.between || !target) return null;
    const { from, to } = palette.between;
    return { nodes: adapters(definitions, from.type, to.type, target.kind), text: `${pinColors[from.type].label} → ${pinColors[to.type].label}. Pick one: it is inserted and connected on both sides.` };
  }, [palette, document, definitions]);
  const requestPalette = (request: PaletteRequest) => {
    const target = request.between && document?.nodes.find((node) => node.id === request.between!.to.node);
    if (request.between && target && !adapters(definitions, request.between.from.type, request.between.to.type, target.kind).length) {
      toaster.info("These pins do not connect", { description: `${titles[target.id]} expects ${pinColors[request.between.to.type].label.toLowerCase()}, not ${pinColors[request.between.from.type].label.toLowerCase()}, and no node converts them.` });
      return;
    }
    setPalette(request);
  };

  const openPaletteAtPointer = useCallback(() => {
    const canvas = window.document.querySelector<HTMLElement>("[data-graph-canvas]");
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const pointer = canvasPointer;
    const inside = pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;
    const screen = inside ? { x: pointer.x - rect.left, y: pointer.y - rect.top } : { x: rect.width / 2 - 140, y: rect.height / 3 };
    setPalette({ screen, graph: { x: (screen.x - view.x) / view.zoom, y: (screen.y - view.y) / view.zoom } });
  }, [view]);

  // ── Keyboard ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key === "Enter") { event.preventDefault(); runNow(); return; }
      if (mod && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (event.repeat || !graph || deleting || savingAs) return;
        if (event.shiftKey) setSavingAs(true); else void saveManually();
        return;
      }
      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "b" && selection.annotations.length) { event.preventDefault(); toggleBold(); return; }
      if (isEditable(event.target) || palette || deleting || savingAs) return;
      if (mod && event.key.toLowerCase() === "z") { event.preventDefault(); setDraft(null); setHistory((current) => current && (event.shiftKey ? redo(current) : undo(current))); }
      else if (mod && event.key.toLowerCase() === "y") { event.preventDefault(); setHistory((current) => current && redo(current)); }
      else if (mod && event.key.toLowerCase() === "d") { event.preventDefault(); duplicateSelection(); }
      else if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "c") {
        // Text selected on the page (a preview, an error) is copied by the browser.
        if (window.getSelection()?.isCollapsed !== false && copySelection()) event.preventDefault();
      }
      else if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "v") { if (clipboard) { event.preventDefault(); pasteClipboard(); } }
      else if (mod && event.key.toLowerCase() === "a") { event.preventDefault(); setSelection({
        nodes: documentRef.current?.nodes.map((node) => node.id) ?? [], annotations: documentRef.current?.annotations?.map((item) => item.id) ?? [], edge: null,
      }); }
      else if (mod && event.key.toLowerCase() === "g") { event.preventDefault(); groupSelection(); }
      else if (event.altKey && !mod && ALIGN_KEYS[letterOf(event)]) {
        event.preventDefault();
        const how = ALIGN_KEYS[letterOf(event)];
        arrangeSelection(!event.shiftKey ? how : how === "center" ? "spread-x" : how === "middle" ? "spread-y" : how);
      }
      else if (!mod && !event.altKey && NUDGES[event.key] && selectedCount && document && !document.autoLayout) {
        event.preventDefault();
        const [x, y] = NUDGES[event.key];
        const step = event.shiftKey ? GRID * 4 : GRID;
        change(nudge(document, selection, x * step, y * step), { coalesce: "nudge" });
      }
      else if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); removeSelection(); }
      else if (event.shiftKey && event.key.toLowerCase() === "a") { event.preventDefault(); openPaletteAtPointer(); }
      else if (!mod && event.key.toLowerCase() === "f") window.dispatchEvent(new Event("graph:fit"));
      else if (!mod && !event.shiftKey && event.key.toLowerCase() === "h") setCompact(!compact);
      else if (!mod && !event.altKey && event.key.toLowerCase() === "l") { if (event.shiftKey) setAutoLayout(!document?.autoLayout); else tidyNow(); }
      else if (!mod && !event.altKey && !event.shiftKey && TOOL_KEYS[event.key.toLowerCase()]) {
        event.preventDefault(); // The letter must not land in the field a click opens.
        const next = TOOL_KEYS[event.key.toLowerCase()] ?? null;
        if (!readOnly) setTool((current) => current === next ? null : next);
      }
      else if (event.key === "Escape") { if (tool) setTool(null); else setSelection(emptySelection); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // ── Output actions and exports ──────────────────────────────────────────────
  const apply = async (nodeId: string) => {
    if (!graph) return;
    setApplying(nodeId);
    try {
      await flush();
      const result = await applyGraphOutput(graph.id, nodeId);
      announce(result);
    } catch (error) {
      toaster.error("Action failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setApplying(null); }
  };
  /** Bulk action on a node's files: saves first (the server runs the saved graph), then re-runs to show what is left. */
  const fileAction = async (nodeId: string, body: FileActionInput) => {
    if (!graph) throw new Error("Save the graph first.");
    await flush();
    const result = await runGraphFileAction(graph.id, nodeId, body);
    const verb = body.action === "delete" ? "deleted" : body.action === "move" ? "moved" : "copied";
    toaster.show({
      title: `${result.done.toLocaleString()} file${result.done === 1 ? "" : "s"} ${verb} · ${formatSize(result.size)}`,
      description: [result.skipped ? `${result.skipped} already in place` : "", result.failed.length ? `${result.failed.length} failed — ${result.failed[0].key}: ${result.failed[0].error}` : ""]
        .filter(Boolean).join(" · ") || undefined,
      status: result.failed.length ? "warning" : "success", duration: 8000,
      ...(result.folder ? { action: { label: "Open in Files", onClick: () => navigate(`/files?path=${encodeURIComponent(result.folder!)}`) } } : {}),
    });
    runNow();
  };
  const announce = (result: ApplyResult) => {
    const noun = result.kind === "contacts" ? "contact" : result.kind === "events" ? "event" : result.kind === "orders" ? "order" : result.kind === "tasks" ? "task" : "file";
    const parts = [`${result.created} new`, `${result.updated} updated`, ...(result.failed.length ? [`${result.failed.length} failed`] : [])];
    const target = result.kind === "contacts" ? { label: "Open Contacts", to: `/contacts${result.bookId ? `?book=${encodeURIComponent(result.bookId)}` : ""}` }
      : result.kind === "events" ? { label: "Open Calendar", to: "/planning" }
        : result.kind === "orders" ? { label: "Open Orders", to: "/orders" }
        : result.kind === "tasks" ? { label: "Open Tasks", to: `/tasks?board=${encodeURIComponent(result.boardId ?? "")}` }
        : { label: "Open in Files", to: `/files?path=${encodeURIComponent(result.folder ?? "/")}` };
    toaster.show({
      title: `${result.created + result.updated} ${noun}${result.created + result.updated === 1 ? "" : "s"} ${result.kind === "files" ? "collected" : "synced"}`,
      description: `${parts.join(" · ")}${result.failed[0] ? ` — ${result.failed[0].key}: ${result.failed[0].error}` : ""}${result.notes?.length ? ` ${result.notes.join(" ")}` : ""}`,
      status: result.failed.length ? "warning" : "success", duration: 8000,
      action: { label: target.label, onClick: () => navigate(target.to) },
    });
  };
  const exportCsv = async () => {
    if (!selectedNode || !document) return;
    setExporting(true);
    try {
      const data = await exportGraphNode(document, selectedNode.id, graphId);
      const blob = new Blob([`\uFEFF${toCsv(data.columns, data.rows)}`], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = `${(graph?.name ?? "graph").replace(/[^\w.-]+/g, "-")}-${titles[selectedNode.id].replace(/[^\w.-]+/g, "-")}.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toaster.error("Export failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setExporting(false); }
  };

  // ── Derived ─────────────────────────────────────────────────────────────────
  const columnsByNode = useMemo(() => Object.fromEntries(Object.entries(run?.nodes ?? {})
    .map(([id, result]) => [id, result.output && "columns" in result.output ? result.output.columns : undefined])), [run]);
  const summaries = useMemo(() => Object.fromEntries((document?.nodes ?? []).map((node) => [node.id, summarize(node, lookups, definitions)])), [document, lookups, definitions]);
  const titles = useMemo(() => Object.fromEntries((document?.nodes ?? []).map((node) => [node.id, titleOf(node, lookups, definitions)])), [document, lookups, definitions]);
  const { isAppEnabled } = useEnvironments();
  const openTargetsKey = useMemo(() => {
    const links = (present?.nodes ?? []).flatMap((node) => outputLink(graphId, node, definitions.get(node.kind)) ?? []).filter((link) => isAppEnabled(link.appId));
    const seen = new Map<string, number>();
    return JSON.stringify(links.map((link): OpenTarget => {
      const several = links.filter((item) => item.app === link.app).length > 1;
      const label = `Open in ${link.app}${several ? `: ${titles[link.nodeId]}` : ""}`;
      const count = (seen.get(label) ?? 0) + 1;
      seen.set(label, count);
      return { nodeId: link.nodeId, label: count > 1 ? `${label} (${count})` : label, to: link.to };
    }));
  }, [present, graphId, definitions, isAppEnabled, titles]);
  // Same targets, same array: editing elsewhere in the graph does not rebuild the top bar.
  const openTargets = useMemo(() => JSON.parse(openTargetsKey) as OpenTarget[], [openTargetsKey]);
  useEffect(() => { onOpenTargetsChange(openTargets); }, [openTargets, onOpenTargetsChange]);
  useEffect(() => () => onOpenTargetsChange(noTargets), [onOpenTargetsChange]);
  const results = run?.nodes ?? {};
  const stale = useMemo(() => present && !live ? staleNodes(present, ranDocument) : new Set<string>(), [present, ranDocument, live]);
  const liveNode = live?.node ? document?.nodes.find((node) => node.id === live.node) : undefined;
  const counts = Object.values(results).reduce((acc, result) => ({ ...acc, [result.status]: (acc[result.status] ?? 0) + 1 }), {} as Record<string, number>);

  const actionNodes = document ? realActions(document, definitions) : [];

  if (loadError) return <div className="m-auto p-6"><EmptyState title="Graph unavailable" description={loadError}
    action={<Button variant="secondary" onClick={onBack}>Back to graphs</Button>} /></div>;
  if (!graph || !document) return <GraphLoading />;

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const startY = event.clientY;
    const start = previewHeight;
    const max = window.innerHeight * 0.7;
    const move = (moveEvent: PointerEvent) => setPreviewHeight(Math.round(Math.min(max, Math.max(36, start - (moveEvent.clientY - startY)))));
    const up = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      localStorage.setItem("serverhub.graph.previewHeight", String(Math.round(Math.min(max, Math.max(36, start - (upEvent.clientY - startY))))));
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <AppToolbar title="" className="pt-1.5">
      <input aria-label="Graph name" readOnly={readOnly} value={name} onChange={(event) => setName(event.target.value)}
        onBlur={() => { if (name.trim() && name.trim() !== graph.name) void save({ name: name.trim() }); else setName(graph.name); }}
        onKeyDown={(event) => { if (event.key === "Enter") (event.target as HTMLInputElement).blur(); }}
        className="min-w-0 max-w-xs rounded bg-transparent px-1 text-base font-semibold outline-none focus:bg-white/5" />
      <span className="flex-1" />
      <span className="hidden text-[11px] text-gray-500 md:inline">
        {live ? `Running ${Math.min(Object.keys(live.results).length + 1, document.nodes.length)}/${document.nodes.length}${liveNode ? ` · ${titles[liveNode.id]}` : "…"}` : run ? `${counts.ok ?? 0} ok${counts.error ? ` · ${counts.error} error${counts.error > 1 ? "s" : ""}` : ""}${counts.idle ? ` · ${counts.idle} waiting` : ""} · ${run.durationMs} ms` : ""}
      </span>
      <div className="flex items-center gap-0.5">
        <button type="button" className="rounded p-1.5 text-gray-300 hover:bg-white/10 disabled:opacity-30" aria-label="Undo" title="Undo (Ctrl+Z)"
          disabled={!history?.past.length} onClick={() => { setDraft(null); setHistory((current) => current && undo(current)); }}><LuUndo2 className="h-4 w-4" /></button>
        <button type="button" className="rounded p-1.5 text-gray-300 hover:bg-white/10 disabled:opacity-30" aria-label="Redo" title="Redo (Ctrl+Shift+Z)"
          disabled={!history?.future.length} onClick={() => setHistory((current) => current && redo(current))}><LuRedo2 className="h-4 w-4" /></button>
      </div>
      <button type="button" aria-pressed={previewOpen} onClick={() => setPreviewOpen(!previewOpen)}
        title={previewOpen ? "Hide the data preview" : "Show the data preview of the selected node"}
        className={`rounded p-1.5 transition hover:bg-white/10 ${previewOpen ? "text-white" : "text-gray-500"}`}>
        <LuPanelBottom className="h-4 w-4" /><span className="sr-only">Data preview</span>
      </button>
      <button type="button" aria-pressed={compact} onClick={() => setCompact(!compact)}
        title={compact ? "Show node details (H)" : "Headers only: hide node details (H)"}
        className={`rounded p-1.5 transition hover:bg-white/10 ${compact ? "bg-white/10 text-white" : "text-gray-300"}`}>
        {compact ? <LuUnfoldVertical className="h-4 w-4" /> : <LuFoldVertical className="h-4 w-4" />}
        <span className="sr-only">Headers only</span>
      </button>
      {!readOnly && <Button variant="secondary" onClick={openPaletteAtPointer} title="Add a node (Shift+A, right-click or double-click the canvas)"><LuPlus className="h-4 w-4" />Node</Button>}
      <label className="flex cursor-pointer items-center gap-1.5 text-xs text-gray-300" title="Re-run whenever the graph changes">
        <input type="checkbox" className="accent-white" checked={autoRun}
          onChange={(event) => { setAutoRun(event.target.checked); localStorage.setItem("serverhub.graph.autorun", event.target.checked ? "on" : "off"); }} />
        Auto-run
      </label>
      <Button variant={actionNodes.length ? "secondary" : "primary"} onClick={runNow} loading={running} disabled={real === "here"} title={actionNodes.length ? "Preview (Ctrl+Enter): nothing is written, sent or asked" : "Run (Ctrl+Enter)"}><LuPlay className="h-4 w-4" />{actionNodes.length ? "Preview" : "Run"}</Button>
      {real && !readOnly ? <Button variant="destructive" onClick={stopReal} title="Stop after the node being run"><LuSquare className="h-4 w-4" />Stop{real === "elsewhere" ? " the run in progress" : ""}</Button>
        : !readOnly && actionNodes.length > 0 && <Button onClick={() => setConfirmReal(true)} title="Run the actions and agents of this graph"><LuZap className="h-4 w-4" />Run for real</Button>}
      {openTargets.length > 0 && <span aria-hidden="true" className="h-5 w-px bg-white/15" />}
      {openTargets.length === 1 && <Button variant="secondary" onClick={() => { void openOutput(openTargets[0].to); }}>
        <LuExternalLink className="h-4 w-4" />{openTargets[0].label}
      </Button>}
      {openTargets.length > 1 && <Menu>
        <MenuButton as={Button} variant="secondary"><LuExternalLink className="h-4 w-4" />Open in…<LuChevronDown className="h-3.5 w-3.5" /></MenuButton>
        <MenuItems modal={false} anchor={{ to: "bottom end", gap: 4 }} className="z-50 min-w-48 rounded-lg border border-white/10 bg-zinc-950/95 p-1 text-white shadow-xl backdrop-blur-md focus:outline-none">
          {openTargets.map((target) => <MenuItem key={target.nodeId}>
            <button type="button" onClick={() => { void openOutput(target.to); }}
              className="flex w-full items-center whitespace-nowrap rounded px-3 py-2 text-left text-xs data-[focus]:bg-white/10">{target.label}</button>
          </MenuItem>)}
        </MenuItems>
      </Menu>}
    </AppToolbar>

    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1">
          <GraphCanvas readOnly={readOnly} document={document} definitions={definitions} results={live?.results ?? results} runningNode={live?.node ?? null} runningFraction={live?.fraction ?? null} stale={stale} summaries={summaries} titles={titles}
            selection={selection} view={view} canApply={!!graph && !readOnly} applying={applying}
            onViewChange={setView} onSelectionChange={setSelection} onChange={change}
            onRequestPalette={requestPalette} onApply={(nodeId) => { void apply(nodeId); }} compact={compact} tool={tool} onToolEnd={() => setTool(null)} />
          {!readOnly && <LayoutToolbar tool={tool} autoLayout={!!document.autoLayout} canTidy={document.nodes.length + (document.annotations?.length ?? 0) > 1}
            tidyLabel={!tidiesPart ? "Tidy the graph" : selectedCount > 1 ? "Tidy the selection" : "Tidy the zone"} onTool={setTool} onTidy={tidyNow} onAutoLayout={setAutoLayout} />}
          {!readOnly && palette && <NodePalette definitions={between?.nodes ?? catalog.nodes} position={palette.screen} pending={palette.pending} between={between?.text}
            onPick={(definition) => addNode(definition, palette)} onClose={() => setPalette(null)} />}
        </div>
        {previewOpen && selectedNode && <div className="relative shrink-0 border-t border-white/10 bg-zinc-950" style={{ height: previewHeight }}>
          <div role="separator" aria-orientation="horizontal" aria-label="Resize the preview" onPointerDown={startResize}
            className="absolute -top-1.5 left-0 right-0 z-10 h-3 cursor-row-resize" />
          <PreviewPanel title={titles[selectedNode.id]} definition={selectedDefinition}
            result={results[selectedNode.id]} running={running} exporting={exporting} onExport={() => { void exportCsv(); }} onRun={runNow} />
        </div>}
      </div>
      {selectedNode && selectedDefinition && <div className="flex w-80 shrink-0 flex-col [&>:last-child]:min-h-0 [&>:last-child]:flex-1">
        {readOnly && <p className="border-b border-l border-white/10 bg-zinc-950 px-3 py-2 text-xs text-amber-200">Read only: these settings can be looked at, not changed.</p>}
        <Inspector key={selectedNode.id} graphId={graph ? graphId : undefined} node={selectedNode} definition={selectedDefinition} schemas={catalog.schemas} lookups={lookups}
          result={results[selectedNode.id]} canApply={!!graph && !readOnly} applying={applying === selectedNode.id}
          columnsFor={(pin) => upstreamColumns(document, selectedNode.id, pin, columnsByNode)}
          databaseFor={(pin) => {
            const edge = document.edges.find((item) => item.to === selectedNode.id && item.toPin === pin);
            const source = edge && document.nodes.find((item) => item.id === edge.from && item.kind === "source.database");
            const connectionId = typeof source?.config.connectionId === "string" ? source.config.connectionId : "";
            return connectionId ? { connectionId, database: typeof source?.config.database === "string" && source.config.database.trim() ? source.config.database.trim() : undefined } : undefined;
          }}
          onConfig={(key, value) => updateNode(selectedNode.id, (node) => {
            const config = { ...node.config };
            if (value === undefined) delete config[key]; else config[key] = value;
            // A column selection belongs to its table: picking another table starts again from every column.
            if (value !== node.config[key]) for (const field of selectedDefinition.fields) if (field.tableFrom === key || field.agentFrom === key) delete config[field.key];
            return { ...node, config };
          }, `${selectedNode.id}:${key}`)}
          onLabel={(label) => updateNode(selectedNode.id, (node) => {
            const { label: _previous, ...rest } = node;
            void _previous;
            return label.trim() ? { ...rest, label } : rest;
          }, `${selectedNode.id}:label`)}
          onDelete={readOnly ? undefined : removeSelection} onApply={() => { void apply(selectedNode.id); }} onFileAction={(body) => fileAction(selectedNode.id, body)} runVersion={runVersion}
          onTestAgent={async () => {
            const result = await testGraphAgent(document, selectedNode.id, graphId);
            runNow(); // The preview now shows this answer.
            return result;
          }}
          onClose={() => setSelection(emptySelection)} onRun={runNow} />
      </div>}
      {!readOnly && selectedAnnotation && <AnnotationPanel key={selectedAnnotation.id} item={selectedAnnotation}
        detected={selectedAnnotation.type === "zone" ? detectDirection(document, selectedAnnotation.id, boxesOf(document, definitions)) : null}
        onDirection={(direction) => setDirection(selectedAnnotation.id, direction)} onTidy={document.autoLayout ? undefined : tidyNow}
        onChange={(patch) => change(updateAnnotation(document, selectedAnnotation.id, patch), { coalesce: `${selectedAnnotation.id}:${Object.keys(patch)[0]}` })}
        onDuplicate={duplicateSelection} onDelete={removeSelection} onClose={() => setSelection(emptySelection)} />}
      {!readOnly && selectedCount > 1 && <SelectionPanel count={selectedCount} movable={selectedRoots(document, selection).length} autoLayout={!!document.autoLayout}
        colors={(document.annotations ?? []).filter((item) => selection.annotations.includes(item.id)).map((item) => item.color)}
        chips={<>
          {document.nodes.filter((node) => selection.nodes.includes(node.id)).map((node) => <span key={node.id} className="flex items-center gap-1 rounded border border-white/10 px-1.5 py-0.5">
            <NodeIcon kind={node.kind} className="h-3 w-3" />{titles[node.id]}</span>)}
          {(document.annotations ?? []).filter((item) => selection.annotations.includes(item.id)).map((item) => {
            const Icon = annotationIcons[item.type];
            return <span key={item.id} className="flex min-w-0 items-center gap-1 rounded border border-white/10 px-1.5 py-0.5">
              <Icon className="h-3 w-3 shrink-0" /><span className="max-w-40 truncate">{(item.type === "zone" ? item.title : item.text).trim() || annotationLabels[item.type]}</span></span>;
          })}
        </>}
        onArrange={arrangeSelection} onTidy={tidyNow} onGroup={groupSelection} onDuplicate={duplicateSelection} onDelete={removeSelection}
        onColor={(color) => change({ ...document, annotations: document.annotations?.map((item) => selection.annotations.includes(item.id) ? { ...item, color } : item) })} />}
    </div>

    {savingAs && <SaveAsDialog initialName={`${name.trim() || graph.name} copy`.slice(0, 120)} onClose={() => setSavingAs(false)}
      onSave={(copyName) => onSaveAs(copyName, graph.description, document)} />}
    <ConfirmDialog open={confirmReal} title="Run this graph for real?" confirmLabel="Run for real"
      description="The preview only shows what would happen. This run does it, in this order:"
      onCancel={() => setConfirmReal(false)} onConfirm={() => { void executeReal(); }}>
      <ScrollArea label="Actions" className="max-h-60 rounded-lg border border-white/10 bg-white/[0.03]" contentClassName="p-2" inertia={false}>
        <ul className="space-y-1">
          {[...actionNodes].sort((a, b) => a.x - b.x || a.y - b.y).map((node) => {
            const preview = results[node.id]?.output;
            const direct = (node.kind === "mail.reply" || node.kind === "mail.send") && node.config.delivery === "send";
            return <li key={node.id} className="flex items-start gap-2 rounded px-1.5 py-1 text-xs">
              <NodeIcon kind={node.kind} className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gray-400" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-gray-100">{titles[node.id]}</span>
                <span className={`block truncate text-[11px] ${direct || node.kind.endsWith(".delete") ? "text-amber-200" : "text-gray-500"}`}>{direct ? "Sends mail without review" : node.kind.endsWith(".delete") ? "Deletes" : summaries[node.id]}</span>
              </span>
              {preview && "rows" in preview && !document.nodes.some((item) => item.kind === "flow.foreach") && <span className="shrink-0 tabular-nums text-gray-500">{preview.total.toLocaleString()} row{preview.total === 1 ? "" : "s"}</span>}
            </li>;
          })}
        </ul>
      </ScrollArea>
      {document.nodes.some((node) => node.kind === "flow.foreach") && <p className="mt-2 text-[11px] text-gray-500">Loops take their next rows, up to "Rows per run". The run goes on if you leave this page.</p>}
    </ConfirmDialog>
    <ConfirmDialog open={deleting} tone="danger" title="Delete this graph?" confirmLabel="Delete graph"
      description={`Delete "${graph.name}"? Contacts, events and files it already synced stay where they are. If you published it, it leaves the templates too.`}
      onCancel={() => setDeleting(false)} onConfirm={() => {
        setDeleting(false);
        deleteGraph(graph.id).then(onDeleted).catch((error: Error) => toaster.error("Deletion failed", { description: error.message }));
      }} />
  </div>;
}

