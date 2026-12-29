import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Alert from "../../ui/Alert";
import ConfirmDialog from "../../ui/ConfirmDialog";
import {
  clearIndexCache, deleteStorageFile, getCleanupSuggestions, getFolderTree, getIndexCacheSize, getLargeFiles, getStorageVolumes, runCleanup,
  type CleanupItem, type FolderTree, type LargeFilesResult, type StorageVolumes,
} from "../../api/monitoring";
import { errorMessage, formatBytes } from "./format";
import type { DeleteTarget, MinSize, StorageTool } from "./storage/model";
import StorageHome from "./storage/StorageHome";
import ExplorerPage from "./storage/ExplorerPage";
import CleanupPage from "./storage/CleanupPage";
import LargeFilesPage from "./storage/LargeFilesPage";

type Notify = (tone: "success" | "danger", text: string) => void;
type CleanupConfirm = { items: CleanupItem[]; label: string; description: string; size: number; review: boolean };

const TOOLS: StorageTool[] = ["explorer", "cleanup", "large"];

export default function StorageView({ notify, refreshKey }: { notify: Notify; refreshKey: number }) {
  const [params, setParams] = useSearchParams();
  const toolParam = params.get("storage");
  const tool = TOOLS.includes(toolParam as StorageTool) ? toolParam as StorageTool : null;
  const explorerPath = params.get("path") || "/";

  const [volumes, setVolumes] = useState<StorageVolumes | null>(null);
  const [volumesError, setVolumesError] = useState("");

  const [trees, setTrees] = useState<Record<string, FolderTree>>({});
  const [loadingTrees, setLoadingTrees] = useState<Set<string>>(new Set());
  const [treeError, setTreeError] = useState("");
  /** Last folder that failed to load, so the on-demand loader does not retry it in a loop. */
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const [indexCacheSize, setIndexCacheSize] = useState<number | null>(null);
  const [clearingIndex, setClearingIndex] = useState(false);
  const treeGeneration = useRef(0);
  const cacheSizeGeneration = useRef(0);

  const [cleanup, setCleanup] = useState<{ items: CleanupItem[]; total: number } | null>(null);
  const [cleanupError, setCleanupError] = useState("");
  const [cleanupConfirm, setCleanupConfirm] = useState<CleanupConfirm | null>(null);
  const [cleaning, setCleaning] = useState(false);

  const [largePath, setLargePath] = useState("/");
  const [minSize, setMinSize] = useState<MinSize>("100");
  const [large, setLarge] = useState<LargeFilesResult | null>(null);
  const [largeLoading, setLargeLoading] = useState(false);
  const [largeError, setLargeError] = useState("");

  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deleting, setDeleting] = useState(false);

  const open = useCallback((next: StorageTool | null, path?: string) => {
    const nextParams = new URLSearchParams(params);
    nextParams.delete("storage");
    nextParams.delete("path");
    if (next) nextParams.set("storage", next);
    if (next === "explorer" && path) nextParams.set("path", path);
    setParams(nextParams);
  }, [params, setParams]);

  const loadVolumes = useCallback(async () => {
    try {
      setVolumes(await getStorageVolumes());
      setVolumesError("");
    } catch (error) {
      setVolumesError(errorMessage(error));
    }
  }, []);

  const loadCleanup = useCallback(async () => {
    setCleanup(null);
    try {
      setCleanup(await getCleanupSuggestions());
      setCleanupError("");
    } catch (error) {
      setCleanupError(errorMessage(error));
    }
  }, []);

  const loadTree = useCallback(async (path: string, refresh = false) => {
    const generation = treeGeneration.current;
    setLoadingTrees((prev) => new Set(prev).add(path));
    setTreeError("");
    setFailedPath(null);
    try {
      const result = await getFolderTree(path, refresh);
      if (generation === treeGeneration.current) setTrees((prev) => ({ ...prev, [path]: result }));
    } catch (error) {
      if (generation === treeGeneration.current) {
        setTreeError(errorMessage(error));
        setFailedPath(path);
      }
    } finally {
      if (generation === treeGeneration.current) {
        setLoadingTrees((prev) => {
          const next = new Set(prev);
          next.delete(path);
          return next;
        });
      }
    }
  }, []);

  useEffect(() => {
    if (tool !== "explorer" || clearingIndex) return;
    let active = true;
    const loadSize = async () => {
      const generation = cacheSizeGeneration.current;
      try {
        const { size } = await getIndexCacheSize();
        if (active && generation === cacheSizeGeneration.current) setIndexCacheSize(size);
      } catch (error) {
        if (active && generation === cacheSizeGeneration.current) {
          setIndexCacheSize(null);
          notify("danger", errorMessage(error));
        }
      }
    };
    void loadSize();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void loadSize(); }, 10_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [tool, notify, clearingIndex]);

  const clearIndex = async () => {
    cacheSizeGeneration.current += 1;
    setClearingIndex(true);
    try {
      await clearIndexCache();
      treeGeneration.current += 1;
      setLoadingTrees(new Set());
      setTrees((prev) => prev[explorerPath] ? { [explorerPath]: prev[explorerPath] } : {});
      setIndexCacheSize(0);
      notify("success", "Index cache cleared. The next scan will rebuild it.");
    } catch (error) {
      notify("danger", errorMessage(error));
    } finally {
      setClearingIndex(false);
    }
  };

  const scanLarge = useCallback(async (path: string, min: MinSize, refresh = false) => {
    setLargeLoading(true);
    setLargeError("");
    try {
      setLarge(await getLargeFiles(path, Number(min), refresh));
    } catch (error) {
      setLargeError(errorMessage(error));
    } finally {
      setLargeLoading(false);
    }
  }, []);

  // First visit loads everything the overview previews; the header Refresh bumps refreshKey to measure again.
  const firstLoad = useRef(true);
  useEffect(() => {
    const refresh = !firstLoad.current;
    firstLoad.current = false;
    void loadVolumes();
    void loadCleanup();
    void loadTree("/", refresh);
    if (refresh && tool === "explorer" && explorerPath !== "/") void loadTree(explorerPath, true);
    void scanLarge(largePath, minSize, refresh);
  // Only the refresh signal re-runs this; the other values are read at that moment.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // Explorer pages load their folder on demand; results stay cached per path while the tab is open.
  useEffect(() => {
    if (tool !== "explorer" || trees[explorerPath] || loadingTrees.has(explorerPath) || failedPath === explorerPath) return;
    void loadTree(explorerPath);
  }, [tool, explorerPath, trees, loadingTrees, failedPath, loadTree]);

  // Esc leaves a level-2 page, unless a dialog or a text field has focus.
  useEffect(() => {
    if (!tool) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (event.target instanceof HTMLElement && event.target.matches("input, textarea, select, [contenteditable]")) return;
      open(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tool, open]);

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const result = await deleteStorageFile(deleteTarget.path);
      notify("success", `${deleteTarget.name} deleted: ${formatBytes(result.freed)} freed.`);
      setLarge((prev) => prev && ({
        ...prev,
        files: prev.files.filter((f) => f.path !== deleteTarget.path),
        count: prev.count - 1,
        total: prev.total - deleteTarget.size,
      }));
      setDeleteTarget(null);
      void loadVolumes();
      if (tool === "explorer") void loadTree(explorerPath, true);
    } catch (error) {
      notify("danger", errorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const confirmCleanup = async () => {
    if (!cleanupConfirm) return;
    setCleaning(true);
    let freed = 0;
    const failures: string[] = [];
    for (const item of cleanupConfirm.items) {
      try {
        freed += (await runCleanup(item.id)).freed;
      } catch (error) {
        failures.push(`${item.label}: ${errorMessage(error)}`);
      }
    }
    if (freed > 0 || failures.length === 0) notify("success", `${cleanupConfirm.label}: ${formatBytes(freed)} freed.`);
    failures.forEach((failure) => notify("danger", failure));
    setCleaning(false);
    setCleanupConfirm(null);
    void loadCleanup();
    void loadVolumes();
  };

  if (volumesError && /admin/i.test(volumesError)) {
    return <Alert tone="warning" title="Storage analysis is reserved for administrators" />;
  }

  return (
    <>
      {tool === "explorer" ? (
        <ExplorerPage path={explorerPath} tree={trees[explorerPath]} loading={loadingTrees.has(explorerPath)} error={failedPath === explorerPath ? treeError : ""}
          volumes={volumes} onBack={() => open(null)} onNavigate={(path) => open("explorer", path)}
          onRescan={() => void loadTree(explorerPath, true)}
          indexCacheSize={indexCacheSize} clearingIndex={clearingIndex} onClearIndex={() => void clearIndex()}
          onFindLarge={(path) => { setLargePath(path); open("large"); void scanLarge(path, minSize); }}
          onDelete={setDeleteTarget} notify={notify} />
      ) : tool === "cleanup" ? (
        <CleanupPage cleanup={cleanup} error={cleanupError} busy={cleaning} onBack={() => open(null)}
          onMeasure={() => void loadCleanup()}
          onClean={(item) => setCleanupConfirm({ items: [item], label: item.label, description: item.description, size: item.size, review: item.risk === "review" })}
          onCleanSafe={() => {
            const items = (cleanup?.items ?? []).filter((i) => i.risk === "safe" && i.size > 0 && !i.error);
            setCleanupConfirm({
              items, label: "Safe items", review: false,
              description: `${items.map((i) => i.label).join(", ")}.`,
              size: items.reduce((sum, i) => sum + i.size, 0),
            });
          }} />
      ) : tool === "large" ? (
        <LargeFilesPage path={largePath} minSize={minSize} result={large} loading={largeLoading} error={largeError}
          onBack={() => open(null)} onMinSize={setMinSize} onScan={() => void scanLarge(largePath, minSize, true)} onDelete={setDeleteTarget} />
      ) : (
        <StorageHome volumes={volumes} volumesError={volumesError} rootTree={trees["/"]} rootTreeLoading={loadingTrees.has("/")}
          cleanup={cleanup} cleanupError={cleanupError} large={large} largeLoading={largeLoading} largeError={largeError}
          onOpen={open} onScanLarge={() => void scanLarge(largePath, minSize)} />
      )}

      <ConfirmDialog open={Boolean(deleteTarget)} tone="danger" loading={deleting}
        title={`Delete ${deleteTarget?.name ?? "file"}?`}
        description={`This permanently removes the file and frees ${formatBytes(deleteTarget?.size ?? 0)}. It does not go to a trash.`}
        confirmLabel="Delete file" onCancel={() => setDeleteTarget(null)} onConfirm={() => void confirmDelete()}>
        <p className="break-all rounded-md border border-white/10 bg-white/5 px-3 py-2 font-mono text-[11px] text-gray-300">{deleteTarget?.path}</p>
      </ConfirmDialog>

      <ConfirmDialog open={Boolean(cleanupConfirm)} tone={cleanupConfirm?.review ? "danger" : "default"} loading={cleaning}
        title={`Clean ${cleanupConfirm?.label.toLowerCase() ?? ""}?`}
        description={`${cleanupConfirm?.description ?? ""} About ${formatBytes(cleanupConfirm?.size ?? 0)} will be freed.`}
        confirmLabel="Clean" onCancel={() => setCleanupConfirm(null)} onConfirm={() => void confirmCleanup()} />
    </>
  );
}
