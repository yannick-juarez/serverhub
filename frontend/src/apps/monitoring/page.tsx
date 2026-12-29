import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { HiOutlineArrowLeft, HiOutlineArrowPath } from "react-icons/hi2";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import { useAppHeader, type AppHeaderConfig } from "../../components/Header/appHeader";
import TasksView from "./tasks/TasksView";
import { useToaster } from "../../ui/toaster-context";
import AppToolbar from "../../ui/AppToolbar";
import Alert from "../../ui/Alert";
import Badge from "../../ui/Badge";
import Button from "../../ui/Button";
import SegmentedControl from "../../ui/SegmentedControl";
import ShortcutKey from "../../ui/ShortcutKey";
import Skeleton from "../../ui/Skeleton";
import { getAllMonitoringData, type CpuLoad, type Process, type SystemOverview } from "../../api/monitoring";
import SystemView, { type MonitoringHistory } from "./SystemView";
import ProcessesView, { type ProcessSort } from "./ProcessesView";
import StorageView from "./StorageView";
import { errorMessage, formatTime } from "./format";
import { environmentStorage } from "../../core/environments/storage";

const REFRESH_INTERVAL = 5000;
const HISTORY_POINTS = 36;
const TAB_STORAGE_KEY = "monitoring_tab";

type Tab = "overview" | "processes" | "storage";
const TABS: Array<{ value: Tab; label: string }> = [
  { value: "overview", label: "Overview" },
  { value: "processes", label: "Processes" },
  { value: "storage", label: "Storage" },
];

/** Publishes the Monitoring header; left out on sub-apps that bring their own (Tasks). */
function MonitoringHeader({ config }: { config: AppHeaderConfig }) {
  useAppHeader(config);
  return null;
}

const push = (list: number[], value: number) => [...list, Number.isFinite(value) ? value : 0].slice(-HISTORY_POINTS);

/** Last storage page and folder (?storage=…&path=…), restored when the app opens without one. */
const STORAGE_LOCATION_KEY = "monitoring_storage_location";

function initialTab(): Tab {
  // A deep link to a storage tool (?storage=explorer&path=...) wins over the remembered tab.
  const params = new URLSearchParams(window.location.search);
  if (params.has("storage")) return "storage";
  const saved = environmentStorage.getItem(TAB_STORAGE_KEY);
  return TABS.some((tab) => tab.value === saved) ? saved as Tab : "overview";
}

export default function MonitoringPage() {
  useDocumentTitle("MONITORING - INTERFACE");

  const [tab, setTab] = useState<Tab>(initialTab);
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  // The Tasks manager is a sub-app opened from the Overview widget (?section=tasks, also where /tasks and /cron land).
  const tasksOpen = searchParams.get("section") === "tasks";

  // Coming back to the app (dock, another app) reopens the storage page and folder left last time.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current) return;
    restored.current = true;
    if (tab !== "storage" || searchParams.has("storage")) return;
    const saved = environmentStorage.getItem(STORAGE_LOCATION_KEY);
    if (saved) setSearchParams(new URLSearchParams(saved), { replace: true });
  }, [tab, searchParams, setSearchParams]);
  useEffect(() => {
    if (!restored.current) return;
    const location = new URLSearchParams();
    for (const key of ["storage", "path"]) {
      const value = searchParams.get(key);
      if (value) location.set(key, value);
    }
    if (location.has("storage")) environmentStorage.setItem(STORAGE_LOCATION_KEY, location.toString());
    else if (tab === "storage") environmentStorage.removeItem(STORAGE_LOCATION_KEY); // Back on the Storage home.
  }, [searchParams, tab]);
  // Level-2 storage pages bring their own toolbar in place of this one.
  const storageSubpage = tab === "storage" && ["explorer", "cleanup", "large"].includes(searchParams.get("storage") ?? "");
  const [overview, setOverview] = useState<SystemOverview | null>(null);
  const [cpuLoad, setCpuLoad] = useState<CpuLoad | null>(null);
  const [processes, setProcesses] = useState<Process[]>([]);
  const [history, setHistory] = useState<MonitoringHistory>({ cpu: [], memory: [], disk: [], network: [] });
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [storageRefreshKey, setStorageRefreshKey] = useState(0);

  const fetchAll = useCallback(async () => {
    try {
      const data = await getAllMonitoringData();
      const { memory, disks, network, cpu } = data.overview;
      const root = disks.find((disk) => disk.mount === "/") ?? disks[0];
      setOverview(data.overview);
      setCpuLoad(data.cpuLoad);
      setProcesses(data.processes);
      setHistory((prev) => ({
        cpu: push(prev.cpu, cpu.loadPercent),
        memory: push(prev.memory, memory.total > 0 ? (memory.used / memory.total) * 100 : 0),
        disk: push(prev.disk, root?.use ?? 0),
        network: push(prev.network, network.filter((n) => n.iface !== "lo")
          .reduce((sum, n) => sum + Math.max(0, n.rxSec || 0) + Math.max(0, n.txSec || 0), 0)),
      }));
      setLastUpdated(new Date());
      setError("");
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  // Live metrics poll everywhere but in Tasks, which shows none of them.
  const polling = !tasksOpen;
  useEffect(() => {
    if (!polling) return;
    void fetchAll();
    const timer = setInterval(() => { if (document.visibilityState === "visible") void fetchAll(); }, REFRESH_INTERVAL);
    return () => clearInterval(timer);
  }, [fetchAll, polling]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    if (tab === "storage") setStorageRefreshKey((key) => key + 1);
    await fetchAll();
    setRefreshing(false);
  }, [fetchAll, tab]);

  // Overview tiles open Processes sorted by their metric; the section tabs open it by CPU.
  const [processSort, setProcessSort] = useState<ProcessSort>("cpu");
  const changeTab = useCallback((next: Tab) => {
    setTab(next);
    setProcessSort("cpu");
    environmentStorage.setItem(TAB_STORAGE_KEY, next);
    // Switching section always lands on its first level.
    setSearchParams((prev) => {
      if (!prev.has("storage") && !prev.has("path") && !prev.has("section")) return prev;
      const nextParams = new URLSearchParams(prev);
      nextParams.delete("storage");
      nextParams.delete("path");
      nextParams.delete("section");
      return nextParams;
    });
  }, [setSearchParams]);

  const toaster = useToaster();
  const notify = useCallback((tone: "success" | "danger", text: string) => {
    if (tone === "success") toaster.success(text);
    else toaster.error(text);
  }, [toaster]);

  const openTasks = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("section", "tasks");
      return next;
    });
  }, [setSearchParams]);

  const headerConfig = useMemo<AppHeaderConfig>(() => ({
    menus: [
      { label: "View", items: [
        ...TABS.map((t) => ({ name: t.label, disabled: tab === t.value, action: () => changeTab(t.value) })),
        { name: "Tasks manager", action: openTasks },
        { name: "Refresh", shortcut: "R", disabled: refreshing, action: () => void refresh() },
      ] },
    ],
    status: {
      tone: error ? "error" as const : refreshing ? "pending" as const : "idle" as const,
      text: error || (refreshing ? "Refreshing…" : lastUpdated ? `Live · ${formatTime(lastUpdated)}` : "Connecting…"),
    },
  }), [tab, refreshing, error, lastUpdated, changeTab, refresh, openTasks]);
  const closeTasks = useCallback(() => {
    if (tab !== "overview") changeTab("overview"); // Also clears ?section.
    else setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("section");
      return next;
    });
  }, [setSearchParams, tab, changeTab]);

  if (tasksOpen) {
    return <div className="relative h-full w-full overflow-hidden bg-black"><TasksView onBack={closeTasks} /></div>;
  }

  return (
    <div className="relative h-full w-full overflow-y-auto overflow-x-hidden bg-black text-white"
      style={{ backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)", backgroundSize: "26px 26px" }}>
      <MonitoringHeader config={headerConfig} />
      <main className="flex min-h-full flex-col gap-4 px-4 pb-4 pt-1.5 sm:px-6">
        {!storageSubpage && <AppToolbar title="System monitoring" className="-mx-4 sm:-mx-6">
          <Button variant="secondary" onClick={() => navigate("/settings")} title="Back to Settings">
            <HiOutlineArrowLeft aria-hidden="true" className="h-4 w-4" /> Settings
          </Button>
          <SegmentedControl<Tab> label="Monitoring section" hideLabel keyboardShortcuts value={tab} onChange={changeTab} options={TABS} />
          <div className="ml-auto flex items-center gap-2">
            {overview && <Badge className="hidden sm:inline-flex">{overview.os.hostname}</Badge>}
            {lastUpdated && <span className="hidden text-xs tabular-nums text-gray-400 md:inline">Updated {formatTime(lastUpdated)}</span>}
            <Button variant="secondary" loading={refreshing} onClick={() => void refresh()} aria-keyshortcuts="R" title="Refresh (R)">
              {!refreshing && <HiOutlineArrowPath aria-hidden="true" className="h-4 w-4" />} Refresh <ShortcutKey>R</ShortcutKey>
            </Button>
          </div>
        </AppToolbar>}

        {error && tab !== "storage" && (
          <div className="rounded-lg bg-black">
            <Alert tone="danger" title="Monitoring data is unavailable" action={<Button size="sm" variant="secondary" onClick={() => void refresh()}>Retry</Button>}>
              {error}
            </Alert>
          </div>
        )}

        {tab === "storage" ? (
          <StorageView notify={notify} refreshKey={storageRefreshKey} />
        ) : !overview ? (
          !error && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36" />)}
            </div>
          )
        ) : tab === "overview" ? (
          <SystemView overview={overview} history={history} onRefresh={fetchAll} onNotice={notify} onOpen={(next, sort) => { changeTab(next); if (sort) setProcessSort(sort); }} onOpenTasks={openTasks} />
        ) : (
          <ProcessesView processes={processes} cpu={overview.cpu} cpuLoad={cpuLoad} initialSort={processSort} />
        )}
      </main>
    </div>
  );
}
