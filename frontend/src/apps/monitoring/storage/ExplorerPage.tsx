import { useEffect, useMemo, useRef, useState } from "react";
import SmoothScrollbar from "smooth-scrollbar";
import { HiOutlineArrowPath, HiOutlineArrowUturnUp, HiOutlineDocument, HiOutlineFolder, HiOutlineMagnifyingGlass, HiOutlineTrash } from "react-icons/hi2";
import Alert from "../../../ui/Alert";
import Button from "../../../ui/Button";
import EmptyState from "../../../ui/EmptyState";
import ScrollArea from "../../../ui/ScrollArea";
import type { FolderTree, StorageVolumes } from "../../../api/monitoring";
import { formatBytes } from "../format";
import Treemap, { TreemapSkeleton } from "../Treemap";
import { canPreview, useMediaViewer, type MediaItem } from "../../../components/MediaViewer/context";
import { OTHER_COLOR, TREEMAP_LEAVE_MS } from "../treemap-layout";
import { treemapItemsFor, type DeleteTarget } from "./model";
import { Breadcrumbs, DeleteFileButton, SubpageHeader } from "./shared";
import SelectionToolbar, { GoToMenu } from "./SelectionToolbar";
import { useToaster } from "../../../ui/toaster-context";

/** Time the old tiles get to leave before the next folder's tiles come in, even when the answer is cached. */
const LEAVE_MS = TREEMAP_LEAVE_MS;

const LOADING_TOAST = "storage-explorer-measuring";

function ProgressLine() {
  return (
    <span aria-hidden="true" className="absolute inset-x-0 top-0 z-30 h-0.5 overflow-hidden rounded-t-lg">
      <span className="treemap-progress block h-full w-1/3 bg-gradient-to-r from-transparent via-white/70 to-transparent" />
    </span>
  );
}

function ListSkeleton() {
  return (
    <ul aria-hidden="true" className="divide-y divide-white/5">
      {Array.from({ length: 9 }, (_, index) => (
        <li key={index} className="flex items-center gap-2.5 px-3 py-2.5">
          <span className="treemap-shimmer h-2.5 w-2.5 rounded-sm bg-white/10" style={{ ["--tile-delay" as string]: `${index * 80}ms` }} />
          <span className="treemap-shimmer h-2 flex-1 rounded bg-white/[0.07]" style={{ ["--tile-delay" as string]: `${index * 80}ms`, maxWidth: `${70 - index * 5}%` }} />
          <span className="treemap-shimmer ml-auto h-2 w-12 rounded bg-white/[0.07]" style={{ ["--tile-delay" as string]: `${index * 80}ms` }} />
        </li>
      ))}
    </ul>
  );
}

export default function ExplorerPage({ path, tree, loading, error, volumes, onBack, onNavigate, onRescan, indexCacheSize, clearingIndex, onClearIndex, onFindLarge, onDelete, notify }: {
  path: string;
  tree: FolderTree | undefined;
  loading: boolean;
  error: string;
  volumes: StorageVolumes | null;
  onBack: () => void;
  onNavigate: (path: string) => void;
  onRescan: () => void;
  indexCacheSize: number | null;
  clearingIndex: boolean;
  onClearIndex: () => void;
  onFindLarge: (path: string) => void;
  onDelete: (target: DeleteTarget) => void;
  notify: (tone: "success" | "danger", text: string) => void;
}) {
  // `shown` is the folder on screen; it lags behind `tree` while the old tiles play their exit.
  const [shown, setShown] = useState<FolderTree | undefined>(tree);
  const [leavingSince, setLeavingSince] = useState<number | null>(null);
  const leaving = leavingSince !== null;

  // Navigating away: start the exit wave right away, before the new folder is measured.
  useEffect(() => {
    if (shown && shown.path !== path && !leaving) setLeavingSince(Date.now());
  }, [path, shown, leaving]);

  // Swap in the new folder once it is measured and the exit has had its time.
  useEffect(() => {
    if (!tree) return;
    if (tree === shown) {
      if (leaving) setLeavingSince(null); // Came back to the folder still on screen.
      return;
    }
    if (!shown || !leaving) {
      setShown(tree); // First load, or a rescan of the same folder (re-plays the entrance).
      return;
    }
    const timer = window.setTimeout(() => {
      setShown(tree);
      setLeavingSince(null);
    }, Math.max(0, LEAVE_MS - (Date.now() - leavingSince)));
    return () => window.clearTimeout(timer);
  }, [tree, shown, leaving, leavingSince]);

  // A folder that cannot be read leaves nothing to show.
  useEffect(() => {
    if (!error) return;
    setLeavingSince(null);
    setShown(undefined);
  }, [error]);

  const busy = loading || leaving;

  // Measuring a folder shows in the platform toaster, top center.
  const toaster = useToaster();
  useEffect(() => {
    if (busy) toaster.loading(`Measuring ${path}`, { id: LOADING_TOAST });
    else toaster.dismiss(LOADING_TOAST);
  }, [busy, path, toaster]);
  useEffect(() => () => toaster.dismiss(LOADING_TOAST), [toaster]);

  // Selection belongs to the folder on screen; it is dropped when another folder comes in.
  // "Select" opens selection mode with nothing checked; Ctrl/⌘-click on a tile still picks one directly.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const shownPath = shown?.path;
  useEffect(() => { setSelected(new Set()); setSelectMode(false); }, [shownPath]);
  const toggle = (target: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(target)) next.delete(target);
    else next.add(target);
    return next;
  });
  const selecting = selectMode || selected.size > 0;
  const selectable = shown && !leaving ? shown.entries : [];
  const allSelected = selectable.length > 0 && selectable.every((entry) => selected.has(entry.path));
  const selectAll = () => { setSelectMode(true); setSelected(new Set(selectable.map((entry) => entry.path))); };
  const selectNone = () => setSelected(new Set());
  const exitSelection = () => { setSelected(new Set()); setSelectMode(false); };

  // Esc leaves selection mode first; StorageView only goes back when the event is left alone.
  useEffect(() => {
    if (!selecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      setSelected(new Set());
      setSelectMode(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selecting]);

  // Ctrl/⌘+A selects every item of the folder, or none when all are already selected.
  const toggleAllRef = useRef(() => {});
  toggleAllRef.current = () => (allSelected ? selectNone() : selectAll());
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "a" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      toggleAllRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Once the old tiles are gone and the next folder is still being measured, the tile skeleton takes over.
  const [exitDone, setExitDone] = useState(false);
  useEffect(() => {
    setExitDone(false);
    if (leavingSince === null) return;
    const timer = window.setTimeout(() => setExitDone(true), Math.max(0, LEAVE_MS - (Date.now() - leavingSince)));
    return () => window.clearTimeout(timer);
  }, [leavingSince]);
  const [active, setActive] = useState<string | null>(null);
  const viewer = useMediaViewer();
  // Images, videos, audio and PDFs of this folder, in list order: the viewer browses them with ←/→.
  const previewable = useMemo<MediaItem[]>(() => (shown?.entries ?? [])
    .filter((entry) => entry.kind === "file" && canPreview(entry.name, "storage"))
    .map((entry) => ({ source: "storage", path: entry.path, name: entry.name, size: entry.size })), [shown]);
  const previewIndex = useMemo(() => new Map(previewable.map((item, index) => [item.path, index])), [previewable]);
  const openPreview = (target: string) => {
    const index = previewIndex.get(target);
    if (index !== undefined) viewer.open(previewable, index, { onChange: onRescan });
  };
  const items = useMemo(() => (shown ? treemapItemsFor(shown, 30) : [])
    .map((item) => (previewIndex.has(item.id) ? { ...item, interactive: true } : item)), [shown, previewIndex]);
  const colorByPath = useMemo(() => new Map(items.map((item) => [item.id, item.color])), [items]);
  // A hovered row that has no block of its own lights up the "Other" block it was folded into.
  const mapActive = active && !colorByPath.has(active) ? "__other" : active;
  const asideRef = useRef<HTMLElement>(null);

  // Hovering a block scrolls its row into view in the side list (through the custom scrollbar).
  useEffect(() => {
    const aside = asideRef.current;
    if (!active || !aside) return;
    const row = aside.querySelector<HTMLElement>(`[data-path="${CSS.escape(active)}"]`);
    const container = aside.querySelector<HTMLElement>(".ui-scroll-area");
    const scrollbar = container ? SmoothScrollbar.get(container) : undefined;
    if (row && scrollbar) scrollbar.scrollIntoView(row, { onlyScrollIfNeeded: true, offsetTop: 8, offsetBottom: 8 });
  }, [active]);

  const shortcuts = useMemo(() => {
    const list = [{ label: "/", path: "/" }];
    if (volumes) {
      list.push({ label: "Home", path: volumes.home });
      for (const volume of volumes.volumes) if (volume.mount !== "/") list.push({ label: volume.mount, path: volume.mount });
    }
    list.push({ label: "/var", path: "/var" });
    return list.filter((s, i) => list.findIndex((o) => o.path === s.path) === i);
  }, [volumes]);

  const parent = path === "/" ? null : path.slice(0, path.lastIndexOf("/")) || "/";
  const tilesKey = shown ? `${shown.path}:${shown.scannedAt}` : "none";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <SubpageHeader title="Disk Map" detail={shown && !leaving ? formatBytes(shown.size) : undefined} onBack={onBack} actions={<>
        <span className="text-xs tabular-nums text-gray-400" title="Size of the saved folder index">Index cache: {indexCacheSize === null ? "—" : formatBytes(indexCacheSize)}</span>
        <Button variant="secondary" disabled={loading} loading={clearingIndex} onClick={onClearIndex} title="Clear the saved folder index">
          {!clearingIndex && <HiOutlineTrash aria-hidden="true" className="h-4 w-4" />} Clear cache
        </Button>
        <Button variant="secondary" disabled={clearingIndex} loading={loading && Boolean(shown) && !leaving} onClick={onRescan}>
          {!(loading && shown && !leaving) && <HiOutlineArrowPath aria-hidden="true" className="h-4 w-4" />} Rescan
        </Button>
        <Button variant="secondary" onClick={() => onFindLarge(path)}>
          <HiOutlineMagnifyingGlass aria-hidden="true" className="h-4 w-4" /> Large files here
        </Button>
      </>} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="secondary" disabled={!parent} onClick={() => parent && onNavigate(parent)} title="Parent folder">
            <HiOutlineArrowUturnUp aria-hidden="true" className="h-3.5 w-3.5" /> Up
          </Button>
          <Breadcrumbs path={path} disabled={false} onNavigate={onNavigate} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <SelectionToolbar folderName={path.split("/").pop() || "root"} entries={selectable} selected={selected} selecting={selecting}
            onStart={() => setSelectMode(true)} onSelectAll={selectAll} onSelectNone={selectNone} onClear={exitSelection}
            onMutated={(message) => { notify("success", message); onRescan(); }} onError={(message) => notify("danger", message)} />
          <GoToMenu shortcuts={shortcuts} current={path} onNavigate={onNavigate} />
        </div>
      </div>

      {error && <Alert tone="danger" title={error} />}

      {/* Both columns are absolutely filled, so their content never stretches the grid: it takes exactly the height left. */}
      <div className="grid flex-1 gap-4 lg:min-h-[26rem] lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-[minmax(0,1fr)]">
        <div className="relative h-[55vh] min-h-[20rem] rounded-lg border border-white/10 bg-black p-1.5 lg:h-auto">
          {busy && <ProgressLine />}
          <div className="absolute inset-1.5">
            {(leaving && exitDone) || (!shown && busy) ? (
              <TreemapSkeleton className="treemap-list-in absolute inset-0" />
            ) : shown && shown.entries.length > 0 ? (
              <Treemap key={tilesKey} phase={leaving ? "out" : "in"} label={`Space used in ${shown.path}`} items={items} total={shown.size}
                onSelect={(id) => (previewIndex.has(id) ? openPreview(id) : onNavigate(id))}
                className="absolute inset-0" activeId={mapActive} onActiveChange={setActive}
                selectedIds={selected} selectionMode={selecting} onToggle={toggle} />
            ) : shown && !busy ? (
              <div className="flex h-full items-center justify-center"><EmptyState icon={<HiOutlineFolder />} title="This folder is empty" /></div>
            ) : null}
          </div>
        </div>

        <aside ref={asideRef} aria-label="Folder contents" aria-busy={busy}
          className="flex h-[60vh] min-h-0 flex-col rounded-lg border border-white/10 bg-black lg:h-auto">
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-2 text-xs text-gray-400">
            <span>{shown && !leaving ? `${shown.entries.length + shown.otherCount} items` : " "}</span>
            <span className="tabular-nums">{shown && !leaving ? formatBytes(shown.size) : ""}</span>
          </div>
          {/* smooth-scrollbar forces position: relative on its own element, so the absolute fill lives on a wrapper. */}
          <div className="relative min-h-0 flex-1">
            <div className="absolute inset-0">
              {!shown || leaving ? (busy ? <ListSkeleton /> : null) : (
                <ScrollArea key={tilesKey} label={`Contents of ${shown.path}`} className="h-full">
                  <ul className="treemap-list-in divide-y divide-white/5">
                    {shown.entries.map((entry) => {
                      const share = shown.size > 0 ? (entry.size / shown.size) * 100 : 0;
                      const Icon = entry.kind === "directory" ? HiOutlineFolder : HiOutlineDocument;
                      const highlighted = active === entry.path;
                      const checked = selected.has(entry.path);
                      return (
                        <li key={entry.path} data-path={entry.path}
                          onMouseEnter={() => setActive(entry.path)} onMouseLeave={() => setActive(null)}
                          className={`group relative flex items-center gap-2.5 px-3 py-1.5 text-xs transition-colors ${checked ? "bg-white/[0.1]" : highlighted ? "bg-white/[0.07]" : ""}`}>
                          <input type="checkbox" checked={checked} onChange={() => toggle(entry.path)} aria-label={`Select ${entry.name}`}
                            className={`h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-white/20 bg-white/10 accent-white transition-opacity focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 ${selecting || checked ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`} />
                          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: colorByPath.get(entry.path) ?? OTHER_COLOR }} />
                          <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-gray-400" />
                          <span className="min-w-0 flex-1">
                            {entry.kind === "directory" ? (
                              <button type="button" onClick={() => onNavigate(entry.path)} onFocus={() => setActive(entry.path)} onBlur={() => setActive(null)}
                                className="block w-full truncate text-left text-gray-100 hover:text-white hover:underline">{entry.name}</button>
                            ) : previewIndex.has(entry.path) ? (
                              <button type="button" onClick={() => openPreview(entry.path)} onFocus={() => setActive(entry.path)} onBlur={() => setActive(null)}
                                title="Preview" className="block w-full truncate text-left text-gray-200 hover:text-white hover:underline">{entry.name}</button>
                            ) : <span className="block truncate text-gray-300">{entry.name}</span>}
                            <span className="mt-1 block h-0.5 overflow-hidden rounded-full bg-white/10">
                              <span className="block h-full rounded-full bg-white/50" style={{ width: `${share}%` }} />
                            </span>
                          </span>
                          <span className="w-11 text-right tabular-nums text-gray-500">{share.toFixed(1)}%</span>
                          <span className="w-16 text-right tabular-nums text-gray-200">{formatBytes(entry.size)}</span>
                          {entry.kind === "file"
                            ? <DeleteFileButton name={entry.name} onClick={() => onDelete({ path: entry.path, name: entry.name, size: entry.size })} />
                            : <span aria-hidden="true" className="w-[22px]" />}
                        </li>
                      );
                    })}
                    {shown.otherCount > 0 && (
                      <li className="flex items-center justify-between px-3 py-1.5 text-xs text-gray-500">
                        <span>+ {shown.otherCount} smaller items</span>
                        <span className="tabular-nums">{formatBytes(shown.otherSize)}</span>
                      </li>
                    )}
                  </ul>
                </ScrollArea>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
