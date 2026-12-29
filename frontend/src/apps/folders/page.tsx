import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { Transition } from "@headlessui/react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  HiOutlineArrowLeft,
  HiOutlineArrowRight,
  HiOutlineArrowUp,
  HiOutlineArrowPath,
  HiOutlineSquares2X2,
  HiChevronRight,
  HiOutlineXMark,
  HiOutlineMagnifyingGlass,
  HiOutlineInformationCircle,
  HiOutlineArrowDownTray,
  HiOutlineArrowUpTray,
  HiOutlineCube,
  HiOutlineFolderPlus,
  HiOutlinePlus,
  HiOutlineServerStack,
  HiOutlineArchiveBox,
  HiOutlinePencilSquare,
  HiOutlineLockClosed,
  HiOutlineTrash,
  HiOutlineLink,
} from "react-icons/hi2";
import { FaFolder, FaFolderOpen, FaFile } from "react-icons/fa";
import {
  listServerDirectory,
  readServerFile,
  getFileSpaces,
  deleteServerEntry,
  deleteServerEntries,
  renameServerEntry,
  setServerEntryPermissions,
  setServerEntriesPermissions,
  compressServerEntries,
  downloadServerEntry,
  downloadServerEntriesArchive,
  fetchServerFileBlob,
  uploadServerFiles,
  createServerDirectory,
  type ServerFileEntry,
} from "../../api/files";
import { ASSET_KIND_LABELS, assetHref, assetKindOf, fetchAssets, type AssetKind } from "../../api/assets";
import { displayPath, fullPath, innerPath, isInside, normalizePath, spaceOf, type FileSpace } from "./spaces";
import AssetBindingsDialog from "./AssetBindingsDialog";
import { useAppHeader } from "../../components/Header/appHeader";
import type { FilePickerProps } from "../../ui/FilePicker";
import { useEnvironments } from "../../core/environments/context";
import { isMapFile } from "../globe/annotations/mapFile";
import { getPreferences } from "../../api/settings";
import { revealInScrollArea } from "../../ui/scrollArea";
import { useToast } from "../../hooks/useToast";
import { ToastContainer } from "../../components/ToastContainer";
import Button from "../../ui/Button";
import AppToolbar from "../../ui/AppToolbar";
import ScrollArea from "../../ui/ScrollArea";
import SearchBar from "../../ui/SearchBar";
import ShortcutKey from "../../ui/ShortcutKey";
import IconButton from "../../ui/IconButton";
import EmptyState from "../../ui/EmptyState";
import Skeleton from "../../ui/Skeleton";
import Modal from "../../ui/Modal";
import { useContextMenu } from "../../ui/useContextMenu";
import Input from "../../components/Input";
import ViewModeControl, { type ViewMode } from "../../ui/ViewModeControl";
import RemoteFileModal from "./RemoteFileModal";
import { canPreview, useMediaViewer, type MediaItem } from "../../components/MediaViewer/context";
import { environmentStorage } from "../../core/environments/storage";

type SortMode = "name" | "updated" | "size" | "type";
const KIND_ORDER: AssetKind[] = ["model", "image", "video", "audio", "document", "other"];
type PreviewKind = "none" | "text" | "image" | "pdf" | "unsupported" | "too-large";
type ContextMenuState = { x: number; y: number; entryPath: string } | null;
type ModalState = "none" | "confirm-delete" | "rename" | "permissions" | "compress" | "mkdir";

/** Last folder open in Files, reopened next time (unless a ?path= link says otherwise). */
const LAST_PATH_KEY = "files_last_path";

/** Previews are read whole: a file of a remote server is only fetched by itself up to this size (opening it is not limited). */
const REMOTE_PREVIEW_MB = 20;

function getParentPath(path: string): string {
  const normalized = normalizePath(path);
  if (normalized === "/") return "/";
  const parts = normalized.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? `/${parts.join("/")}` : "/";
}

function formatSize(size: number, isDirectory: boolean): string {
  if (isDirectory) return "--";
  if (!Number.isFinite(size) || size < 0) return "--";
  if (size < 1024) return `${size} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unitIndex]}`;
}

function formatDate(value: string): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  if (idx < 0 || idx === name.length - 1) return "";
  return name.slice(idx + 1).toLowerCase();
}

function getPreviewKind(entry: ServerFileEntry): PreviewKind {
  const ext = getFileExtension(entry.name);
  const imageExt = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);
  const textExt = new Set([
    "txt", "md", "json", "js", "ts", "tsx", "jsx", "css", "html", "xml", "yml", "yaml", "log", "env", "sh", "sql", "py", "go", "java", "c", "cpp", "h", "hpp", "conf", "ini",
  ]);

  if (ext === "pdf") return "pdf";
  if (imageExt.has(ext)) return "image";
  if (textExt.has(ext)) return "text";
  return "unsupported";
}

type ActionModalProps = {
  title: string;
  subtitle: string;
  onClose: () => void;
  onSubmit: () => void;
  submitLabel: string;
  submitDisabled?: boolean;
  busy?: boolean;
  danger?: boolean;
  children?: React.ReactNode;
};

function ActionModal({
  title,
  subtitle,
  onClose,
  onSubmit,
  submitLabel,
  submitDisabled,
  busy,
  danger,
  children,
}: ActionModalProps) {
  return (
    <Modal open title={title} size="sm" busy={busy} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-400">{subtitle}</p>
      <form onSubmit={(event) => { event.preventDefault(); if (!submitDisabled && !busy) onSubmit(); }}>
        <div className="space-y-3">{children}</div>
        <div className="mt-5 flex items-center justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" variant={danger ? "destructive" : "primary"} disabled={submitDisabled} loading={busy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export default function FilesPage() {
  const { toasts, showToast, removeToast } = useToast();
  const mediaViewer = useMediaViewer();
  const goTo = useNavigate();
  const { isAppEnabled, active, canSet } = useEnvironments();

  const [nav, setNav] = useState<{ history: string[]; index: number }>({ history: ["/"], index: 0 });
  /** Assets first, then the servers of Sources; null until they are read. */
  const [spaces, setSpaces] = useState<FileSpace[] | null>(null);
  const currentPath = nav.history[nav.index];
  const ready = spaces !== null;
  const assetsPath = spaces?.[0].path ?? null;
  /** The space holding the current folder: breadcrumbs, "up" and the path bar stay inside it. */
  const space = useMemo(() => spaces && (spaceOf(spaces, currentPath) ?? spaces[0]), [spaces, currentPath]);
  const base = space?.path ?? null;
  const inAssets = base !== null && base === assetsPath;
  const shown = (path: string) => displayPath(spaces ?? [], path);
  const canGoBack = nav.index > 0;
  const canGoForward = nav.index < nav.history.length - 1;
  const canGoUp = base !== null && currentPath !== base;

  const navigate = (path: string) => {
    const normalized = normalizePath(path);
    setFilter("");
    setNav((prev) => ({
      history: [...prev.history.slice(0, prev.index + 1), normalized],
      index: prev.index + 1,
    }));
  };

  const [entries, setEntries] = useState<ServerFileEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [sortMode, setSortMode] = useState<SortMode>("name");
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [filter, setFilter] = useState("");
  /** Files of one kind only (3D models, images…); folders always show. */
  const [kindFilter, setKindFilter] = useState<AssetKind | "all">("all");
  const [newFolderName, setNewFolderName] = useState("");
  /** The model or image of Assets whose data bindings are being edited. */
  const [bindingAsset, setBindingAsset] = useState<{ path: string; kind: AssetKind } | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const [, setSearchParams] = useSearchParams();
  // A ref keeps loadRoot stable: setSearchParams may change identity with each URL change.
  const setSearchParamsRef = useRef(setSearchParams);
  useEffect(() => { setSearchParamsRef.current = setSearchParams; }, [setSearchParams]);
  const linkedPath = useRef(new URLSearchParams(window.location.search).get("path"));

  /** Only the last load counts: an earlier one would drop the linked folder it no longer shows. */
  const loadId = useRef(0);
  const loadRoot = useCallback(async () => {
    const id = ++loadId.current;
    try {
      setLoading(true);
      setError(null);
      const loaded = await getFileSpaces();
      const available: FileSpace[] = [{ path: loaded.assets, name: "Assets" }, ...loaded.sources];
      const root = loaded.assets;
      // Start in the linked folder (?path=, e.g. "Open in Files"), else the last one, else Assets.
      // A linked folder without leading slash is one of Assets (the folder of a Graph Files output).
      const linked = linkedPath.current && !linkedPath.current.startsWith("/") ? `${root}/${linkedPath.current}` : linkedPath.current;
      const candidates = [linked, environmentStorage.getItem(LAST_PATH_KEY)]
        .filter((value): value is string => Boolean(value))
        .map(normalizePath)
        .filter((value) => spaceOf(available, value) && value !== root);
      let start = root;
      for (const candidate of candidates) {
        // A server may take long to answer, or be down: its folder opens and tells so.
        const reachable = !isInside(root, candidate) || await listServerDirectory(candidate).then(() => true, () => false);
        if (reachable) { start = candidate; break; }
      }
      if (id !== loadId.current) return;
      if (linkedPath.current) {
        linkedPath.current = null;
        setSearchParamsRef.current((prev) => { const next = new URLSearchParams(prev); next.delete("path"); return next; }, { replace: true });
      }
      setNav({ history: start === root ? [root] : [root, start], index: start === root ? 0 : 1 });
      setSpaces(available);
    } catch (err) {
      if (id !== loadId.current) return;
      setError(err instanceof Error ? err.message : "Files could not be opened.");
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRoot();
  }, [loadRoot]);

  useEffect(() => {
    if (ready) environmentStorage.setItem(LAST_PATH_KEY, currentPath);
  }, [currentPath, ready]);

  const [previewKind, setPreviewKind] = useState<PreviewKind>("none");
  const [previewText, setPreviewText] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const [previewMaxMb, setPreviewMaxMb] = useState(150);

  const [showHidden, setShowHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem("files:showHidden") === "true";
    } catch {
      return false;
    }
  });

  const toggleShowHidden = useCallback(() => {
    setShowHidden((v) => {
      const next = !v;
      try {
        localStorage.setItem("files:showHidden", String(next));
      } catch {
        // noop
      }
      return next;
    });
  }, []);

  const [pathBarValue, setPathBarValue] = useState("/");
  const [pathBarEditing, setPathBarEditing] = useState(false);
  const [pathBarError, setPathBarError] = useState(false);
  const pathInputRef = useRef<HTMLInputElement>(null);
  const breadcrumbsRef = useRef<HTMLDivElement>(null);

  const [suggestions, setSuggestions] = useState<{ name: string; path: string }[]>([]);
  const [suggestionIdx, setSuggestionIdx] = useState(-1);

  const [selectionAnchorIndex, setSelectionAnchorIndex] = useState<number | null>(null);
  const dragRef = useRef<{
    mouseDown: boolean;
    moved: boolean;
    startPath: string | null;
    mode: "add" | "remove";
    visited: Set<string>;
  }>({
    mouseDown: false,
    moved: false,
    startPath: null,
    mode: "add",
    visited: new Set<string>(),
  });

  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);

  const [modalState, setModalState] = useState<ModalState>("none");
  const [modalPaths, setModalPaths] = useState<string[]>([]);
  /** Delete dialog: also remove the originals behind symbolic links (e.g. a folder collected by a graph). */
  const [deleteOriginals, setDeleteOriginals] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [permissionsValue, setPermissionsValue] = useState("755");
  const [compressName, setCompressName] = useState("");
  const [remoteDialog, setRemoteDialog] = useState<{ entry?: ServerFileEntry } | null>(null);

  useEffect(() => {
    void getPreferences()
      .then((prefs) => {
        const raw = prefs.filesPreviewMaxMb;
        const value = typeof raw === "number" ? raw : Number(raw);
        if (Number.isFinite(value) && value > 0) {
          setPreviewMaxMb(Math.floor(value));
        }
      })
      .catch(() => {
        // fallback value kept
      });
  }, []);

  useEffect(() => {
    if (!pathBarEditing || !space) {
      setSuggestions([]);
      setSuggestionIdx(-1);
      return;
    }
    const val = pathBarValue.replace(/\\/g, "/");
    const lastSlash = val.lastIndexOf("/");
    const fragment = val.slice(lastSlash + 1);
    const parentDir = fullPath(space, val.slice(0, Math.max(0, lastSlash)));
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const data = await listServerDirectory(parentDir);
        if (cancelled) return;
        const dirs = data.filter((e) => e.isDirectory && e.name.toLowerCase().startsWith(fragment.toLowerCase()));
        setSuggestions(dirs.map((e) => ({ name: e.name, path: e.path })));
        setSuggestionIdx(-1);
      } catch {
        if (!cancelled) setSuggestions([]);
      }
    }, space.protocol ? 400 : 150);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [pathBarValue, pathBarEditing, space]);

  const acceptSuggestion = useCallback((p: string) => {
    if (!space) return;
    setPathBarValue(`${innerPath(space, p)}/`);
    setPathBarError(false);
    setSuggestions([]);
    setSuggestionIdx(-1);
    pathInputRef.current?.focus();
  }, [space]);

  const navigateToSuggestion = useCallback(async (p: string) => {
    try {
      await listServerDirectory(p);
      setSuggestions([]);
      setSuggestionIdx(-1);
      setPathBarEditing(false);
      setPathBarError(false);
      navigate(p);
    } catch {
      setPathBarError(true);
    }
  }, []);

  const cancelPathBar = useCallback(() => {
    setPathBarEditing(false);
    setPathBarValue(space ? innerPath(space, currentPath) : "");
    setPathBarError(false);
  }, [currentPath, space]);

  const handlePathBarBlur = useCallback(() => {
    setTimeout(() => {
      setSuggestions([]);
      setSuggestionIdx(-1);
      cancelPathBar();
    }, 120);
  }, [cancelPathBar]);

  useEffect(() => {
    if (!pathBarEditing) {
      setPathBarError(false);
      requestAnimationFrame(() => {
        if (breadcrumbsRef.current) {
          breadcrumbsRef.current.scrollLeft = breadcrumbsRef.current.scrollWidth;
        }
      });
    }
  }, [currentPath, pathBarEditing]);

  /** The folder on screen: an answer that comes after leaving it is dropped (a remote server may be slow). */
  const openPath = useRef(currentPath);
  openPath.current = currentPath;
  const refresh = useCallback(async () => {
    if (!ready) {
      await loadRoot();
      return;
    }
    try {
      setLoading(true);
      setError(null);
      const data = await listServerDirectory(currentPath);
      if (openPath.current !== currentPath) return;
      setEntries(data);
      // What was renamed or deleted is no longer selected.
      setSelectedPaths((previous) => previous.filter((item) => data.some((entry) => entry.path === item)));
    } catch (err) {
      if (openPath.current !== currentPath) return;
      setError(err instanceof Error ? err.message : "Cannot refresh.");
      setEntries([]);
    } finally {
      if (openPath.current === currentPath) setLoading(false);
    }
  }, [currentPath, ready, loadRoot]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const load = async () => {
      try {
        setLoading(true);
        setError(null);
        const data = await listServerDirectory(currentPath);
        if (!cancelled) {
          setEntries(data);
          setSelectedPaths([]);
          setSelectionAnchorIndex(null);
          setContextMenu(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Cannot load folder.");
          setEntries([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [currentPath, ready]);

  const hiddenEntries = useMemo(() => entries.filter((e) => e.name.startsWith(".")), [entries]);

  const sortedEntries = useMemo(() => {
    const visible = entries.filter((entry) =>
      (showHidden || !entry.name.startsWith(".")) && entry.name.toLowerCase().includes(filter.trim().toLowerCase())
      && (kindFilter === "all" || entry.isDirectory || assetKindOf(entry.name) === kindFilter),
    );
    const cloned = [...visible];
    cloned.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      if (sortMode === "size") return b.size - a.size || a.name.localeCompare(b.name);
      if (sortMode === "type" && !a.isDirectory) {
        return KIND_ORDER.indexOf(assetKindOf(a.name)) - KIND_ORDER.indexOf(assetKindOf(b.name))
          || (a.name.split(".").pop() ?? "").localeCompare(b.name.split(".").pop() ?? "") || a.name.localeCompare(b.name);
      }
      if (sortMode === "updated") {
        return (Date.parse(b.modified) || 0) - (Date.parse(a.modified) || 0) || a.name.localeCompare(b.name);
      }
      return a.name.localeCompare(b.name);
    });
    return cloned;
  }, [entries, sortMode, showHidden, filter, kindFilter]);

  const entryIndexByPath = useMemo(() => {
    const map = new Map<string, number>();
    sortedEntries.forEach((entry, idx) => map.set(entry.path, idx));
    return map;
  }, [sortedEntries]);

  const entriesByPath = useMemo(() => {
    const map = new Map<string, ServerFileEntry>();
    entries.forEach((entry) => map.set(entry.path, entry));
    return map;
  }, [entries]);

  const breadcrumbs = useMemo(() => {
    if (!space) return [];
    const parts = innerPath(space, currentPath).split("/").filter(Boolean);
    return [
      { label: space.name, path: space.path },
      ...parts.map((part, i) => ({ label: part, path: `${space.path}/${parts.slice(0, i + 1).join("/")}` })),
    ];
  }, [currentPath, space]);

  const selectedEntry = selectedPaths.length === 1 ? entriesByPath.get(selectedPaths[0]) ?? null : null;
  const selectedCount = selectedPaths.length;
  const selectedActionPaths = selectedPaths;

  const previewLimitMb = inAssets ? previewMaxMb : Math.min(previewMaxMb, REMOTE_PREVIEW_MB);
  const previewMaxBytes = previewLimitMb * 1024 * 1024;

  useEffect(() => {
    if (previewObjectUrlRef.current) {
      URL.revokeObjectURL(previewObjectUrlRef.current);
      previewObjectUrlRef.current = null;
    }

    setPreviewText("");
    setPreviewUrl(null);
    setPreviewError(null);
    setPreviewKind("none");
    setPreviewLoading(false);

    if (!selectedEntry || selectedEntry.isDirectory || selectedCount !== 1) {
      return;
    }

    if (selectedEntry.size > previewMaxBytes) {
      setPreviewKind("too-large");
      return;
    }

    const kind = getPreviewKind(selectedEntry);
    if (kind === "unsupported") {
      setPreviewKind("unsupported");
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);

    if (kind === "text") {
      void readServerFile(selectedEntry.path, previewMaxBytes)
        .then((data) => {
          if (cancelled) return;
          setPreviewText(data.content);
          setPreviewKind("text");
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setPreviewError(err instanceof Error ? err.message : "Preview unavailable.");
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    void fetchServerFileBlob(selectedEntry.path)
      .then((blob) => {
        if (cancelled) return;
        const url = URL.createObjectURL(blob);
        previewObjectUrlRef.current = url;
        setPreviewUrl(url);
        setPreviewKind(kind);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPreviewError(err instanceof Error ? err.message : "Preview unavailable.");
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [previewMaxBytes, selectedEntry, selectedCount]);

  useEffect(() => {
    return () => {
      if (previewObjectUrlRef.current) {
        URL.revokeObjectURL(previewObjectUrlRef.current);
        previewObjectUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleGlobalMouseUp = () => {
      dragRef.current.mouseDown = false;
      dragRef.current.startPath = null;
      dragRef.current.visited.clear();
      window.setTimeout(() => {
        dragRef.current.moved = false;
      }, 0);
    };

    const closeContext = () => setContextMenu(null);
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setContextMenu(null);
      }
    };

    window.addEventListener("mouseup", handleGlobalMouseUp);
    document.addEventListener("click", closeContext);
    document.addEventListener("scroll", closeContext, true);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("mouseup", handleGlobalMouseUp);
      document.removeEventListener("click", closeContext);
      document.removeEventListener("scroll", closeContext, true);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  const runAction = async (task: () => Promise<void>, successMessage: string) => {
    try {
      setActionBusy(true);
      await task();
      await refresh();
      showToast({
        type: "success",
        title: successMessage,
        duration: 3500,
      });
    } catch (err) {
      showToast({
        type: "error",
        title: "Action failed",
        subtitle: err instanceof Error ? err.message : "Unknown error",
        duration: 5000,
      });
    } finally {
      setActionBusy(false);
      setContextMenu(null);
      setModalState("none");
    }
  };

  const openModal = (type: ModalState, paths: string[]) => {
    if (paths.length === 0) return;
    setContextMenu(null);
    setModalPaths(paths);
    setDeleteOriginals(false);

    if (type === "rename") {
      const entry = entriesByPath.get(paths[0]);
      setRenameValue(entry?.name ?? "");
    }

    if (type === "permissions") {
      const entry = entriesByPath.get(paths[0]);
      // A server does not always tell them.
      setPermissionsValue(entry && /^[0-7]{3,4}$/.test(entry.permissions) ? entry.permissions : entry?.isDirectory === false ? "644" : "755");
    }

    if (type === "compress") {
      setCompressName(`archive-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}`);
    }

    setModalState(type);
  };

  const activatePathBar = () => {
    if (!space) return;
    setPathBarValue(innerPath(space, currentPath));
    setPathBarEditing(true);
    setTimeout(() => {
      pathInputRef.current?.select();
    }, 0);
  };

  const commitPathBar = async () => {
    if (!space) return;
    const target = fullPath(space, pathBarValue);
    if (target === currentPath) {
      setPathBarEditing(false);
      setPathBarError(false);
      return;
    }
    try {
      await listServerDirectory(target);
      setPathBarEditing(false);
      setPathBarError(false);
      navigate(target);
    } catch {
      setPathBarError(true);
    }
  };

  const clearSelection = () => {
    setSelectedPaths([]);
    setSelectionAnchorIndex(null);
  };

  const applyRangeSelection = (targetPath: string) => {
    const targetIdx = entryIndexByPath.get(targetPath);
    if (targetIdx === undefined) return;

    const anchorIdx = selectionAnchorIndex ?? targetIdx;
    const from = Math.min(anchorIdx, targetIdx);
    const to = Math.max(anchorIdx, targetIdx);
    const rangePaths = sortedEntries.slice(from, to + 1).map((entry) => entry.path);

    setSelectedPaths(rangePaths);
  };

  const toggleEntrySelection = (entryPath: string, checked?: boolean) => {
    setSelectedPaths((prev) => {
      const has = prev.includes(entryPath);
      const shouldAdd = checked === undefined ? !has : checked;
      if (shouldAdd && !has) return [...prev, entryPath];
      if (!shouldAdd && has) return prev.filter((p) => p !== entryPath);
      return prev;
    });
    const idx = entryIndexByPath.get(entryPath);
    if (typeof idx === "number") {
      setSelectionAnchorIndex(idx);
    }
  };

  const selectOnly = (entryPath: string) => {
    setShowDetails(true);
    setSelectedPaths([entryPath]);
    const idx = entryIndexByPath.get(entryPath);
    if (typeof idx === "number") {
      setSelectionAnchorIndex(idx);
    }
  };

  const handleEntryClick = (
    event: React.MouseEvent,
    entryPath: string,
    opts?: { allowToggle?: boolean },
  ) => {
    if (dragRef.current.moved) return;
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();

    const idx = entryIndexByPath.get(entryPath);
    if (idx === undefined) return;

    if (event.shiftKey) {
      applyRangeSelection(entryPath);
      return;
    }

    if (event.metaKey || event.ctrlKey || opts?.allowToggle) {
      toggleEntrySelection(entryPath);
      return;
    }

    selectOnly(entryPath);
  };

  const startDragSelect = (entryPath: string, event: React.MouseEvent) => {
    if (event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;

    const target = event.target as HTMLElement;
    if (target.closest("input,button,a")) return;

    dragRef.current.mouseDown = true;
    dragRef.current.moved = false;
    dragRef.current.startPath = entryPath;
    dragRef.current.mode = selectedPaths.includes(entryPath) ? "remove" : "add";
    dragRef.current.visited.clear();
  };

  const applyDragOnPath = (entryPath: string) => {
    if (dragRef.current.visited.has(entryPath)) return;

    dragRef.current.visited.add(entryPath);
    setSelectedPaths((prev) => {
      if (dragRef.current.mode === "add") {
        if (prev.includes(entryPath)) return prev;
        return [...prev, entryPath];
      }
      return prev.filter((p) => p !== entryPath);
    });
  };

  const continueDragSelect = (entryPath: string) => {
    if (!dragRef.current.mouseDown) return;

    if (entryPath !== dragRef.current.startPath) {
      if (!dragRef.current.moved && dragRef.current.startPath) {
        dragRef.current.moved = true;
        applyDragOnPath(dragRef.current.startPath);
      }
      applyDragOnPath(entryPath);
    }
  };

  const handleContextMenu = (event: React.MouseEvent, entryPath: string) => {
    event.preventDefault();

    if (!selectedPaths.includes(entryPath)) {
      selectOnly(entryPath);
    }

    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      entryPath,
    });
  };

  const { openAt: openFolderMenuAt, menu: folderMenu } = useContextMenu("Folder actions");
  const openNewFolder = () => { setNewFolderName(""); setModalState("mkdir"); };
  /** Right click on the empty part of the list; entries handle (and prevent) theirs first. */
  const handleFolderContextMenu = (event: React.MouseEvent) => {
    if (event.defaultPrevented || loading || error || actionBusy || !ready) return;
    setContextMenu(null);
    openFolderMenuAt(event, [{ label: "New folder", icon: <HiOutlineFolderPlus />, onSelect: openNewFolder }]);
  };

  // Previewable files of the current folder, in display order, so the viewer can browse them with ←/→.
  const previewableEntries = useMemo<MediaItem[]>(() => sortedEntries
    .filter((entry) => !entry.isDirectory && canPreview(entry.name, "files"))
    .map((entry) => ({ source: "files", path: entry.path, name: entry.name, size: entry.size })), [sortedEntries]);

  const openInViewer = (entry: ServerFileEntry): boolean => {
    // Annotated maps open where they are drawn.
    if (isMapFile(entry.name) && isAppEnabled("globe")) {
      goTo(`/globe?map=${encodeURIComponent(entry.path)}`);
      return true;
    }
    const index = previewableEntries.findIndex((item) => item.path === entry.path);
    if (index < 0) return false;
    mediaViewer.open(previewableEntries, index, { onChange: () => void refresh() });
    return true;
  };

  const handleOpen = (entry: ServerFileEntry) => {
    if (entry.isDirectory) {
      navigate(normalizePath(entry.path));
      return;
    }
    setSelectedPaths([entry.path]);
    if (!openInViewer(entry)) setShowDetails(true);
  };

  const handleDownload = (paths: string[]) => {
    if (paths.length === 0) return;
    void runAction(async () => {
      if (paths.length === 1) {
        await downloadServerEntry(paths[0]);
      } else {
        await downloadServerEntriesArchive(paths, `download-${Date.now()}`);
      }
    }, `${paths.length} item(s) downloaded`);
  };

  /** Selected symbolic links pointing to a file (the delete dialog can remove those originals too). */
  const modalLinks = modalPaths.map((item) => entriesByPath.get(item)).filter((entry): entry is ServerFileEntry => !!entry?.linkTarget && !entry.isDirectory);
  const deletedLabel = (count: number, originals: number) =>
    `${count} item(s) deleted${originals ? `, with ${originals} original file(s)` : ""}`;

  const submitDelete = () => {
    if (modalPaths.length === 0) return;
    void runAction(async () => {
      const options = { originals: deleteOriginals && modalLinks.length > 0 };
      if (modalPaths.length === 1) {
        await deleteServerEntry(modalPaths[0], options);
      } else {
        await deleteServerEntries(modalPaths, options);
      }
      clearSelection();
    }, deletedLabel(modalPaths.length, deleteOriginals ? modalLinks.length : 0));
  };

  const submitNewFolder = () => {
    const name = newFolderName.trim();
    if (!name || name.includes("/") || name === "." || name === "..") return;
    void runAction(async () => {
      await createServerDirectory(`${currentPath.replace(/\/+$/, "")}/${name}`);
      setNewFolderName("");
    }, "Folder created");
  };

  const submitRename = () => {
    if (modalPaths.length !== 1 || !renameValue.trim()) return;
    const current = entriesByPath.get(modalPaths[0]);
    if (current && current.name === renameValue.trim()) {
      setModalState("none");
      return;
    }

    void runAction(async () => {
      await renameServerEntry(modalPaths[0], renameValue.trim());
    }, "Item renamed");
  };

  const submitPermissions = () => {
    if (!/^[0-7]{3,4}$/.test(permissionsValue.trim())) {
      showToast({
        type: "warning",
        title: "Invalid permissions",
        subtitle: "Use octal format, e.g. 644 or 755",
      });
      return;
    }

    void runAction(async () => {
      if (modalPaths.length === 1) {
        await setServerEntryPermissions(modalPaths[0], permissionsValue.trim());
      } else {
        await setServerEntriesPermissions(modalPaths, permissionsValue.trim());
      }
    }, "Permissions updated");
  };

  const submitCompress = () => {
    if (modalPaths.length === 0) return;
    void runAction(async () => {
      await compressServerEntries(modalPaths, compressName.trim());
    }, "Archive created");
  };

  // Spaces of Files, switched from the picker of the top bar: Assets and the servers added in Sources.
  const reloadSpaces = useCallback(() => {
    void getFileSpaces().then((loaded) => setSpaces([{ path: loaded.assets, name: "Assets" }, ...loaded.sources]), () => undefined);
  }, []);
  const canAddSource = canSet("sources");
  const spacePicker = useMemo((): FilePickerProps | undefined => !spaces ? undefined : {
    label: "Locations", placeholder: "Assets", onOpen: reloadSpaces,
    sections: [
      { id: "assets", label: "Assets", icon: <HiOutlineCube /> },
      { id: "sources", label: "Sources", icon: <HiOutlineServerStack /> },
    ],
    items: spaces.map(({ path, name, protocol }) => protocol
      ? { id: path, name, section: "sources", icon: <HiOutlineServerStack />, color: "#67e8f9", detail: protocol.toUpperCase(), keywords: `${protocol} server remote` }
      : { id: path, name, section: "assets", icon: <HiOutlineCube />, color: "#a78bfa", detail: "3D models, images, tables and media used by the apps" }),
    selected: base ? [base] : [],
    onSelect: (id) => { if (id !== base) navigate(id); },
    ...(canAddSource ? { actions: [{ label: "Add an FTP or SFTP server", icon: <HiOutlinePlus />, onSelect: () => goTo("/sources?add=sftp") }] } : {}),
  }, [spaces, base, reloadSpaces, canAddSource, goTo]);
  useAppHeader(useMemo(() => ({ picker: spacePicker }), [spacePicker]));

  // Uploads: the Upload button, Ctrl/⌘+U, or files dropped on the list; into the folder shown.
  const uploadInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const uploadFiles = async (files: File[]) => {
    if (!files.length || uploading || !ready) return;
    setUploading(true);
    try {
      const created = await uploadServerFiles(currentPath, files);
      await refresh();
      setSelectedPaths(created);
      const renamed = created.filter((item, index) => item.split("/").pop() !== files[index]?.name).length;
      showToast({ type: "success", title: `${created.length} file${created.length > 1 ? "s" : ""} uploaded`,
        subtitle: renamed ? `${renamed} renamed: a file with the same name was already there.` : undefined, duration: 3500 });
    } catch (err) {
      showToast({ type: "error", title: "Upload failed", subtitle: err instanceof Error ? err.message : "Unknown error", duration: 5000 });
    } finally {
      setUploading(false);
      if (uploadInput.current) uploadInput.current.value = "";
    }
  };
  const hasFiles = (event: React.DragEvent) => Array.from(event.dataTransfer.types).includes("Files");
  const dropHandlers = {
    onDragEnter: (event: React.DragEvent) => { if (!hasFiles(event)) return; event.preventDefault(); dragDepth.current++; setDragging(true); },
    onDragOver: (event: React.DragEvent) => { if (!hasFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = "copy"; },
    onDragLeave: (event: React.DragEvent) => { if (!hasFiles(event)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); },
    onDrop: (event: React.DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      void uploadFiles(Array.from(event.dataTransfer.files));
    },
  };
  /** Copies the signed link an app (or an <img>) loads an asset from. */
  const copyAssetLink = async (filePath: string) => {
    try {
      const relative = filePath.slice((assetsPath ?? "").length + 1);
      const { assets } = await fetchAssets();
      const asset = assets.find((item) => item.path === relative);
      if (!asset) throw new Error("Only files of Assets (not model parts such as .bin, nor hidden files) have a link.");
      const href = new URL(assetHref(asset), window.location.origin).toString();
      await navigator.clipboard.writeText(href);
      showToast({ type: "success", title: "Asset link copied", subtitle: asset.path, duration: 3000 });
    } catch (err) {
      showToast({ type: "error", title: "No link for this file", subtitle: err instanceof Error ? err.message : "Unknown error", duration: 5000 });
    }
  };

  const handleShortcut = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "u"
      && !event.repeat && modalState === "none" && !remoteDialog && ready) {
      event.preventDefault();
      uploadInput.current?.click();
      return;
    }
    if (event.defaultPrevented || event.repeat || event.nativeEvent.isComposing ||
      event.ctrlKey || event.metaKey || event.altKey || actionBusy || loading || modalState !== "none" || remoteDialog) return;

    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable ||
      target.closest('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [role="textbox"], [role="dialog"], [role="alertdialog"]'))) return;
    if (selectedActionPaths.length === 0) return;

    switch (event.key.toLowerCase()) {
      case "d":
        handleDownload(selectedActionPaths);
        break;
      case "delete":
        openModal("confirm-delete", selectedActionPaths);
        break;
      case "r":
        if (selectedActionPaths.length !== 1) return;
        openModal("rename", selectedActionPaths);
        break;
      case "c":
        openModal("compress", selectedActionPaths);
        break;
      case "p":
        openModal("permissions", selectedActionPaths);
        break;
      case "escape":
        clearSelection();
        setContextMenu(null);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const navigationButtonClass = "border-transparent text-neutral-400 enabled:hover:bg-white/10 enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60";
  const allSelected = sortedEntries.length > 0 && sortedEntries.every((entry) => selectedPaths.includes(entry.path));
  const selectedEntries = entries.filter((entry) => selectedPaths.includes(entry.path));
  const selectedSize = selectedEntries.reduce((total, entry) => total + (entry.isDirectory ? 0 : entry.size), 0);

  return (
    <div onKeyDown={handleShortcut} className="flex h-full min-h-0 w-full min-w-0 flex-col bg-black text-sm text-neutral-200 [&_button:focus-visible]:outline [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-white/60">
      <ToastContainer toasts={toasts} onRemove={removeToast} />

      <AppToolbar title="Files" className="pt-1.5">
        <SearchBar label="Filter this folder" className="min-w-40 flex-1"
          placeholder="Filter this folder..." value={filter}
          onChange={(event) => { setFilter(event.target.value); clearSelection(); }} />
        <div role="group" aria-label="Directory navigation" className="flex shrink-0 items-center gap-1">
        <IconButton
          icon={<HiOutlineArrowLeft />}
          className={navigationButtonClass}
          onClick={() => { setFilter(""); setNav((prev) => ({ ...prev, index: prev.index - 1 })); }}
          disabled={!canGoBack}
          title="Back"
          aria-label="Back"
        />
        <IconButton
          icon={<HiOutlineArrowRight />}
          className={navigationButtonClass}
          onClick={() => { setFilter(""); setNav((prev) => ({ ...prev, index: prev.index + 1 })); }}
          disabled={!canGoForward}
          title="Forward"
          aria-label="Forward"
        />
        <IconButton
          icon={<HiOutlineArrowUp />}
          className={navigationButtonClass}
          onClick={() => {
            if (canGoUp) navigate(getParentPath(currentPath));
          }}
          disabled={!canGoUp}
          title="Parent directory"
          aria-label="Parent directory"
        />
        </div>

        <div
          className={`relative flex min-w-24 flex-[2_1_12rem] cursor-text items-center rounded-md border px-2 py-1.5 transition-colors ${
            pathBarError
              ? "border-red-500/60 bg-red-950/40"
              : pathBarEditing
              ? "border-white/40 bg-white/5"
              : "border-white/15 bg-white/5 hover:border-neutral-600"
          }`}
          onClick={!pathBarEditing ? activatePathBar : undefined}
        >
          {pathBarEditing ? (
            <>
              <span className="mr-1.5 max-w-32 shrink-0 truncate text-xs text-neutral-400">{space?.name}</span>
              <input
                ref={pathInputRef}
                aria-label="Directory path"
                aria-invalid={pathBarError}
                className="min-w-0 flex-1 bg-transparent text-xs text-neutral-100 outline-none"
                value={pathBarValue}
                onChange={(e) => {
                  setPathBarValue(e.target.value);
                  setPathBarError(false);
                  setSuggestionIdx(-1);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSuggestionIdx((i) => Math.min(i + 1, suggestions.length - 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSuggestionIdx((i) => Math.max(i - 1, -1));
                  } else if (e.key === "Tab") {
                    e.preventDefault();
                    const pick = suggestions[suggestionIdx >= 0 ? suggestionIdx : 0];
                    if (pick) acceptSuggestion(pick.path);
                  } else if (e.key === "Enter") {
                    const pick = suggestionIdx >= 0 ? suggestions[suggestionIdx] : null;
                    if (pick) {
                      void navigateToSuggestion(pick.path);
                    } else {
                      void commitPathBar();
                    }
                  } else if (e.key === "Escape") {
                    if (suggestions.length > 0) {
                      setSuggestions([]);
                      setSuggestionIdx(-1);
                    } else {
                      cancelPathBar();
                    }
                  }
                }}
                onBlur={handlePathBarBlur}
                spellCheck={false}
                autoFocus
              />
              {pathBarError && <span className="ml-2 shrink-0 text-xs text-red-400">Path not found</span>}
              {suggestions.length > 0 && (
                <div className="absolute left-0 top-full z-50 mt-0.5 w-full overflow-hidden rounded border border-white/15 bg-black shadow-xl shadow-black/60">
                  <ScrollArea label="Folder suggestions" className="max-h-56" focusable={false}>
                  {suggestions.map((s, i) => (
                    <button
                      key={s.path}
                      ref={i === suggestionIdx ? revealInScrollArea : undefined}
                      className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-xs transition-colors ${
                        i === suggestionIdx
                          ? "bg-white/10 text-neutral-100"
                          : "text-neutral-400 hover:bg-white/5 hover:text-neutral-200"
                      }`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        acceptSuggestion(s.path);
                      }}
                      onDoubleClick={() => {
                        void navigateToSuggestion(s.path);
                      }}
                    >
                      <FaFolder className="shrink-0 text-white/50" />
                      <span className="flex-1 truncate font-mono">{s.name}</span>
                      <span className="shrink-0 text-[10px] text-neutral-400">open</span>
                    </button>
                  ))}
                  </ScrollArea>
                </div>
              )}
            </>
          ) : (
            <ScrollArea label="Current folder" scrollRef={breadcrumbsRef} inertia={false} hideScrollbar focusable={false}
              className="min-w-0 flex-1" contentClassName="flex items-center text-xs">
              {breadcrumbs.map((crumb, i) => (
                <span key={crumb.path} className="flex shrink-0 items-center">
                  {i > 0 && <HiChevronRight className="h-3 w-3 text-neutral-400" />}
                  <button
                    className="rounded px-1 py-0.5 text-neutral-300 hover:bg-white/10 hover:text-white"
                    aria-current={i === breadcrumbs.length - 1 ? "page" : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(crumb.path);
                    }}
                  >
                    {crumb.label}
                  </button>
                </span>
              ))}
            </ScrollArea>
          )}
        </div>

        <Button size="sm" variant="secondary" disabled={loading || actionBusy || !ready}
          title="New folder here" onClick={openNewFolder}>
          <HiOutlineFolderPlus aria-hidden="true" className="h-4 w-4" /> New folder</Button>

        <input ref={uploadInput} type="file" multiple hidden aria-hidden="true" tabIndex={-1}
          onChange={(event) => void uploadFiles(Array.from(event.target.files ?? []))} />
        <Button size="sm" variant="secondary" disabled={loading || actionBusy || uploading || !ready} loading={uploading}
          title="Upload files into this folder (Ctrl+U), or drop them on the list" aria-keyshortcuts="Control+U Meta+U"
          onClick={() => uploadInput.current?.click()}><HiOutlineArrowUpTray aria-hidden="true" className="h-4 w-4" /> Upload</Button>

        <Button size="sm" variant="secondary" disabled={loading || actionBusy || !ready}
          onClick={() => setRemoteDialog({})}><HiOutlineArrowDownTray aria-hidden="true" className="h-4 w-4" /> Remote file</Button>

        <label className="flex shrink-0 items-center gap-2 text-xs text-neutral-400">
          <span className="sr-only">Sort</span>
          <select
            aria-label="Sort files"
            value={sortMode}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "name" || value === "updated" || value === "size" || value === "type") setSortMode(value);
            }}
            className="rounded-md border border-white/15 bg-black px-2 py-2 text-xs text-neutral-200 focus-visible:outline focus-visible:outline-white/60"
          >
            <option value="name">Name A-Z</option>
            <option value="updated">Newest first</option>
            <option value="size">Largest first</option>
            <option value="type">Type</option>
          </select>
        </label>
        <label className="flex shrink-0 items-center gap-2 text-xs text-neutral-400">
          <span className="sr-only">Type</span>
          <select
            aria-label="Show files of type"
            value={kindFilter}
            onChange={(event) => setKindFilter(event.target.value as AssetKind | "all")}
            className={`rounded-md border bg-black px-2 py-2 text-xs focus-visible:outline focus-visible:outline-white/60 ${kindFilter === "all" ? "border-white/15 text-neutral-200" : "border-violet-300/50 text-violet-100"}`}
          >
            <option value="all">All types</option>
            {KIND_ORDER.map((kind) => <option key={kind} value={kind}>{ASSET_KIND_LABELS[kind]}</option>)}
          </select>
        </label>

        <div className="flex shrink-0 items-center gap-1">
        <IconButton
          icon={<HiOutlineArrowPath className={loading ? "animate-spin motion-reduce:animate-none" : ""} />}
          className={navigationButtonClass}
          onClick={() => {
            void refresh();
          }}
          disabled={loading}
          title="Refresh"
          aria-label="Refresh"
        />

        <ViewModeControl value={viewMode} onChange={setViewMode} />
        <IconButton
          icon={<HiOutlineInformationCircle />}
          active={showDetails}
          activeClassName="border-white/30 bg-white/10 text-white"
          inactiveClassName="border-transparent text-neutral-400 hover:bg-white/10 hover:text-white"
          aria-label="Details"
          aria-expanded={showDetails}
          aria-controls="files-details"
          title="Toggle details"
          onClick={() => setShowDetails((value) => !value)}
        />
        </div>
      </AppToolbar>

      <Transition
        show={selectedCount > 0}
        as="div"
        className="grid shrink-0"
        enter="transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none"
        enterFrom="grid-rows-[0fr] opacity-0"
        enterTo="grid-rows-[1fr] opacity-100"
        leave="transition-[grid-template-rows,opacity] duration-200 ease-in motion-reduce:transition-none"
        leaveFrom="grid-rows-[1fr] opacity-100"
        leaveTo="grid-rows-[0fr] opacity-0"
        inert={selectedCount === 0}
      >
        <div className="min-h-0 overflow-hidden">
          <div role="region" aria-label="Selection actions" className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2.5 text-xs">
            <Button size="sm"
              disabled={actionBusy || selectedActionPaths.length === 0}
              onClick={() => handleDownload(selectedActionPaths)}
              title="Download (D)"
              aria-keyshortcuts="d"
            >
              <HiOutlineArrowDownTray aria-hidden="true" className="h-4 w-4" /> Download <ShortcutKey>D</ShortcutKey>
            </Button>
            <Button size="sm" variant="secondary"
              disabled={actionBusy || selectedActionPaths.length === 0}
              onClick={() => openModal("compress", selectedActionPaths)}
              title="Compress (C)"
              aria-keyshortcuts="c"
            >
              <HiOutlineArchiveBox aria-hidden="true" className="h-4 w-4" /> Compress <ShortcutKey>C</ShortcutKey>
            </Button>
            <Button size="sm" variant="secondary"
              disabled={actionBusy || selectedActionPaths.length !== 1}
              onClick={() => openModal("rename", selectedActionPaths)}
              title="Rename (R)"
              aria-keyshortcuts="r"
            >
              <HiOutlinePencilSquare aria-hidden="true" className="h-4 w-4" /> Rename <ShortcutKey>R</ShortcutKey>
            </Button>
            <Button size="sm" variant="secondary"
              disabled={actionBusy || selectedActionPaths.length === 0}
              onClick={() => openModal("permissions", selectedActionPaths)}
              title="Permissions (P)"
              aria-keyshortcuts="p"
            >
              <HiOutlineLockClosed aria-hidden="true" className="h-4 w-4" /> Permissions <ShortcutKey>P</ShortcutKey>
            </Button>
            <Button size="sm" variant="destructive"
              disabled={actionBusy || selectedActionPaths.length === 0}
              onClick={() => openModal("confirm-delete", selectedActionPaths)}
              title="Delete (Delete)"
              aria-keyshortcuts="Delete"
            >
              <HiOutlineTrash aria-hidden="true" className="h-4 w-4" /> Delete <ShortcutKey>Del</ShortcutKey>
            </Button>

            <div className="ml-auto flex items-center gap-2 text-neutral-400">
              <span role="status">{selectedCount} selected</span>
              <button className="underline hover:text-neutral-300" title="Clear selection (Escape)" aria-keyshortcuts="Escape" onClick={clearSelection}>
                clear
              </button>
            </div>
          </div>
        </div>
      </Transition>


      <div className="relative flex min-h-0 flex-1 overflow-hidden" {...dropHandlers}>
        {dragging && <div className="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-lg border-2 border-dashed border-white/40 bg-black/70 text-sm text-white">
          <HiOutlineArrowUpTray aria-hidden="true" className="mr-2 h-5 w-5" />Drop to upload into {shown(currentPath)}
        </div>}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden" aria-busy={loading} onContextMenu={handleFolderContextMenu}>
          {loading ? (
            <div role="status" aria-label="Loading folder" className="flex-1 space-y-1.5 overflow-hidden p-3">
              {Array.from({ length: 12 }, (_, index) => <Skeleton key={index} className="h-7 w-full" />)}
            </div>
          ) : error ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
              <p className="text-sm text-red-300">{space ? `Cannot open ${shown(currentPath)}.` : "Files cannot be opened."}</p>
              <p className="max-w-lg text-xs text-red-200/70">{error}</p>
              <div className="flex gap-2">
                {canGoBack && (
                  <button
                    className="rounded bg-white/5 px-3 py-1.5 text-xs hover:bg-white/10"
                    onClick={() => setNav((prev) => ({ ...prev, index: prev.index - 1 }))}
                  >
                    Go back
                  </button>
                )}
                <Button size="sm" variant="secondary" onClick={() => void refresh()}>Try again</Button>
                {space && currentPath !== space.path && <Button size="sm" variant="secondary" onClick={() => navigate(space.path)}>Open {space.name}</Button>}
                {!inAssets && assetsPath && <Button size="sm" variant="secondary" onClick={() => navigate(assetsPath)}>Open Assets</Button>}
                {!inAssets && canAddSource && <Button size="sm" variant="secondary" onClick={() => goTo("/sources")}>Sources</Button>}
              </div>
            </div>
          ) : filter.trim() && sortedEntries.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState
                icon={<HiOutlineMagnifyingGlass />}
                title="No matching items"
                description={`No visible names match "${filter.trim()}" in this folder.`}
                action={<Button variant="secondary" onClick={() => setFilter("")}>Clear filter</Button>}
              />
            </div>
          ) : sortedEntries.length === 0 && hiddenEntries.length === 0 ? (
            <div className="flex flex-1 items-center justify-center p-6">
              <EmptyState icon={<FaFolderOpen />} title="This folder is empty" description="Files and folders will appear here." />
            </div>
          ) : (
            <div className="flex flex-1 flex-col overflow-hidden">
              {sortedEntries.length === 0 && hiddenEntries.length > 0 ? (
                <div className="flex flex-1 items-center justify-center text-xs text-neutral-400">
                  No visible files.
                  <button
                    className="ml-1 text-neutral-400 underline-offset-2 hover:text-neutral-200 hover:underline"
                    onClick={toggleShowHidden}
                  >
                    Show {hiddenEntries.length} hidden
                  </button>
                </div>
              ) : viewMode === "list" ? (
                // The bottom padding keeps an empty area to right-click, even in a long folder.
                <ScrollArea label="Files" inertia={false} className="min-h-0 flex-1" contentClassName="pb-12">
                  <table aria-label="Files and folders" className="w-full text-xs">
                    <thead className="sticky top-0 z-10 border-b border-white/10 bg-black text-left text-neutral-400">
                      <tr>
                        <th className="w-10 px-2 py-2 font-medium">
                          <input
                            type="checkbox"
                            aria-label="Select all visible items"
                            className="h-4 w-4 cursor-pointer accent-white focus-visible:outline focus-visible:outline-white"
                            ref={(input) => { if (input) input.indeterminate = selectedCount > 0 && !allSelected; }}
                            checked={allSelected}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedPaths(sortedEntries.map((entry) => entry.path));
                              } else {
                                clearSelection();
                              }
                            }}
                          />
                        </th>
                        <th className="px-4 py-2 font-medium">Name</th>
                        <th className="w-20 px-4 py-2 font-medium">Type</th>
                        <th className="w-24 px-4 py-2 font-medium">Size</th>
                        <th className="w-40 px-4 py-2 font-medium">Modified</th>
                        <th className="w-28 px-4 py-2 font-medium">Permissions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {hiddenEntries.length > 0 && (
                        <tr className="border-b border-white/5 bg-black">
                          <td colSpan={6} className="px-4 py-1.5">
                            <span className="text-neutral-400">
                              {showHidden
                                ? `${hiddenEntries.length} hidden file${hiddenEntries.length !== 1 ? "s" : ""} visible -`
                                : `${hiddenEntries.length} hidden file${hiddenEntries.length !== 1 ? "s" : ""} -`}
                            </span>{" "}
                            <button
                              className="text-neutral-400 underline-offset-2 hover:text-neutral-300 hover:underline"
                              onClick={toggleShowHidden}
                            >
                              {showHidden ? "hide" : "show"}
                            </button>
                          </td>
                        </tr>
                      )}

                      {sortedEntries.map((entry) => (
                        <tr
                          key={entry.path}
                          tabIndex={-1}
                          className={`cursor-pointer border-b border-white/5 transition-colors ${
                            selectedPaths.includes(entry.path)
                              ? "bg-white/10 text-white"
                              : "text-neutral-200 hover:bg-white/5"
                          }`}
                          onContextMenu={(e) => handleContextMenu(e, entry.path)}
                          onMouseDown={(e) => startDragSelect(entry.path, e)}
                          onMouseEnter={() => continueDragSelect(entry.path)}
                          onClick={(e) => handleEntryClick(e, entry.path)}
                          onDoubleClick={() => handleOpen(entry)}
                        >
                          <td className={`px-2 py-3 ${selectedPaths.includes(entry.path) ? "shadow-[inset_2px_0_0_white]" : ""}`} onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              aria-label={`Select ${entry.name}`}
                              className="h-4 w-4 cursor-pointer accent-white focus-visible:outline focus-visible:outline-white"
                              checked={selectedPaths.includes(entry.path)}
                              onChange={(e) => toggleEntrySelection(entry.path, e.target.checked)}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex min-w-0 items-center gap-2">
                              {entry.isDirectory ? (
                                <FaFolder className="shrink-0 text-white/70" />
                              ) : (
                                <FaFile className="shrink-0 text-white/50" />
                              )}
                              <button
                                className="truncate text-left hover:underline"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpen(entry);
                                }}
                              >
                                {entry.name}
                              </button>
                              {entry.linkTarget && (
                                <HiOutlineLink className="shrink-0 text-white/40" title={`Link to ${entry.linkTarget}`} aria-label={`Link to ${entry.linkTarget}`} />
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-1.5 text-neutral-400">{entry.isDirectory ? "Folder" : "File"}</td>
                          <td className="px-4 py-1.5 text-neutral-400">{formatSize(entry.size, entry.isDirectory)}</td>
                          <td className="px-4 py-1.5 text-neutral-400">{formatDate(entry.modified)}</td>
                          <td className="px-4 py-1.5 font-mono text-neutral-400">{entry.permissions}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollArea>
              ) : (
                <div className="flex flex-1 flex-col overflow-hidden">
                  {hiddenEntries.length > 0 && (
                    <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-1.5 text-xs">
                      <span className="italic text-neutral-400">
                        {hiddenEntries.length} hidden file{hiddenEntries.length !== 1 ? "s" : ""}
                        {showHidden ? " visible" : ""} -
                      </span>
                      <button
                        className="text-neutral-400 underline-offset-2 hover:text-neutral-300 hover:underline"
                        onClick={toggleShowHidden}
                      >
                        {showHidden ? "hide" : "show"}
                      </button>
                    </div>
                  )}

                  <ScrollArea label="Files" inertia={false} className="min-h-0 flex-1" contentClassName="p-4">
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] items-start gap-x-4 gap-y-2">
                      {sortedEntries.map((entry) => (
                        <div
                          key={entry.path}
                          className="group relative text-center"
                          onContextMenu={(e) => handleContextMenu(e, entry.path)}
                          onMouseDown={(e) => startDragSelect(entry.path, e)}
                          onMouseEnter={() => continueDragSelect(entry.path)}
                          onDoubleClick={() => handleOpen(entry)}
                        >
                          <input
                            className="absolute left-2 top-2 z-10 h-4 w-4 cursor-pointer accent-white opacity-0 transition-opacity checked:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:outline focus-visible:outline-white motion-reduce:transition-none [@media(hover:none)]:opacity-100"
                            type="checkbox"
                            aria-label={`Select ${entry.name}`}
                            checked={selectedPaths.includes(entry.path)}
                            onChange={(e) => {
                              e.stopPropagation();
                              toggleEntrySelection(entry.path, e.target.checked);
                            }}
                            onClick={(e) => e.stopPropagation()}
                          />

                          <button
                            className="flex w-full flex-col items-center gap-1.5 rounded-lg px-2 py-2"
                            onClick={(event) => handleEntryClick(event, entry.path)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter") {
                                event.preventDefault();
                                handleOpen(entry);
                              }
                            }}
                            title={entry.name}
                          >
                            <span className={`flex h-16 w-16 items-center justify-center rounded-xl transition-colors ${
                              selectedPaths.includes(entry.path) ? "bg-white/10" : "group-hover:bg-white/5"
                            }`}>
                              {entry.isDirectory ? (
                                <FaFolder className="h-10 w-10 text-white/80" />
                              ) : (
                                <FaFile className="h-10 w-10 text-white/50" />
                              )}
                            </span>
                            <span className={`line-clamp-2 max-w-full break-all rounded px-1 text-xs leading-4 ${
                              selectedPaths.includes(entry.path) ? "bg-white text-black" : "text-neutral-200"
                            }`}>{entry.linkTarget && <HiOutlineLink className="mr-0.5 inline h-3 w-3 align-[-1px] opacity-60" title={`Link to ${entry.linkTarget}`} />}{entry.name}</span>
                            {!entry.isDirectory && <span className="text-[11px] text-neutral-400">{formatSize(entry.size, false)}</span>}
                          </button>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </div>
              )}
            </div>
          )}
        </div>

        {showDetails && <aside id="files-details" aria-label="Selection details" className="flex w-72 max-w-[50%] shrink-0 flex-col border-l border-white/10 bg-black">
          <ScrollArea label="Selection details" inertia={false} className="min-h-0 flex-1">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
            <h2 className="text-xs font-semibold text-white">Details</h2>
            <IconButton icon={<HiOutlineXMark />} className={navigationButtonClass} aria-label="Close details" onClick={() => setShowDetails(false)} />
          </div>

          {selectedCount > 1 ? (
            <div className="space-y-4 p-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/15 bg-white/5">
                <HiOutlineSquares2X2 className="h-6 w-6 text-white/70" />
              </div>
              <p className="text-sm font-semibold text-white">{selectedCount} items selected</p>
              <p className="text-xs text-neutral-400">{selectedEntries.filter((entry) => entry.isDirectory).length} folders / {selectedEntries.filter((entry) => !entry.isDirectory).length} files</p>
              <p className="text-xs text-neutral-400">Combined file size: <span className="text-white">{formatSize(selectedSize, false)}</span></p>
            </div>
          ) : selectedCount === 1 && selectedEntry ? (
            <div className="p-4">
              <div className="mb-4 flex flex-col items-center gap-2 pt-2">
                {selectedEntry.isDirectory ? (
                  <FaFolderOpen className="h-12 w-12 text-white/70" />
                ) : (
                  <FaFile className="h-12 w-12 text-white/50" />
                )}
                <p className="max-w-full break-all text-center text-xs font-semibold text-neutral-100">{selectedEntry.name}</p>
              </div>

              <div className="space-y-3">
                {(
                  [
                    ["Type", selectedEntry.isDirectory ? "Folder" : "File"],
                    ["Path", shown(selectedEntry.path)],
                    ["Size", formatSize(selectedEntry.size, selectedEntry.isDirectory)],
                    ["Modified", formatDate(selectedEntry.modified)],
                    ["Permissions", selectedEntry.permissions],
                  ] as [string, string][]
                ).map(([label, value]) => (
                  <div key={label}>
                    <p className="text-[10px] uppercase tracking-wider text-neutral-400">{label}</p>
                    <p className="mt-0.5 break-all font-mono text-xs text-neutral-300">{value}</p>
                  </div>
                ))}
              </div>

              {selectedEntry.remote && <div className="mt-4 space-y-2 border-t border-white/10 pt-3 text-xs">
                <p className="font-semibold text-white">Remote file</p>
                <p className="break-all text-neutral-400">{selectedEntry.remote.url}</p>
                <p className="text-neutral-400">{selectedEntry.remote.refreshSeconds === null ? 'Download once'
                  : `Replaced every ${selectedEntry.remote.refreshSeconds / 60} minute(s)`}</p>
                <p className="text-neutral-400">Last download: {formatDate(selectedEntry.remote.lastDownloadedAt)}</p>
                {selectedEntry.remote.lastError && <p role="alert" className="text-red-300">{selectedEntry.remote.lastError}</p>}
                <Button size="sm" variant="secondary" disabled={actionBusy}
                  onClick={() => setRemoteDialog({ entry: selectedEntry })}>Remote settings</Button>
              </div>}

              {!selectedEntry.isDirectory && selectedCount === 1 && (
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <p className="text-[10px] uppercase tracking-wider text-neutral-400">Preview (max {previewLimitMb} MB)</p>
                    {canPreview(selectedEntry.name, "files") && (
                      <Button size="sm" variant="secondary" onClick={() => openInViewer(selectedEntry)}>Open</Button>
                    )}
                  </div>
                  <ScrollArea label="File preview" inertia={false} className="max-h-[22rem] rounded border border-white/15 bg-black" contentClassName="p-2">
                    {previewLoading ? (
                      <p className="text-xs text-neutral-400">Loading...</p>
                    ) : previewError ? (
                      <p className="text-xs text-red-300">{previewError}</p>
                    ) : previewKind === "text" ? (
                      <pre className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-neutral-400">{previewText}</pre>
                    ) : previewKind === "image" && previewUrl ? (
                      <img src={previewUrl} alt={selectedEntry.name} className="h-auto max-w-full rounded" />
                    ) : previewKind === "pdf" && previewUrl ? (
                      <iframe title="PDF preview" src={previewUrl} className="h-80 w-full rounded border border-white/10" />
                    ) : previewKind === "too-large" ? (
                      <p className="text-xs text-neutral-400">File exceeds preview limit.</p>
                    ) : previewKind === "unsupported" ? (
                      <p className="text-xs text-neutral-400">Preview not supported for this file type.</p>
                    ) : (
                      <p className="text-xs text-neutral-400">Loading...</p>
                    )}
                  </ScrollArea>
                </div>
              )}
            </div>
          ) : (
            <div className="p-4">
              <EmptyState icon={<HiOutlineInformationCircle />} title="Nothing selected" description="Select a file or folder to see its details and preview." />
            </div>
          )}
          </ScrollArea>
        </aside>}
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-black px-4 py-2 text-[11px] text-neutral-400">
        <span>
          {sortedEntries.length} item{sortedEntries.length !== 1 ? "s" : ""}
          {filter.trim() ? " matching" : ""}
        </span>
        <span className="hidden sm:inline">Double-click to open / Ctrl or Cmd to select multiple / Shift for a range</span>
      </div>

      {remoteDialog && <RemoteFileModal directory={currentPath} entry={remoteDialog.entry} shownPath={shown(remoteDialog.entry?.path ?? currentPath)} canRefresh={inAssets}
        onClose={() => setRemoteDialog(null)} onSaved={async () => {
          await refresh();
          showToast({ type: 'success', title: 'Remote file downloaded' });
        }} />}

      {folderMenu}
      {contextMenu && (
        <div
          className="fixed z-[110] min-w-44 overflow-hidden rounded-lg border border-white/15 bg-black shadow-xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="border-b border-white/10 px-3 py-2 text-[10px] uppercase tracking-wider text-neutral-400">
            Quick actions ({selectedActionPaths.length})
          </div>
          <button
            className="block w-full px-3 py-2 text-left text-xs text-neutral-200 transition hover:bg-white/5"
            onClick={() => {
              setContextMenu(null);
              handleDownload(selectedActionPaths);
            }}
          >
            Download
          </button>
          <button
            className="block w-full px-3 py-2 text-left text-xs text-neutral-200 transition hover:bg-white/5"
            onClick={() => openModal("compress", selectedActionPaths)}
          >
            Compress
          </button>
          <button
            className="block w-full px-3 py-2 text-left text-xs text-neutral-200 transition hover:bg-white/5 disabled:opacity-50"
            disabled={selectedActionPaths.length !== 1}
            onClick={() => openModal("rename", selectedActionPaths)}
          >
            Rename
          </button>
          {inAssets && <button
            className="block w-full px-3 py-2 text-left text-xs text-violet-200 transition hover:bg-white/5 disabled:opacity-50"
            disabled={selectedActionPaths.length !== 1 || entriesByPath.get(selectedActionPaths[0])?.isDirectory !== false}
            onClick={() => { setContextMenu(null); void copyAssetLink(selectedActionPaths[0]); }}
          >
            Copy asset link
          </button>}
          {inAssets && active?.serverAccess && (() => {
            const entry = selectedActionPaths.length === 1 ? entriesByPath.get(selectedActionPaths[0]) : undefined;
            const kind = entry && !entry.isDirectory ? assetKindOf(entry.name) : null;
            if (kind !== "model" && kind !== "image") return null;
            return <button
              className="block w-full px-3 py-2 text-left text-xs text-violet-200 transition hover:bg-white/5"
              onClick={() => {
                setContextMenu(null);
                const relative = entry!.path.slice((assetsPath ?? "").length + 1);
                setBindingAsset({ path: relative, kind });
              }}
            >
              Join to data…
            </button>;
          })()}
          <button
            className="block w-full px-3 py-2 text-left text-xs text-neutral-200 transition hover:bg-white/5"
            onClick={() => openModal("permissions", selectedActionPaths)}
          >
            Permissions
          </button>
          <button
            className="block w-full px-3 py-2 text-left text-xs text-red-300 transition hover:bg-red-500/10"
            onClick={() => openModal("confirm-delete", selectedActionPaths)}
          >
            Delete
          </button>
        </div>
      )}

      {modalState === "confirm-delete" && (
        <ActionModal
          title="Delete selection"
          subtitle={`You are about to delete ${modalPaths.length} item(s). This cannot be undone.`}
          onClose={() => setModalState("none")}
          onSubmit={submitDelete}
          submitLabel={deleteOriginals && modalLinks.length ? "Delete with originals" : "Delete"}
          submitDisabled={modalPaths.length === 0}
          busy={actionBusy}
          danger
        >
          {modalLinks.length > 0 && (
            <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-neutral-300">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-red-500" checked={deleteOriginals}
                onChange={(event) => setDeleteOriginals(event.target.checked)} />
              <span>
                Also delete the original files
                <span className="mt-0.5 block text-neutral-500">
                  {modalLinks.length} of these {modalLinks.length === 1 ? "is a link" : "are links"} (e.g. collected by a graph).
                  Without this, only the {modalLinks.length === 1 ? "link is" : "links are"} removed and the originals stay in place.
                </span>
              </span>
            </label>
          )}
        </ActionModal>
      )}

      {modalState === "mkdir" && (
        <ActionModal
          title="New folder"
          subtitle={`Created in ${shown(currentPath)}.`}
          onClose={() => setModalState("none")}
          onSubmit={submitNewFolder}
          submitLabel="Create"
          submitDisabled={!newFolderName.trim() || newFolderName.includes("/") || newFolderName.trim() === "." || newFolderName.trim() === ".."}
          busy={actionBusy}
        >
          <div>
            <label htmlFor="files-new-folder" className="mb-1 block text-xs text-neutral-400">Name</label>
            <Input id="files-new-folder" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} autoFocus />
          </div>
        </ActionModal>
      )}

      {bindingAsset && <AssetBindingsDialog asset={bindingAsset.path} kind={bindingAsset.kind} onClose={() => setBindingAsset(null)}
        onChanged={(message) => showToast({ type: "success", title: message, duration: 2500 })} />}

      {modalState === "rename" && (
        <ActionModal
          title="Rename item"
          subtitle="Provide a new name for the selected item."
          onClose={() => setModalState("none")}
          onSubmit={submitRename}
          submitLabel="Save"
          submitDisabled={!renameValue.trim() || modalPaths.length !== 1}
          busy={actionBusy}
        >
          <div>
            <label htmlFor="files-rename" className="mb-1 block text-xs text-neutral-400">New name</label>
            <Input
              id="files-rename"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              autoFocus
            />
          </div>
        </ActionModal>
      )}

      {modalState === "permissions" && (
        <ActionModal
          title="Update permissions"
          subtitle={`Apply octal permissions to ${modalPaths.length} item(s).`}
          onClose={() => setModalState("none")}
          onSubmit={submitPermissions}
          submitLabel="Apply"
          submitDisabled={!permissionsValue.trim()}
          busy={actionBusy}
        >
          <div>
            <label htmlFor="files-permissions" className="mb-1 block text-xs text-neutral-400">Permissions (octal)</label>
            <Input
              id="files-permissions"
              value={permissionsValue}
              onChange={(e) => setPermissionsValue(e.target.value)}
              placeholder="755"
              autoFocus
            />
            <p className="mt-1 text-[11px] text-neutral-400">Examples: 644, 755, 775</p>
          </div>
        </ActionModal>
      )}

      {modalState === "compress" && (
        <ActionModal
          title="Create archive"
          subtitle={`Compress ${modalPaths.length} item(s) into a .tar.gz archive.`}
          onClose={() => setModalState("none")}
          onSubmit={submitCompress}
          submitLabel="Create"
          submitDisabled={modalPaths.length === 0}
          busy={actionBusy}
        >
          <div>
            <label htmlFor="files-archive" className="mb-1 block text-xs text-neutral-400">Archive name</label>
            <Input
              id="files-archive"
              value={compressName}
              onChange={(e) => setCompressName(e.target.value)}
              placeholder="archive-name"
              autoFocus
            />
          </div>
        </ActionModal>
      )}
    </div>
  );
}
