import { type ChangeEvent, type DragEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { FaFileCsv } from "react-icons/fa";
import { HiOutlinePlus, HiOutlineXMark } from "react-icons/hi2";
import { TbApi } from "react-icons/tb";
import { IoIosGlobe } from "react-icons/io";
import { LuFolder, LuList, LuPlus, LuTable } from "react-icons/lu";
import SmoothScrollbar from "smooth-scrollbar";
import { deleteDbConnection, deleteFileSource, deleteLocalFolder, fetchConnections, fetchFileSources, fetchLocalFolders, testDbConnection, testFileSource, testLocalFolder, type ConnectionsResponse, type DatabaseConnection, type FileProtocol, type FileSource, type FileSourcesResponse, type LocalFolderSource } from "../../api/connections";
import { useEnvironments } from "../../core/environments/context";
import { useAccount } from "../../core/account/context";
import { useLocation, useNavigate } from "react-router-dom";
import { HiOutlineWrenchScrewdriver } from "react-icons/hi2";
import { deleteAgent, fetchAgents, isConfiguredAgent, testAgent, type CopilotAgent, type CopilotAgentEntry, type ProviderKind } from "../../api/copilot";
import { AI_PROVIDERS, AiAgentEditor, AiAgentsSection, AiProviderIcon } from "./AiAgents";
import { fetchInterfaceFiles, formatFileSize, largeFilesWarning, saveInterfaceFileToDisk, uploadTableFiles, type InterfaceFile } from "../../api/upload";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import AppToolbar from "../../ui/AppToolbar";
import SearchBar from "../../ui/SearchBar";
import IconButton from "../../ui/IconButton";
import ScrollArea from "../../ui/ScrollArea";
import Button from "../../ui/Button";
import EmptyState from "../../ui/EmptyState";
import ConfirmDialog from "../../ui/ConfirmDialog";
import ProgressBar from "../../ui/ProgressBar";
import AssetFolderField from "./AssetFolderField";
import ConnectionEditor from "./ConnectionEditor";
import ConnectionDetails from "./ConnectionDetails";
import DatabaseConnectionEditor from "./DatabaseConnectionEditor";
import ShopifyStoreEditor from "./ShopifyStoreEditor";
import PrestashopStoreEditor from "./PrestashopStoreEditor";
import MailAccountEditor from "./MailAccountEditor";
import { deleteMailAccount, fetchMailAccounts, testMailAccount, type MailAccount } from "../../api/mail";
import { deletePrestashopStore, fetchPrestashopStores, testPrestashopStore, type PrestashopStore } from "../../api/prestashop";
import { authorizeShopifyStore, deleteShopifyStore, fetchShopifyStores, testShopifyStore, type ShopifyStore } from "../../api/shopify";
import LocalFolderEditor from "./LocalFolderEditor";
import FileSourceEditor from "./FileSourceEditor";
import ApiSourceEditor from "./ApiSourceEditor";
import { deleteApiSource, fetchApiSources, testApiSource, type ApiSource } from "../../api/apis";
import ConnectionsGrid from "./ConnectionsGrid";
import ProviderIcon from "./ProviderIcon";
import { ContextMenuArea, ContextMenuButton, type ContextMenuItems } from "../../ui/ContextMenu";
import { useToaster } from "../../ui/toaster-context";
import { categoryAnchor, groupConnections, isFileProtocol, newConnection, operationalDatabaseEngine, providers, type Activity, type Connection as DemoConnection, type ProviderId, type SourceCategory } from "./model";

// ── Data source catalogue ──────────────────────────────────────────────────────
interface DataSource {
  id: string;
  icon: ReactNode;
  title: string;
  description: string;
  showBrowse?: boolean;
  providerId?: ProviderId;
  /** An AI agent provider for the Copilot. */
  aiProvider?: ProviderKind;
  /** Shown in the catalog, planned for a later iteration. */
  comingSoon?: boolean;
}

interface DataSourceGroup {
  name: SourceCategory;
  description: string;
  sources: DataSource[];
}

const dataSourceGroups: DataSourceGroup[] = [
  {
    name: "Files & Storage",
    description: "Import data from files and cloud storage services for analysis and processing",
    sources: [
      {
        id: "table-file",
        icon: <LuTable className="text-2xl" />,
        title: "Table File",
        description: "Import data from CSV, Excel, and other tabular file formats",
        showBrowse: true,
      },
      {
        id: "local-folder",
        icon: <LuFolder className="text-2xl text-yellow-300" />,
        title: "Local folder",
        description: "A folder of this server, read by Graph: images, documents, exports…",
      },
      ...providers.filter((provider) => provider.category === "Files & Storage").map((provider) => ({
        id: provider.id, providerId: provider.id, icon: <ProviderIcon id={provider.id} small />,
        title: provider.name, description: provider.description,
      })),
    ],
  },
  ...(["Productivity", "Commerce", "Infrastructure"] as const).map((category): DataSourceGroup => ({
    name: category,
    description: category === "Productivity" ? "Connect calendars, mail and team communication" : category === "Commerce" ? "Connect products, inventory and orders" : "Connect repositories, object storage and platform events",
    sources: providers.filter((provider) => provider.category === category).map((provider) => ({
      id: provider.id, providerId: provider.id, icon: <ProviderIcon id={provider.id} small />,
      title: provider.name, description: provider.description,
    })),
  })),
  {
    name: "AI Agents",
    description: "Connect AI models to chat with them in the Copilot (dock button or Ctrl+.)",
    sources: [
      ...AI_PROVIDERS.map((provider): DataSource => ({
        id: `ai-${provider.id}`, aiProvider: provider.id, icon: <AiProviderIcon provider={provider.id} small />,
        title: provider.title, description: provider.description,
      })),
      { id: "ai-mcp", comingSoon: true, icon: <HiOutlineWrenchScrewdriver className="text-2xl" />, title: "Tools & MCP servers",
        description: "Let agents act on ServerHub (files, databases, calendar) through tools. Planned for a next iteration." },
    ],
  },
  {
    name: "Databases",
    description: "Connect to relational databases and data warehouses to access structured data",
    sources: providers.filter((provider) => provider.database).map((provider) => ({
      id: provider.id, providerId: provider.id, icon: <ProviderIcon id={provider.id} small />,
      title: provider.name, description: provider.description,
    })),
  },
  {
    name: "Web Services",
    description: "Connect to external web services and APIs to fetch data in real-time",
    sources: [
      {
        id: "rest-api",
        icon: <TbApi className="text-2xl" />,
        title: "REST API",
        description: "Any JSON API, with its key and rate limit: aircraft, weather, your own services… used by Graph.",
      },
      {
        id: "web-scraper",
        icon: <IoIosGlobe className="text-2xl" />,
        title: "Web Scraper",
        description: "Extract data from web pages and websites (social media, news sites, etc.)",
        showBrowse: true,
      },
    ],
  },
];

// ── DataSourceCard ─────────────────────────────────────────────────────────────
interface DataSourceCardProps {
  source: DataSource;
  onCreate: (source: DataSource) => void;
  onBrowse: () => void;
  canManage: boolean;
}

const DataSourceCard = ({ source, onCreate, onBrowse, canManage }: DataSourceCardProps) => {
  const operational = !!operationalDatabaseEngine(source.id) || source.id === "local-folder" || isFileProtocol(source.id) || source.id === "shopify" || source.id === "prestashop" || source.id === "mail" || source.id === "rest-api" || !!source.aiProvider;
  const available = !source.comingSoon && (!!source.providerId || !!source.aiProvider || source.id === "table-file" || source.id === "local-folder" || source.id === "rest-api");
  const disabled = !available || (operational && !canManage);
  const reason = !available ? "Not available yet" : operational && !canManage ? "Your group cannot change the sources" : undefined;
  const createLabel = source.comingSoon ? "Coming soon" : source.aiProvider ? "Add agent" : operationalDatabaseEngine(source.id) || isFileProtocol(source.id) ? "Create connection" : source.id === "shopify" || source.id === "prestashop" ? "Connect store" : source.id === "mail" ? "Connect account" : source.id === "local-folder" ? "Add folder" : source.id === "rest-api" ? "Add API"
    : source.providerId ? "Create demo connection" : source.id === "table-file" ? "New Table File" : "Create";
  const items: ContextMenuItems = [
    { label: createLabel, icon: <LuPlus />, disabled, title: reason, onSelect: () => onCreate(source) },
    source.showBrowse && { label: "Browse", icon: <LuList />, disabled: source.id !== "table-file", title: source.id !== "table-file" ? "Not available yet" : undefined, onSelect: onBrowse },
  ];
  return (
    <ContextMenuArea items={items} label={`${source.title} actions`}
      className="flex min-w-0 items-center gap-3 rounded-xl border bg-gradient-to-b from-white/[0.05] to-black/40 p-4 shadow-[0_12px_30px_rgba(0,0,0,0.35)] transition hover:-translate-y-0.5 hover:border-white/25 border-white/10">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl has-[>svg]:border has-[>svg]:border-white/10 has-[>svg]:bg-white/5 text-lg text-gray-200">{source.icon}</div>
      <div className="min-w-0 flex-1">
        <h3 className={`truncate text-sm font-semibold ${disabled ? "text-gray-400" : "text-gray-100"}`}>{source.title}</h3>
        <p className="line-clamp-2 text-xs text-gray-400">{source.description}</p>
      </div>
      <Button size="sm" className="shrink-0 whitespace-nowrap" disabled={disabled} title={reason} onClick={() => onCreate(source)}>{createLabel}</Button>
      <ContextMenuButton items={items} label={`${source.title} actions`} />
    </ContextMenuArea>
  );
};

// ── Main page ──────────────────────────────────────────────────────────────────
export default function SourcesPage() {
  useDocumentTitle("SOURCES - SERVERHUB");
  const { canSet, active } = useEnvironments();
  const { account } = useAccount();
  const canManage = canSet("sources");
  /** Folders of the server itself are registered by its administrators only. */
  const canUseServer = !!account?.isAdmin && !!active?.serverAccess;

  const [existingQuery, setExistingQuery] = useState("");
  // Opens on the environment's sources when it has any, on the catalog otherwise; a tab picked by the user wins.
  const [tab, setTabState] = useState<"catalog" | "connections">("catalog");
  const tabChosen = useRef(false);
  const setTab = (next: "catalog" | "connections") => { tabChosen.current = true; setTabState(next); };
  const [initialLoaded, setInitialLoaded] = useState(false);
  // Connections of the providers without a backend yet: only those added during the visit (no sample data).
  const [demoConnections, setDemoConnections] = useState<DemoConnection[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [editing, setEditing] = useState<DemoConnection | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<DemoConnection | null>(null);
  const toaster = useToaster();
  const selected = demoConnections.find((connection) => connection.id === selectedId);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [uploadDestination, setUploadDestination] = useState("/");
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragActive, setIsDragActive] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isConfirmingUpload, setIsConfirmingUpload] = useState(false);
  const [sentBytes, setSentBytes] = useState(0);
  const uploadRef = useRef<AbortController | null>(null);
  const [uploadError, setUploadError] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [connections, setConnections] = useState<ConnectionsResponse>({ db: [], ssh: [] });
  const [isLoadingConnections, setIsLoadingConnections] = useState(false);
  const [connectionsError, setConnectionsError] = useState("");
  const [files, setFiles] = useState<InterfaceFile[]>([]);
  const [filesError, setFilesError] = useState("");
  const [dbEditing, setDbEditing] = useState<{ engine: DatabaseConnection["engine"]; initial?: DatabaseConnection } | null>(null);
  const [dbRemoving, setDbRemoving] = useState<DatabaseConnection | null>(null);
  const [unreadableRemoving, setUnreadableRemoving] = useState<string | null>(null);
  const [dbPendingId, setDbPendingId] = useState<string | null>(null);
  const [folders, setFolders] = useState<LocalFolderSource[]>([]);
  const [shopifyStores, setShopifyStores] = useState<ShopifyStore[]>([]);
  const [shopifyEditing, setShopifyEditing] = useState<{ initial?: ShopifyStore; approve?: boolean } | null>(null);
  const [shopifyRemoving, setShopifyRemoving] = useState<ShopifyStore | null>(null);
  const [apis, setApis] = useState<ApiSource[]>([]);
  const [apiEditing, setApiEditing] = useState<{ initial?: ApiSource } | null>(null);
  const [apiRemoving, setApiRemoving] = useState<ApiSource | null>(null);
  const [prestashopStores, setPrestashopStores] = useState<PrestashopStore[]>([]);
  const [prestashopEditing, setPrestashopEditing] = useState<{ initial?: PrestashopStore } | null>(null);
  const [prestashopRemoving, setPrestashopRemoving] = useState<PrestashopStore | null>(null);
  const [mailAccounts, setMailAccounts] = useState<MailAccount[]>([]);
  const [mailEditing, setMailEditing] = useState<{ initial?: MailAccount } | null>(null);
  const [mailRemoving, setMailRemoving] = useState<MailAccount | null>(null);
  const [folderEditing, setFolderEditing] = useState<{ initial?: LocalFolderSource } | null>(null);
  const [fileSources, setFileSources] = useState<FileSourcesResponse>({ sources: [], unreadable: [] });
  const [fileSourceEditing, setFileSourceEditing] = useState<{ protocol: FileProtocol; initial?: FileSource } | null>(null);
  const [fileSourceRemoving, setFileSourceRemoving] = useState<{ id: string; name: string } | null>(null);
  const [folderRemoving, setFolderRemoving] = useState<LocalFolderSource | null>(null);
  const [agents, setAgents] = useState<CopilotAgentEntry[]>([]);
  const [agentEditing, setAgentEditing] = useState<{ provider: ProviderKind; initial?: CopilotAgent } | null>(null);
  const [agentRemoving, setAgentRemoving] = useState<CopilotAgent | null>(null);
  const location = useLocation();
  const navigate = useNavigate();

  const loadFiles = async () => {
    try {
      setFiles(await fetchInterfaceFiles());
      setFilesError("");
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : "Unable to load CSV files.");
    }
  };

  const loadConnections = async () => {
    setIsLoadingConnections(true);
    setConnectionsError("");
    try {
      const [data, localFolders, aiAgents, stores, prestashop, mail, restApis, remoteFiles] = await Promise.all([fetchConnections(), fetchLocalFolders().catch(() => []), fetchAgents().catch(() => []),
        fetchShopifyStores().then((result) => result.stores).catch(() => []), fetchPrestashopStores().then((result) => result.stores).catch(() => []),
        fetchMailAccounts().then((result) => result.accounts).catch(() => []), fetchApiSources().then((result) => result.apis).catch(() => []),
        // The people who manage sources see them here; the others find them in Files.
        canManage ? fetchFileSources().catch(() => ({ sources: [], unreadable: [] })) : { sources: [], unreadable: [] }]);
      setConnections(data);
      setMailAccounts(mail);
      setApis(restApis);
      setShopifyStores(stores);
      setPrestashopStores(prestashop);
      setFolders(localFolders);
      setFileSources(remoteFiles);
      setAgents(aiAgents);
    } catch (error) {
      setConnectionsError(error instanceof Error ? error.message : "Unable to load connections.");
    } finally {
      setIsLoadingConnections(false);
    }
  };

  useEffect(() => {
    void Promise.all([loadConnections(), loadFiles()]).finally(() => setInitialLoaded(true));
  }, []);
  useEffect(() => {
    if (initialLoaded && !tabChosen.current && connections.db.length + folders.length + files.length + agents.length + shopifyStores.length + prestashopStores.length + mailAccounts.length + apis.length + fileSources.sources.length + fileSources.unreadable.length > 0) setTabState("connections");
  }, [initialLoaded]); // eslint-disable-line react-hooks/exhaustive-deps

  // Shopify sends the browser back here after the merchant approves (or declines) the app.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const outcome = params.get("shopify");
    if (!outcome) return;
    // Back in the "Connect with Shopify" popup: tell the window that opened it, then close.
    if (params.get("popup") === "1" && window.opener && window.opener !== window) {
      try {
        (window.opener as Window).postMessage({ type: "serverhub:shopify", ok: outcome === "connected", message: params.get("message") ?? "" }, window.location.origin);
        window.close();
        return;
      } catch { /* the opener is gone: show the outcome here */ }
    }
    if (outcome === "connected") toaster.success("Shopify store connected", { description: params.get("message") ?? undefined });
    else toaster.error("Shopify connection failed", { description: params.get("message") ?? undefined });
    setTab("connections");
    void fetchShopifyStores().then((result) => setShopifyStores(result.stores)).catch(() => undefined);
    navigate({ search: "" }, { replace: true });
  }, [location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  const checkFileSource = async (source: FileSource) => {
    setDbPendingId(source.id);
    try {
      const result = await testFileSource(source.id);
      toaster.success(`${source.name} reachable`, { description: `${result.folder} · ${result.entries} item${result.entries === 1 ? "" : "s"} · ${result.durationMs} ms` });
    } catch (error) {
      toaster.error(`${source.name} unreachable`, { description: error instanceof Error ? error.message : undefined });
    } finally {
      await fetchFileSources().then(setFileSources).catch(() => undefined);
      setDbPendingId(null);
    }
  };
  const removeFileSource = async () => {
    if (!fileSourceRemoving) return;
    const { id } = fileSourceRemoving;
    setDbPendingId(id);
    try {
      await deleteFileSource(id);
      setFileSources((previous) => ({ sources: previous.sources.filter((item) => item.id !== id), unreadable: previous.unreadable.filter((item) => item.id !== id) }));
      toaster.success("Source removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setFileSourceRemoving(null); }
  };
  const checkShopify = async (store: ShopifyStore) => {
    setDbPendingId(store.id);
    try {
      const result = await testShopifyStore(store.id);
      toaster.success(`${result.shop.name} reachable`, { description: `${result.shop.currency} · ${result.shop.scopes.join(", ") || "no scope listed"} · ${result.durationMs} ms` });
    } catch (error) {
      toaster.error(`${store.name} unreachable`, { description: error instanceof Error ? error.message : undefined });
    } finally {
      await fetchShopifyStores().then((result) => setShopifyStores(result.stores)).catch(() => undefined);
      setDbPendingId(null);
    }
  };
  const authorizeShopify = async (store: ShopifyStore) => {
    setDbPendingId(store.id);
    try {
      // Not approved yet, or the app is not installed: the steps to approve it on Shopify (or a store without its domain).
      if (await authorizeShopifyStore(store.id) === "waiting") { setShopifyEditing({ initial: store }); setDbPendingId(null); }
    } catch (error) {
      toaster.error("Could not start the Shopify authorization", { description: error instanceof Error ? error.message : undefined });
      setDbPendingId(null);
    }
  };
  const checkPrestashop = async (store: PrestashopStore) => {
    setDbPendingId(store.id);
    try {
      const result = await testPrestashopStore(store.id);
      toaster.success(`${result.shop.name || store.name} reachable`, { description: `PrestaShop ${result.shop.version} · ${result.shop.currency}${result.shop.orders !== null ? ` · ${result.shop.orders.toLocaleString()} orders` : ""} · ${result.durationMs} ms` });
    } catch (error) {
      toaster.error(`${store.name} unreachable`, { description: error instanceof Error ? error.message : undefined });
    } finally {
      await fetchPrestashopStores().then((result) => setPrestashopStores(result.stores)).catch(() => undefined);
      setDbPendingId(null);
    }
  };
  const checkApi = async (api: ApiSource) => {
    setDbPendingId(api.id);
    try {
      const result = await testApiSource(api.id);
      toaster.success(`${api.name} reachable`, { description: `HTTP ${result.status} · ${result.format === "json" ? "JSON" : "not JSON"} · ${result.durationMs} ms` });
    } catch (error) {
      toaster.error(`${api.name} unreachable`, { description: error instanceof Error ? error.message : undefined });
    } finally {
      await fetchApiSources().then((result) => setApis(result.apis)).catch(() => undefined);
      setDbPendingId(null);
    }
  };
  const removeApi = async () => {
    if (!apiRemoving) return;
    setDbPendingId(apiRemoving.id);
    try {
      await deleteApiSource(apiRemoving.id);
      setApis((previous) => previous.filter((item) => item.id !== apiRemoving.id));
      toaster.success("API removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setApiRemoving(null); }
  };
  const removePrestashop = async () => {
    if (!prestashopRemoving) return;
    setDbPendingId(prestashopRemoving.id);
    try {
      await deletePrestashopStore(prestashopRemoving.id);
      setPrestashopStores((previous) => previous.filter((item) => item.id !== prestashopRemoving.id));
      toaster.success("PrestaShop store removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setPrestashopRemoving(null); }
  };
  const checkMail = async (account: MailAccount) => {
    setDbPendingId(account.id);
    try {
      const result = await testMailAccount(account.id);
      toaster.success(`${account.name} reachable`, { description: `IMAP and SMTP logins accepted · ${result.folders.length} folders · ${result.durationMs} ms` });
    } catch (error) {
      toaster.error(`${account.name} unreachable`, { description: error instanceof Error ? error.message : undefined });
    } finally {
      await fetchMailAccounts().then((result) => setMailAccounts(result.accounts)).catch(() => undefined);
      setDbPendingId(null);
    }
  };
  const removeMail = async () => {
    if (!mailRemoving) return;
    setDbPendingId(mailRemoving.id);
    try {
      await deleteMailAccount(mailRemoving.id);
      setMailAccounts((previous) => previous.filter((item) => item.id !== mailRemoving.id));
      toaster.success("Mail account removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setMailRemoving(null); }
  };
  const removeShopify = async () => {
    if (!shopifyRemoving) return;
    setDbPendingId(shopifyRemoving.id);
    try {
      await deleteShopifyStore(shopifyRemoving.id);
      setShopifyStores((previous) => previous.filter((item) => item.id !== shopifyRemoving.id));
      toaster.success("Shopify store removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setShopifyRemoving(null); }
  };

  // The Copilot links here (?add=ai) to add a first agent, Orders (?add=shopify) to connect a store, Files (?add=sftp) to connect a server.
  useEffect(() => {
    const add = new URLSearchParams(location.search).get("add");
    if (add !== "ai" && add !== "shopify" && add !== "prestashop" && add !== "mail" && add !== "api" && !isFileProtocol(add)) return;
    if (canManage && isFileProtocol(add)) setFileSourceEditing({ protocol: add });
    if (canManage && add === "api") setApiEditing({});
    if (canManage && add === "mail") setMailEditing({});
    if (canManage && add === "ai") setAgentEditing({ provider: "anthropic" });
    if (canManage && add === "shopify") setShopifyEditing({});
    if (canManage && add === "prestashop") setPrestashopEditing({});
    navigate({ search: "" }, { replace: true });
  }, [location.search, canManage, navigate]);

  const checkAgent = async (agent: CopilotAgent) => {
    setDbPendingId(agent.id);
    try {
      const result = await testAgent(agent.id);
      toaster.success(`${agent.name} reachable`, { description: `${result.models.length} models · ${result.durationMs} ms` });
    } catch (error) {
      toaster.error(`${agent.name} unreachable`, { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); }
  };
  const removeAgent = async () => {
    if (!agentRemoving) return;
    setDbPendingId(agentRemoving.id);
    try {
      await deleteAgent(agentRemoving.id);
      setAgents((previous) => previous.filter((item) => item.id !== agentRemoving.id));
      toaster.success("Agent removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setAgentRemoving(null); }
  };

  const isTableFile = (file: File) => {
    return /\.(csv|tsv|xlsx)$/i.test(file.name);
  };

  const handleFileSelected = (files: File[] | null) => {
    setUploadError("");
    if (!files || !files.length) { setSelectedFiles([]); return; }
    if (files.length > 5) {
      setSelectedFiles([]);
      setUploadError("Choose at most 5 files at a time.");
      return;
    }
    const invalid = files.find((f) => !isTableFile(f));
    if (invalid) { setSelectedFiles([]); setUploadError("Only CSV, TSV and Excel (.xlsx) files are supported."); return; }
    setSelectedFiles(files);
  };

  const openUploadModal = () => {
    setUploadDestination("/");
    setSelectedFiles([]);
    setUploadError("");
    setIsUploadModalOpen(true);
  };

  const closeUploadModal = () => {
    if (isUploading) return;
    setIsUploadModalOpen(false);
    setIsDragActive(false);
  };

  const handleCreateSource = (source: DataSource) => {
    const engine = operationalDatabaseEngine(source.id);
    if (source.comingSoon) return;
    if (source.aiProvider) { if (canManage) setAgentEditing({ provider: source.aiProvider }); return; }
    if (source.id === "table-file") openUploadModal();
    else if (source.id === "local-folder") { if (canUseServer) setFolderEditing({}); }
    else if (isFileProtocol(source.id)) { if (canManage) setFileSourceEditing({ protocol: source.id }); }
    else if (source.id === "shopify") { if (canManage) setShopifyEditing({}); }
    else if (source.id === "prestashop") { if (canManage) setPrestashopEditing({}); }
    else if (source.id === "rest-api") { if (canManage) setApiEditing({}); }
    else if (source.id === "mail") { if (canManage) setMailEditing({}); }
    else if (engine) { if (canManage) setDbEditing({ engine }); }
    else if (source.providerId) setEditing(newConnection(source.providerId));
  };
  const checkDatabase = async (connection: DatabaseConnection) => {
    if (!connection.db_id) return;
    setDbPendingId(connection.db_id);
    try {
      const result = await testDbConnection(connection.db_id);
      toaster.success(`${connection.name} reachable`, { description: `${result.durationMs} ms` });
    } catch (error) {
      toaster.error(`${connection.name} unreachable`, { description: error instanceof Error ? error.message : undefined });
    } finally {
      await loadConnectionsAfterAction();
      setDbPendingId(null);
    }
  };
  const checkFolder = async (folder: LocalFolderSource) => {
    setDbPendingId(folder.id);
    try {
      const result = await testLocalFolder(folder.id);
      toaster.success(`${folder.name} reachable`, { description: `${result.entries} entries` });
    } catch (error) {
      toaster.error(`${folder.name} unavailable`, { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); }
  };
  const removeFolder = async () => {
    if (!folderRemoving) return;
    setDbPendingId(folderRemoving.id);
    try {
      await deleteLocalFolder(folderRemoving.id);
      setFolders((previous) => previous.filter((item) => item.id !== folderRemoving.id));
      toaster.success("Folder removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setFolderRemoving(null); }
  };
  const loadConnectionsAfterAction = async () => {
    try { setConnections(await fetchConnections()); }
    catch (error) { setConnectionsError(error instanceof Error ? error.message : "Unable to reload connections."); }
  };
  const removeDatabase = async () => {
    if (!dbRemoving?.db_id) return;
    setDbPendingId(dbRemoving.db_id); setConnectionsError("");
    try {
      await deleteDbConnection(dbRemoving.db_id);
      setConnections((previous) => ({ ...previous, db: previous.db.filter((item) => item.db_id !== dbRemoving.db_id) }));
      toaster.success("Connection removed"); setDbRemoving(null);
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
      setDbRemoving(null);
    } finally { setDbPendingId(null); }
  };

  const removeUnreadable = async () => {
    if (!unreadableRemoving) return;
    const dbId = unreadableRemoving;
    setDbPendingId(dbId);
    try {
      await deleteDbConnection(dbId);
      setConnections((previous) => ({ ...previous, unreadable: previous.unreadable?.filter((item) => item.db_id !== dbId) }));
      toaster.success("Connection removed");
    } catch (error) {
      toaster.error("Removal failed", { description: error instanceof Error ? error.message : undefined });
    } finally { setDbPendingId(null); setUnreadableRemoving(null); }
  };

  const addActivity = (connection: DemoConnection, message: string, tone: Activity["tone"] = "neutral") => {
    setActivity((previous) => [{ id: crypto.randomUUID(), connectionId: connection.id, name: connection.name, message, tone, time: new Date().toISOString() }, ...previous]);
  };
  const saveDemo = (draft: DemoConnection) => {
    const saved = { ...draft, id: draft.id || crypto.randomUUID() };
    setDemoConnections((previous) => draft.id ? previous.map((item) => item.id === saved.id ? saved : item) : [saved, ...previous]);
    addActivity(saved, draft.id ? "Demo configuration updated" : "Demo connection created");
    setEditing(null); setSelectedId(saved.id); setTab("connections"); setExistingQuery("");
    toaster.success(draft.id ? "Demo updated" : "Demo created");
  };
  const updateDemo = (patch: Partial<DemoConnection>, message: string, tone: Activity["tone"] = "neutral") => {
    if (!selected) return;
    const updated = { ...selected, ...patch };
    setDemoConnections((previous) => previous.map((item) => item.id === updated.id ? updated : item));
    addActivity(updated, message, tone);
    toaster.show({ title: message, status: tone === "warning" ? "warning" : tone === "success" ? "success" : "info" });
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragActive(false);
    handleFileSelected(Array.from(event.dataTransfer.files ?? []));
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    handleFileSelected(Array.from(event.target.files ?? []));
  };

  const submitUpload = () => {
    setUploadError("");
    if (!selectedFiles.length) { setUploadError("Please choose one or more CSV files."); return; }
    if (largeFilesWarning(selectedFiles)) setIsConfirmingUpload(true);
    else void sendFiles();
  };

  const sendFiles = async () => {
    setIsConfirmingUpload(false);
    setIsUploading(true);
    setSentBytes(0);
    const controller = new AbortController();
    uploadRef.current = controller;
    try {
      const uploaded = await uploadTableFiles({
        files: selectedFiles, destination: uploadDestination, signal: controller.signal, onProgress: setSentBytes,
      });
      toaster.success(`${uploaded.length} file${uploaded.length > 1 ? "s" : ""} uploaded`, { description: `Assets${uploaded[0].destination === "/" ? "" : uploaded[0].destination}` });
      setSelectedFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      setUploadError(controller.signal.aborted ? "Upload cancelled." : err instanceof Error ? err.message : "Upload failed.");
    } finally {
      uploadRef.current = null;
      setIsUploading(false);
      // Even after a failure: the files sent before it are there.
      await loadFiles();
    }
  };

  const handleDownload = async (file: InterfaceFile) => {
    try {
      await saveInterfaceFileToDisk(file);
      setFilesError("");
    } catch (err) {
      setFilesError(err instanceof Error ? err.message : "Unable to download the file.");
    }
  };

  const uploadWarning = largeFilesWarning(selectedFiles);
  const uploadBytes = selectedFiles.reduce((total, file) => total + file.size, 0);
  const search = existingQuery.trim().toLowerCase();
  const filteredGroups = dataSourceGroups.map((group) => ({
    ...group, sources: group.sources.filter((source) => (source.id !== "local-folder" || canUseServer) && `${group.name} ${source.title} ${source.description}`.toLowerCase().includes(search)),
  })).filter((group) => group.sources.length > 0);
  const categoryDescriptions = Object.fromEntries(dataSourceGroups.map((group) => [group.name, group.description]));
  const connectionGroups = groupConnections(dataSourceGroups.map((group) => group.name), {
    demos: demoConnections, databases: connections.db, files, folders, fileSources: fileSources.sources, shopify: shopifyStores, prestashop: prestashopStores, mail: mailAccounts, apis,
  }, existingQuery);
  const filteredAgents = agents.filter((agent) => `AI Agents ${agent.name} ${isConfiguredAgent(agent) ? `${agent.provider} ${agent.defaultModel}` : ""}`.toLowerCase().includes(search));
  const navigationGroups = !initialLoaded ? [] : tab === "catalog" ? filteredGroups
    : [...(filteredAgents.length ? [{ name: "AI Agents" as SourceCategory }] : []), ...connectionGroups];

  return (
    <div className="relative h-full w-full overflow-hidden text-white">
      {/* background */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -left-28 -top-36 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />
        <div className="absolute right-0 top-16 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl" />
        <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-amber-500/10 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.06),_transparent_45%)]" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/15 to-black/60" />
      </div>

      <div className="relative z-10 flex h-full flex-col">
        <AppToolbar title="Sources" className="pt-1.5">
          <SearchBar label="Search sources" placeholder={tab === "catalog" ? "Search services, databases, files..." : "Search connections and files..."}
            className="min-w-[200px] flex-1" value={existingQuery} onChange={(event) => setExistingQuery(event.target.value)} />
          {tab === "connections" && <Button onClick={() => { setTab("catalog"); setExistingQuery(""); }}>
            <HiOutlinePlus className="h-4 w-4" />Add source
          </Button>}
        </AppToolbar>

        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          {navigationGroups.length > 0 && <nav aria-label="Source categories" className="flex shrink-0 flex-col lg:w-48 lg:border-r lg:border-white/10">
            <ScrollArea label="Source categories" className="min-h-0 flex-1" contentClassName="flex flex-wrap gap-2 p-4 lg:flex-col">
            {navigationGroups.map((group, index) => <a key={group.name} href={`#${categoryAnchor(group.name)}`}
              className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-gray-300 transition hover:border-orange-300/30 hover:bg-orange-500/10 hover:text-white focus-visible:outline focus-visible:outline-orange-300"
              onClick={(event) => {
                event.preventDefault();
                const target = document.getElementById(categoryAnchor(group.name));
                if (!target) throw new Error(`Missing source category: ${group.name}`);
                const container = target.closest<HTMLElement>(".ui-scroll-area");
                const scrollbar = container ? SmoothScrollbar.get(container) : undefined;
                if (scrollbar) scrollbar.scrollIntoView(target, { alignToTop: true, offsetTop: 16 });
                else target.scrollIntoView({ block: "start" });
              }}>
              <span className="mr-2 font-mono text-gray-500">{String(index + 1).padStart(2, "0")}</span>{group.name}
            </a>)}
            </ScrollArea>
          </nav>}
          <ScrollArea
            label={tab === "catalog" ? "Source catalog" : "Source connections"}
            className="min-h-0 min-w-0 flex-1"
            contentClassName="px-4 py-4 sm:px-6 sm:py-6"
          >
            <div className="mx-auto flex flex-col gap-4">
              {!initialLoaded && <p className="text-xs text-gray-400">Loading sources…</p>}
              {initialLoaded && tab === "catalog" && <div className="flex items-center justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-semibold">Catalog</h1>
                  <p className="text-sm text-gray-400">Pick a service, database or file to add as a source.</p>
                </div>
                <IconButton icon={<HiOutlineXMark />} aria-label="Close the catalog" title="Close the catalog"
                  className="border-white/15 bg-white/5 text-gray-200 hover:bg-white/10"
                  onClick={() => { setTab("connections"); setExistingQuery(""); }} />
              </div>}
              {initialLoaded && tab === "catalog" && filteredGroups.length === 0 && <EmptyState title="No matching services" description="Try another search." action={<Button variant="secondary" onClick={() => setExistingQuery("")}>Clear search</Button>} />}
              {initialLoaded && tab === "catalog" && filteredGroups.map((group) => (
                <section
                  key={group.name}
                  id={categoryAnchor(group.name)}
                  className="pt-2"
                >
                  <div>
                    <h2 className="text-lg font-semibold">{group.name}</h2>
                    <p className="text-sm text-gray-400">{group.description}</p>
                  </div>
                  <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                    {group.sources.map((source) => (
                      <DataSourceCard key={source.id} source={source} canManage={canManage} onCreate={handleCreateSource} onBrowse={() => { setTab("connections"); setExistingQuery(""); }} />
                    ))}
                  </div>
                </section>
              ))}
              {initialLoaded && tab === "connections" && <div className={`grid items-start gap-5 ${selected ? "lg:grid-cols-[minmax(0,1fr)_360px]" : ""}`}>
              <div className="min-w-0 space-y-6">
              {connectionsError ? (
                <div className="mb-3 flex items-center justify-between rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-2 text-xs text-rose-200">
                  <span>{connectionsError}</span>
                  <button
                    className="ml-2 whitespace-nowrap rounded px-2 py-1 bg-rose-400/20 hover:bg-rose-400/30 transition"
                    onClick={() => { void loadConnections(); }}
                  >
                    Retry
                  </button>
                </div>
              ) : null}
              {connections.unreadable?.length ? (
                <div role="alert" className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
                  <p className="font-medium">
                    {connections.unreadable.length === 1 ? "A saved database connection can no longer be read." : `${connections.unreadable.length} saved database connections can no longer be read.`}
                  </p>
                  <p className="mt-1 text-amber-100/80">
                    Their credentials were encrypted with another server credential key. {canManage ? "Remove them and create them again." : "Ask an environment administrator to remove them."}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {connections.unreadable.map((item) => (
                      <li key={item.db_id} className="flex items-center justify-between gap-2">
                        <span className="font-mono text-amber-100/70">{item.db_id} · saved {new Date(item.updated_at).toLocaleString()}</span>
                        {canManage && <Button size="sm" variant="secondary" loading={dbPendingId === item.db_id} onClick={() => setUnreadableRemoving(item.db_id)}>Remove</Button>}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {fileSources.unreadable.length > 0 && (
                <div role="alert" className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
                  <p className="font-medium">The saved credentials of {fileSources.unreadable.length === 1 ? "a file server" : `${fileSources.unreadable.length} file servers`} can no longer be read: remove and create again.</p>
                  <ul className="mt-2 space-y-1">
                    {fileSources.unreadable.map((item) => <li key={item.id} className="flex items-center justify-between gap-2">
                      <span className="font-mono text-amber-100/70">{item.id} · saved {new Date(item.updatedAt).toLocaleString()}</span>
                      {canManage && <Button size="sm" variant="secondary" loading={dbPendingId === item.id} onClick={() => setFileSourceRemoving({ id: item.id, name: item.id })}>Remove</Button>}
                    </li>)}
                  </ul>
                </div>
              )}
              {isLoadingConnections ? (
                <div className="mb-3 text-xs text-gray-400">Loading connections…</div>
              ) : null}

              {filesError ? <p className="mb-2 text-xs text-rose-300">{filesError} <button onClick={() => { void loadFiles(); }} className="underline">Retry</button></p> : null}
              <AiAgentsSection agents={filteredAgents} canManage={canManage} pendingId={dbPendingId}
                onEdit={(agent) => setAgentEditing({ provider: agent.provider, initial: agent })}
                onTest={(agent) => { void checkAgent(agent); }} onDelete={setAgentRemoving} />
              <ConnectionsGrid groups={connectionGroups} descriptions={categoryDescriptions} selectedId={selectedId} canManage={canManage} pendingId={dbPendingId}
                onSelectDemo={(connection) => setSelectedId(connection.id)} onEditDemo={setEditing}
                onEditDatabase={(connection) => setDbEditing({ engine: connection.engine, initial: connection })}
                onTestDatabase={(connection) => { void checkDatabase(connection); }} onDeleteDatabase={setDbRemoving}
                onDownloadFile={(file) => { void handleDownload(file); }}
                onEditFolder={(folder) => setFolderEditing({ initial: folder })} onTestFolder={(folder) => { void checkFolder(folder); }}
                onDeleteFolder={setFolderRemoving}
                onEditFileSource={(source) => setFileSourceEditing({ protocol: source.protocol, initial: source })}
                onTestFileSource={(source) => { void checkFileSource(source); }} onDeleteFileSource={setFileSourceRemoving}
                onEditShopify={(store) => setShopifyEditing({ initial: store })} onTestShopify={(store) => { void checkShopify(store); }}
                onAuthorizeShopify={(store) => { void authorizeShopify(store); }} onApproveShopify={(store) => setShopifyEditing({ initial: store, approve: true })} onDeleteShopify={setShopifyRemoving}
                onEditPrestashop={(store) => setPrestashopEditing({ initial: store })} onTestPrestashop={(store) => { void checkPrestashop(store); }}
                onDeletePrestashop={setPrestashopRemoving}
                onEditMail={(account) => setMailEditing({ initial: account })} onTestMail={(account) => { void checkMail(account); }} onDeleteMail={setMailRemoving}
                onEditApi={(api) => setApiEditing({ initial: api })} onTestApi={(api) => { void checkApi(api); }} onDeleteApi={setApiRemoving} />
              {connectionGroups.length === 0 && filteredAgents.length === 0 && !isLoadingConnections && !connectionsError && !filesError &&
                <EmptyState title="No matching connections" description="Add a connection from the catalog or try another search."
                  action={<Button variant="secondary" onClick={() => { setTab("catalog"); setExistingQuery(""); }}>Add source</Button>} />}
              </div>
              {selected && <ConnectionDetails connection={selected} activity={activity.filter((event) => event.connectionId === selected.id)}
                onClose={() => setSelectedId(null)} onEdit={() => setEditing(selected)} onDelete={() => setRemoving(selected)}
                onCheck={() => updateDemo({ lastChecked: new Date().toISOString() }, selected.status === "attention" ? "Demo check failed: authorization expired" : "Demo connection check passed", selected.status === "attention" ? "warning" : "success")}
                onRenew={() => updateDemo({ status: "connected", issue: undefined, lastChecked: new Date().toISOString() }, "Demo authorization renewed", "success")}
                onToggle={() => updateDemo({ status: selected.status === "paused" ? (selected.issue ? "attention" : "connected") : "paused" }, selected.status === "paused" ? "Demo connection resumed" : "Demo connection paused")} />}
              </div>}
            </div>
          </ScrollArea>
        </div>
      </div>

      {editing && <ConnectionEditor initial={editing} onClose={() => setEditing(null)} onSave={saveDemo} />}
      {dbEditing && <DatabaseConnectionEditor {...dbEditing} onClose={() => setDbEditing(null)} onSaved={(saved) => {
        setConnections((previous) => ({ ...previous, db: previous.db.some((item) => item.db_id === saved.db_id)
          ? previous.db.map((item) => item.db_id === saved.db_id ? saved : item) : [...previous.db, saved] }));
        setDbEditing(null); setTab("connections"); setExistingQuery(""); toaster.success("Connection saved");
      }} />}
      {shopifyEditing && <ShopifyStoreEditor initial={shopifyEditing.initial} approve={shopifyEditing.approve} stores={shopifyStores} onClose={() => setShopifyEditing(null)} onSaved={(saved) => {
        setShopifyStores((previous) => previous.some((item) => item.id === saved.id) ? previous.map((item) => item.id === saved.id ? saved : item) : [...previous, saved]);
        setShopifyEditing(null); setTab("connections"); setExistingQuery(""); toaster.success("Shopify store saved", { description: "Test it, then use it in Graph" });
      }} />}
      <ConfirmDialog open={!!shopifyRemoving} title="Remove Shopify store?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${shopifyRemoving?.name ?? ""}" and its saved credentials from this environment? Graphs using it stop until another store is chosen; the Shopify store itself is not affected.`}
        confirmLabel="Remove store" onCancel={() => setShopifyRemoving(null)} onConfirm={() => { void removeShopify(); }} />
      {prestashopEditing && <PrestashopStoreEditor initial={prestashopEditing.initial} connections={connections.db} onClose={() => setPrestashopEditing(null)}
        onAddDatabase={canManage ? () => setDbEditing({ engine: "mysql" }) : undefined}
        onConnectionCreated={(created) => setConnections((previous) => ({ ...previous, db: [...previous.db, created] }))}
        onSaved={(saved) => {
          setPrestashopStores((previous) => previous.some((item) => item.id === saved.id) ? previous.map((item) => item.id === saved.id ? saved : item) : [...previous, saved]);
          setPrestashopEditing(null); setTab("connections"); setExistingQuery("");
        }} />}
      <ConfirmDialog open={!!prestashopRemoving} title="Remove PrestaShop store?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${prestashopRemoving?.name ?? ""}" from this environment? Graphs using it stop until another store is chosen; the shop and its database are not affected.`}
        confirmLabel="Remove store" onCancel={() => setPrestashopRemoving(null)} onConfirm={() => { void removePrestashop(); }} />
      {apiEditing && <ApiSourceEditor initial={apiEditing.initial} onClose={() => setApiEditing(null)} onSaved={(saved) => {
        setApis((previous) => previous.some((item) => item.id === saved.id) ? previous.map((item) => item.id === saved.id ? saved : item) : [...previous, saved]);
        setApiEditing(null); setTab("connections"); setExistingQuery(""); toaster.success("API saved", { description: "Available in Graph: REST API node" });
      }} />}
      <ConfirmDialog open={!!apiRemoving} title="Remove REST API?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${apiRemoving?.name ?? ""}" and its saved key from this environment? Graphs using it stop until another API is chosen.`}
        confirmLabel="Remove API" onCancel={() => setApiRemoving(null)} onConfirm={() => { void removeApi(); }} />
      {mailEditing && <MailAccountEditor initial={mailEditing.initial} onClose={() => setMailEditing(null)} onSaved={(saved) => {
        setMailAccounts((previous) => previous.some((item) => item.id === saved.id) ? previous.map((item) => item.id === saved.id ? saved : item) : [...previous, saved]);
        setMailEditing(null); setTab("connections"); setExistingQuery("");
      }} />}
      <ConfirmDialog open={!!mailRemoving} title="Remove mail account?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${mailRemoving?.name ?? ""}" and its saved passwords from this environment? Mail and graphs stop using it; the mailbox and its messages are not affected.`}
        confirmLabel="Remove account" onCancel={() => setMailRemoving(null)} onConfirm={() => { void removeMail(); }} />
      {fileSourceEditing && <FileSourceEditor {...fileSourceEditing} onClose={() => setFileSourceEditing(null)} onSaved={(saved) => {
        setFileSources((previous) => ({ ...previous, sources: previous.sources.some((item) => item.id === saved.id)
          ? previous.sources.map((item) => item.id === saved.id ? saved : item) : [...previous.sources, saved] }));
        setFileSourceEditing(null); setTab("connections"); setExistingQuery("");
        // Its card then tells whether it works.
        void checkFileSource(saved);
      }} />}
      <ConfirmDialog open={!!fileSourceRemoving} title="Remove file server?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${fileSourceRemoving?.name ?? ""}" and its saved credentials from this environment? Files no longer opens it; nothing is deleted on the server itself.`}
        confirmLabel="Remove" onCancel={() => setFileSourceRemoving(null)} onConfirm={() => { void removeFileSource(); }} />
      {folderEditing && <LocalFolderEditor initial={folderEditing.initial} onClose={() => setFolderEditing(null)} onSaved={(saved) => {
        setFolders((previous) => previous.some((item) => item.id === saved.id) ? previous.map((item) => item.id === saved.id ? saved : item) : [...previous, saved]);
        setFolderEditing(null); setTab("connections"); setExistingQuery(""); toaster.success("Folder saved");
      }} />}
      {agentEditing && <AiAgentEditor {...agentEditing} onClose={() => setAgentEditing(null)} onSaved={(saved) => {
        setAgents((previous) => previous.some((item) => item.id === saved.id) ? previous.map((item) => item.id === saved.id ? saved : item) : [...previous, saved]);
        setAgentEditing(null); setTab("connections"); setExistingQuery(""); toaster.success("Agent saved", { description: "Available in the Copilot" });
      }} />}
      <ConfirmDialog open={!!agentRemoving} title="Remove AI agent?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${agentRemoving?.name ?? ""}" and its saved API key? Conversations and usage history are kept.`}
        confirmLabel="Remove agent" onCancel={() => setAgentRemoving(null)} onConfirm={() => { void removeAgent(); }} />
      <ConfirmDialog open={!!folderRemoving} title="Remove local folder?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${folderRemoving?.name ?? ""}" from the sources of this environment? The folder and its files are not deleted.`}
        confirmLabel="Remove folder" onCancel={() => setFolderRemoving(null)} onConfirm={() => { void removeFolder(); }} />
      <ConfirmDialog open={!!unreadableRemoving} title="Remove unreadable connection?" tone="danger" loading={!!dbPendingId && dbPendingId === unreadableRemoving}
        description="Its credentials cannot be recovered. The connection and its saved SQL requests are removed from this environment; the external database is not deleted."
        confirmLabel="Remove" onCancel={() => setUnreadableRemoving(null)} onConfirm={() => { void removeUnreadable(); }} />
      <ConfirmDialog open={!!dbRemoving} title="Remove database connection?" tone="danger" loading={!!dbPendingId}
        description={`Remove "${dbRemoving?.name ?? ""}" and its saved SQL requests from this environment? The external database is not deleted.`}
        confirmLabel="Remove connection" onCancel={() => setDbRemoving(null)} onConfirm={() => { void removeDatabase(); }} />
      <ConfirmDialog open={!!removing} title="Remove demo connection?" description={`Remove "${removing?.name ?? ""}" from this page session? No external account is affected.`}
        tone="danger" confirmLabel="Remove connection" onCancel={() => setRemoving(null)} onConfirm={() => {
          if (!removing) return;
          setDemoConnections((previous) => previous.filter((item) => item.id !== removing.id));
          setActivity((previous) => previous.filter((event) => event.connectionId !== removing.id));
          if (selectedId === removing.id) setSelectedId(null);
          setRemoving(null); toaster.success("Demo removed");
        }} />

      <ConfirmDialog open={isConfirmingUpload} title={uploadWarning?.title ?? ""} description={uploadWarning?.description ?? ""}
        confirmLabel="Upload anyway" onCancel={() => setIsConfirmingUpload(false)} onConfirm={() => { void sendFiles(); }} />

      {/* CSV upload modal */}
      {isUploadModalOpen ? (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
          onClick={closeUploadModal}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-white/20 bg-black/90 px-5 py-4 shadow-[0_0px_250px_rgba(180,180,180,0.3)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold">New Table File</h3>
                <p className="text-sm text-gray-400">Upload CSV or Excel files to Assets and use them in the current environment.</p>
              </div>
              <button className="text-gray-400 transition hover:text-gray-200" onClick={closeUploadModal}>
                <HiOutlineXMark className="h-6 w-6" />
              </button>
            </div>

            <div className="mb-4">
              <AssetFolderField value={uploadDestination} disabled={isUploading} onChange={setUploadDestination} />
            </div>

            <div
              className={`rounded-xl border border-dashed p-6 text-center transition ${
                isDragActive ? "border-white/40 bg-white/10" : "border-white/20 bg-white/5"
              }`}
              onDragOver={(e) => { e.preventDefault(); setIsDragActive(true); }}
              onDragLeave={() => setIsDragActive(false)}
              onDrop={handleDrop}
            >
              <FaFileCsv className="mx-auto mb-2 h-8 w-8 text-gray-400" />
              <p className="text-sm text-gray-200">Drag & drop CSV or Excel files here</p>
              <p className="mt-1 text-xs text-gray-500">CSV, TSV or XLSX, any size, up to 5 files at a time.</p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.xlsx,text/csv"
                multiple
                className="hidden"
                onChange={handleFileInputChange}
              />
              <button
                className="mt-4 rounded-lg border border-white/15 bg-white/10 px-4 py-2 text-sm text-gray-100 hover:bg-white/15"
                onClick={() => fileInputRef.current?.click()}
              >
                Browse files
              </button>
            </div>

            {selectedFiles.length > 0 ? (
              <div className="mt-3 space-y-1">
                {selectedFiles.map((f) => (
                  <div key={f.name} className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-sm text-gray-100">
                    <FaFileCsv className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span className="flex-1 truncate">{f.name}</span>
                    <span className="text-xs text-gray-400">{formatFileSize(f.size)}</span>
                  </div>
                ))}
              </div>
            ) : null}

            {isUploading ? (
              <ProgressBar className="mt-3" size="sm" tone="neutral" label="Uploading..." value={sentBytes} max={uploadBytes}
                detail={`${formatFileSize(sentBytes)} of ${formatFileSize(uploadBytes)}`} />
            ) : null}

            {uploadError ? (
              <p className="mt-3 text-sm text-rose-300">{uploadError}</p>
            ) : null}

            <div className="mt-4 flex justify-end gap-2">
              <button
                className="rounded-lg border border-white/15 bg-white/5 px-4 py-2 text-sm text-gray-100 hover:bg-white/10"
                onClick={isUploading ? () => uploadRef.current?.abort() : closeUploadModal}
              >
                {isUploading ? "Cancel upload" : "Cancel"}
              </button>
              <button
                className="rounded-lg bg-white/90 px-4 py-2 text-sm font-semibold text-black transition hover:bg-white disabled:opacity-50"
                disabled={isUploading || !selectedFiles.length}
                onClick={submitUpload}
              >
                {isUploading ? "Uploading…" : `Upload ${selectedFiles.length > 0 ? selectedFiles.length : ""} file${selectedFiles.length !== 1 ? "s" : ""}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
