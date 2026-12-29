import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  HiCheck, HiOutlineArrowPath, HiOutlineComputerDesktop, HiOutlineArrowTopRightOnSquare, HiOutlineArrowUturnLeft, HiOutlineChevronLeft, HiOutlineFolderPlus,
  HiOutlineLockClosed, HiOutlineLockOpen, HiOutlinePencilSquare, HiOutlinePlus, HiOutlineTrash, HiOutlineXMark,
} from "react-icons/hi2";
import * as api from "../../api/desktop";
import type { Desktop, DesktopIconSize, DesktopItem, DesktopLayout } from "../../api/desktop";
import Input from "../../components/Input";
import { useAppHeader } from "../../components/Header/appHeader";
import useDocumentTitle from "../../hooks/useDocumentTitle";
import Button from "../../ui/Button";
import ConfirmDialog from "../../ui/ConfirmDialog";
import Modal from "../../ui/Modal";
import { useToaster } from "../../ui/toaster-context";
import { useContextMenu, type ContextMenuItems } from "../../ui/useContextMenu";
import { CELL, arrange, columnsFor, extent, moveItems, newItemId, placeNew, positionOf } from "./layout";
import { apps } from "../index";
import ShortcutEditor, { type ShortcutDraft } from "./ShortcutEditor";
import ShortcutIcon from "./ShortcutIcon";
import { graphOpenings, parseGraphTarget, resolveGraphOpening } from "./graphs";
import { appOf, hostOf, normalizeTarget } from "./shortcuts";
import { fetchGraph, fetchGraphCatalog } from "../../api/graphs";
import { definitionsOf } from "../graph/model";
import { useEnvironments } from "../../core/environments/context";
import { environmentStorage } from "../../core/environments/storage";

type Point = { x: number; y: number };
type Editor = { mode: "new"; at?: Point; parentId: string | null } | { mode: "edit"; id: string };
type Gesture =
  /** Shortcuts of the desktop being moved; `over` is the folder they would drop into. */
  | { type: "drag"; ids: Set<string>; start: Point; delta: Point; moved: boolean; pointerId: number; over: string | null }
  | { type: "marquee"; start: Point; end: Point; base: Set<string>; pointerId: number }
  /** Shortcuts dragged out of the open folder window, following the pointer (client coordinates). */
  | { type: "out"; ids: Set<string>; start: Point; client: Point; moved: boolean; pointerId: number; over: string | null }
  | { type: "window"; start: Point; origin: Point; pointerId: number };
type NameDialog = { mode: "new-desktop" } | { mode: "rename-desktop" } | { mode: "rename-item"; id: string };
type Removal = { type: "items"; ids: string[] } | { type: "desktop"; desktop: Desktop };
type FolderWindow = { id: string; x: number; y: number };

const SAVE_DELAY = 500;
const DRAG_THRESHOLD = 4;
const FOLDER_COLUMNS = 4;
/** A touch lighter than the shell's black, with a soft light from the top. */
const BACKGROUND: CSSProperties = {
  backgroundColor: "#0b1120",
  backgroundImage: "radial-gradient(ellipse 120% 70% at 50% -10%, rgba(148,163,184,0.14), transparent 65%), radial-gradient(ellipse 80% 60% at 100% 110%, rgba(56,189,248,0.05), transparent 60%)",
};
const sizeLabels: Record<DesktopIconSize, string> = { sm: "Small icons", md: "Medium icons", lg: "Large icons" };
const message = (reason: unknown, fallback: string): string => reason instanceof Error ? reason.message : fallback;
const settingsOf = ({ name, layout, iconSize, items }: Desktop): api.DesktopSettings => ({ name, layout, iconSize, items });
const check = (on: boolean) => on ? <HiCheck /> : <span />;
const byGrid = (a: DesktopItem, b: DesktopItem) => a.grid.row - b.grid.row || a.grid.col - b.grid.col;
const byName = (a: DesktopItem, b: DesktopItem) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });
const kindOrder = ["group", "folder", "file", "graph", "app", "link"];
/** Folders first, then by type and name. */
const byKind = (a: DesktopItem, b: DesktopItem) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind) || byName(a, b);

/** One shortcut: its glyph and its name, highlighted like a desktop selection. */
function ItemView({ item, size, selected, target, onPointerDown, onDoubleClick, onContextMenu, className = "", style }: {
  item: DesktopItem; size: DesktopIconSize; selected: boolean; target?: boolean; className?: string; style?: CSSProperties;
  onPointerDown?: (event: ReactPointerEvent) => void; onDoubleClick?: () => void; onContextMenu?: (event: ReactMouseEvent) => void;
}) {
  const cell = CELL[size];
  const app = appOf(item);
  const detail = item.kind === "group" ? "Folder" : item.kind === "app" ? (app ? `Application ${app.label}` : "Unavailable application")
    : item.kind === "graph" ? `Graph, opens in ${app?.label ?? "an unavailable application"}` : item.target;
  return (
    <div role="option" aria-selected={selected} data-item-id={item.id} title={`${item.label}\n${detail}`}
      onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} onContextMenu={onContextMenu}
      style={{ width: cell.width, height: cell.height, ...style }}
      className={`group flex flex-col items-center gap-1 pt-1.5 ${className}`}>
      <span className={`rounded-lg p-1 transition-colors ${target ? "bg-sky-400/25 ring-2 ring-sky-300/60" : selected ? "bg-white/15" : "group-hover:bg-white/[0.06]"}`}>
        <ShortcutIcon item={item} size={cell.icon} />
      </span>
      <span className={`line-clamp-2 max-w-full break-words rounded px-1 text-center leading-tight ${size === "sm" ? "text-[10px]" : "text-[11px]"} ${selected ? "bg-sky-600 text-white" : "text-gray-100 [text-shadow:0_1px_3px_rgb(0_0_0/0.9)]"}`}>
        {item.label}
      </span>
    </div>
  );
}

export default function DesktopPage() {
  useDocumentTitle("DESKTOP - SERVERHUB");
  const navigate = useNavigate();
  const toaster = useToaster();
  const { isAppEnabled } = useEnvironments();
  const [desktops, setDesktops] = useState<Desktop[]>([]);
  const [desktopId, setDesktopId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [folderSelected, setFolderSelected] = useState<Set<string>>(new Set());
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [nameDialog, setNameDialog] = useState<NameDialog | null>(null);
  const [nameValue, setNameValue] = useState("");
  const [folder, setFolder] = useState<FolderWindow | null>(null);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(() => localStorage.getItem("desktop.locked") === "1");
  const [width, setWidth] = useState(1024);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const timers = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, Desktop>());
  const menu = useContextMenu("Desktop");

  const current = desktops.find((desktop) => desktop.id === desktopId) ?? null;
  const size = current?.iconSize ?? "md";
  const layout = current?.layout ?? "grid";
  const cell = CELL[size];
  const columns = columnsFor(width, size);
  const items = useMemo(() => current?.items ?? [], [current]);
  const top = useMemo(() => items.filter((item) => !item.parentId), [items]);
  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const openFolder = folder ? byId.get(folder.id) : undefined;
  const folderItems = useMemo(() => openFolder ? items.filter((item) => item.parentId === openFolder.id).sort(byGrid) : [], [items, openFolder]);
  const fail = useCallback((reason: unknown, fallback: string) => { toaster.error(message(reason, fallback)); }, [toaster]);

  // ---- Loading and saving ----------------------------------------------------------------------------------------

  const load = useCallback(async (preferred: string | null) => {
    setLoading(true);
    try {
      const list = await api.fetchDesktops();
      setDesktops(list);
      setDesktopId(list.some((desktop) => desktop.id === preferred) ? preferred : list[0]?.id ?? null);
      setSelected(new Set());
    } catch (reason) {
      toaster.error(message(reason, "Unable to load the desktop."), { duration: 0, action: { label: "Retry", onClick: () => void load(preferred) } });
    } finally {
      setLoading(false);
    }
  }, [toaster]);
  useEffect(() => { void load(environmentStorage.getItem("desktop.last")); }, [load]);
  useEffect(() => { if (desktopId) environmentStorage.setItem("desktop.last", desktopId); }, [desktopId]);
  // A folder that was removed closes its window.
  useEffect(() => { if (folder && !openFolder) setFolder(null); }, [folder, openFolder]);

  const flush = useCallback(async (id: string) => {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    const desktop = pending.current.get(id);
    if (!desktop) return;
    pending.current.delete(id);
    try {
      await api.saveDesktop(id, settingsOf(desktop));
      if (!pending.current.size) setSaveState("saved");
    } catch (reason) {
      setSaveState("error");
      fail(reason, "The desktop could not be saved.");
    }
  }, [fail]);
  useEffect(() => () => { for (const id of [...pending.current.keys()]) void flush(id); }, [flush]);

  /** Applies a change to the open desktop right away, and saves it shortly after. */
  const update = useCallback((change: (desktop: Desktop) => Desktop) => {
    setDesktops((list) => list.map((desktop) => {
      if (desktop.id !== desktopId) return desktop;
      const next = change(desktop);
      pending.current.set(desktop.id, next);
      window.clearTimeout(timers.current.get(desktop.id));
      timers.current.set(desktop.id, window.setTimeout(() => void flush(desktop.id), SAVE_DELAY));
      return next;
    }));
    setSaveState("saving");
  }, [desktopId, flush]);
  const setItems = useCallback((change: (items: DesktopItem[]) => DesktopItem[]) => update((desktop) => ({ ...desktop, items: change(desktop.items) })), [update]);
  /** Changes the shortcuts lying on the desktop, leaving folder contents alone. */
  const setTop = useCallback((change: (items: DesktopItem[]) => DesktopItem[]) => setItems((list) => {
    const changed = new Map(change(list.filter((item) => !item.parentId)).map((item) => [item.id, item]));
    return list.map((item) => changed.get(item.id) ?? item);
  }), [setItems]);

  // ---- Layout -----------------------------------------------------------------------------------------------------

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);

  const dragging = gesture?.type === "drag" && gesture.moved ? gesture : null;
  const outGhost = gesture?.type === "out" && gesture.moved ? gesture : null;
  /** Where the desktop shortcuts are drawn: while dragging over empty space, where they will land. */
  const drawn = useMemo(() => dragging && !dragging.over
    ? moveItems(top, dragging.ids, dragging.delta, layout, size, columns)
    : top, [dragging, top, layout, size, columns]);
  const area = extent(drawn, layout, size);
  const marqueeRect = gesture?.type === "marquee" ? {
    left: Math.min(gesture.start.x, gesture.end.x), top: Math.min(gesture.start.y, gesture.end.y),
    width: Math.abs(gesture.end.x - gesture.start.x), height: Math.abs(gesture.end.y - gesture.start.y),
  } : null;

  function setLayout(next: DesktopLayout) { update((desktop) => ({ ...desktop, layout: next })); }
  function setIconSize(next: DesktopIconSize) { update((desktop) => ({ ...desktop, iconSize: next })); }
  function toggleLock() { setLocked((value) => { localStorage.setItem("desktop.locked", value ? "0" : "1"); return !value; }); }
  function arrangeBy(compare?: (a: DesktopItem, b: DesktopItem) => number) { setTop((list) => arrange(list, size, columns, compare)); }

  // ---- Shortcuts and folders --------------------------------------------------------------------------------------

  function descendants(ids: Iterable<string>): Set<string> {
    const result = new Set(ids);
    let grew = true;
    while (grew) {
      grew = false;
      for (const item of items) if (item.parentId && result.has(item.parentId) && !result.has(item.id)) { result.add(item.id); grew = true; }
    }
    return result;
  }
  /** Whether `groupId` is one of `ids` or lies inside one of them (dropping there would loop). */
  function inside(groupId: string, ids: Set<string>): boolean {
    for (let id: string | null = groupId; id; id = byId.get(id)?.parentId ?? null) if (ids.has(id)) return true;
    return false;
  }

  function openFolderWindow(item: DesktopItem) {
    setFolderSelected(new Set());
    setFolder((previous) => {
      if (previous) return { ...previous, id: item.id };
      const element = canvasRef.current;
      const windowWidth = FOLDER_COLUMNS * cell.width + 24;
      return { id: item.id, x: Math.max(16, ((element?.clientWidth ?? 800) - windowWidth) / 2), y: Math.max(16, ((element?.clientHeight ?? 600) - 360) / 3) };
    });
  }

  // Only the last graph asked for opens, and none once the desktop is left.
  const graphRequest = useRef(0);
  useEffect(() => () => { graphRequest.current += 1; }, []);
  /** Opens a graph in Graph, or its output in the app showing it: the address is read from the graph as it is now. */
  async function openGraph(item: DesktopItem) {
    const request = ++graphRequest.current;
    const { graphId, appId } = parseGraphTarget(item.target);
    const editGraph = () => navigate(`/graph/${encodeURIComponent(graphId)}`);
    const app = appOf(item);
    if (!app || !isAppEnabled(app.id)) { toaster.error(`The application “${app?.label ?? appId}” is not available.`); return; }
    if (!appId) { editGraph(); return; }
    try {
      const [graph, catalog] = await Promise.all([fetchGraph(graphId), fetchGraphCatalog()]);
      if (request !== graphRequest.current) return;
      const opening = resolveGraphOpening(item.target, graphOpenings(graph, definitionsOf(catalog)));
      if (opening) navigate(opening.to);
      else toaster.error(`“${graph.name}” no longer has this output for ${app.label}.`, { action: { label: "Open in Graph", onClick: editGraph } });
    } catch (reason) {
      if (request === graphRequest.current) fail(reason, "The graph could not be opened.");
    }
  }

  function open(item: DesktopItem) {
    if (item.kind === "graph") { void openGraph(item); return; }
    if (item.kind === "group") { openFolderWindow(item); return; }
    if (item.kind === "link") { window.open(item.target, "_blank", "noopener,noreferrer"); return; }
    if (item.kind === "app") {
      const app = appOf(item);
      if (app) navigate(app.to);
      else toaster.error(`The application “${item.target}” is not available.`);
      return;
    }
    // Files open in the Files app, in their folder.
    const path = item.kind === "folder" ? item.target : item.target.replace(/\/[^/]*$/, "") || "/";
    navigate(`/files?path=${encodeURIComponent(path)}`);
  }

  /** Grid cells following the last shortcut of a folder, for shortcuts put into it. */
  function folderSlots(list: DesktopItem[], groupId: string, count: number): DesktopItem["grid"][] {
    const children = list.filter((item) => item.parentId === groupId);
    const last = children.reduce((max, item) => Math.max(max, item.grid.row * FOLDER_COLUMNS + item.grid.col), -1);
    return Array.from({ length: count }, (_, index) => ({ col: (last + 1 + index) % FOLDER_COLUMNS, row: Math.floor((last + 1 + index) / FOLDER_COLUMNS) }));
  }
  function moveInto(ids: Set<string>, groupId: string) {
    if (inside(groupId, ids)) return;
    setItems((list) => {
      const moving = list.filter((item) => ids.has(item.id) && item.parentId !== groupId);
      const slots = folderSlots(list, groupId, moving.length);
      const placed = new Map(moving.map((item, index) => [item.id, slots[index]]));
      return list.map((item) => {
        const grid = placed.get(item.id);
        return grid ? { ...item, parentId: groupId, grid } : item;
      });
    });
    setSelected(new Set());
    setFolderSelected(new Set());
  }
  function moveToDesktop(ids: Set<string>, at?: Point) {
    setItems((list) => {
      let next = list;
      [...ids].forEach((id, index) => {
        const placement = placeNew(next.filter((item) => !item.parentId), layout, size, columns,
          at ? { x: at.x - cell.width / 2 + index * cell.width, y: at.y - cell.height / 2 } : undefined);
        next = next.map((item) => item.id === id ? { ...item, parentId: null, ...placement } : item);
      });
      return next;
    });
    setFolderSelected(new Set());
    setSelected(new Set(ids));
  }

  function addItem(draft: ShortcutDraft, parentId: string | null, at?: Point): string {
    const id = newItemId();
    setItems((list) => {
      const placement = parentId
        ? { grid: folderSlots(list, parentId, 1)[0], free: { x: 0, y: 0 } }
        : placeNew(list.filter((item) => !item.parentId), layout, size, columns, at);
      return [...list, { ...draft, id, parentId, ...placement }];
    });
    if (parentId) setFolderSelected(new Set([id])); else setSelected(new Set([id]));
    return id;
  }
  function newFolder(parentId: string | null, at?: Point) {
    const id = addItem({ kind: "group", label: "New folder", target: "", color: null }, parentId, at);
    setNameValue("New folder");
    setNameDialog({ mode: "rename-item", id });
  }
  function saveShortcut(draft: ShortcutDraft) {
    if (!editor) return;
    if (editor.mode === "edit") setItems((list) => list.map((item) => item.id === editor.id ? { ...item, ...draft } : item));
    else addItem(draft, editor.parentId, editor.at);
    setEditor(null);
  }
  function edit(item: DesktopItem) {
    if (item.kind === "group") { setNameValue(item.label); setNameDialog({ mode: "rename-item", id: item.id }); }
    else setEditor({ mode: "edit", id: item.id });
  }
  function removeItems(ids: string[]) {
    const gone = descendants(ids);
    setItems((list) => list.filter((item) => !gone.has(item.id)));
    setSelected(new Set());
    setFolderSelected(new Set());
    setRemoval(null);
  }

  // ---- Desktops ---------------------------------------------------------------------------------------------------

  async function switchTo(id: string) {
    if (desktopId) await flush(desktopId);
    setDesktopId(id);
    setSelected(new Set());
    setFolder(null);
  }
  async function submitName() {
    const name = nameValue.trim().slice(0, 80);
    if (!name || !nameDialog) return;
    if (nameDialog.mode === "rename-item") {
      setItems((list) => list.map((item) => item.id === nameDialog.id ? { ...item, label: name } : item));
      setNameDialog(null);
      return;
    }
    if (nameDialog.mode === "rename-desktop") {
      update((desktop) => ({ ...desktop, name }));
      setNameDialog(null);
      return;
    }
    setBusy(true);
    try {
      if (desktopId) await flush(desktopId);
      const created = await api.createDesktop(name);
      setDesktops((list) => [...list, created]);
      setDesktopId(created.id);
      setSelected(new Set());
      setFolder(null);
      setNameDialog(null);
    } catch (reason) {
      fail(reason, "The desktop could not be created.");
    } finally {
      setBusy(false);
    }
  }
  async function removeDesktop(desktop: Desktop) {
    setBusy(true);
    try {
      window.clearTimeout(timers.current.get(desktop.id));
      pending.current.delete(desktop.id);
      await api.deleteDesktop(desktop.id);
      const rest = desktops.filter((entry) => entry.id !== desktop.id);
      setDesktops(rest);
      setDesktopId(rest[0]?.id ?? null);
      setFolder(null);
    } catch (reason) {
      fail(reason, "The desktop could not be deleted.");
    } finally {
      setRemoval(null);
      setBusy(false);
    }
  }

  // ---- Pointer interactions ---------------------------------------------------------------------------------------

  function toCanvas(point: { clientX: number; clientY: number }): Point {
    const element = canvasRef.current;
    if (!element) return { x: 0, y: 0 };
    const rect = element.getBoundingClientRect();
    return { x: point.clientX - rect.left + element.scrollLeft, y: point.clientY - rect.top + element.scrollTop };
  }
  /** The desktop folder under the pointer that `ids` could drop into, if any. */
  function groupAt(clientX: number, clientY: number, ids: Set<string>): string | null {
    const element = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-item-id]");
    const id = element?.dataset.itemId;
    const item = id ? byId.get(id) : undefined;
    return item?.kind === "group" && !inside(item.id, ids) ? item.id : null;
  }
  const overFolderWindow = (clientX: number, clientY: number): boolean =>
    Boolean(document.elementFromPoint(clientX, clientY)?.closest("[data-folder-window]"));

  function onItemPointerDown(event: ReactPointerEvent, item: DesktopItem) {
    if (event.button !== 0) return;
    event.stopPropagation();
    canvasRef.current?.focus({ preventScroll: true });
    setFolderSelected(new Set());
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      const ids = new Set(selected);
      if (ids.has(item.id)) ids.delete(item.id); else ids.add(item.id);
      setSelected(ids);
      return;
    }
    const ids = selected.has(item.id) ? selected : new Set([item.id]);
    if (!selected.has(item.id)) setSelected(ids);
    if (locked) return;
    // The pointer is captured only once the drag starts, so a plain double click still reaches the shortcut.
    setGesture({ type: "drag", ids, start: toCanvas(event), delta: { x: 0, y: 0 }, moved: false, pointerId: event.pointerId, over: null });
  }
  function onFolderItemPointerDown(event: ReactPointerEvent, item: DesktopItem) {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelected(new Set());
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      const ids = new Set(folderSelected);
      if (ids.has(item.id)) ids.delete(item.id); else ids.add(item.id);
      setFolderSelected(ids);
      return;
    }
    const ids = folderSelected.has(item.id) ? folderSelected : new Set([item.id]);
    if (!folderSelected.has(item.id)) setFolderSelected(ids);
    if (locked) return;
    const client = { x: event.clientX, y: event.clientY };
    setGesture({ type: "out", ids, start: client, client, moved: false, pointerId: event.pointerId, over: null });
  }
  function onCanvasPointerDown(event: ReactPointerEvent) {
    if (event.button !== 0 || (event.target !== event.currentTarget && !(event.target as HTMLElement).dataset.canvas)) return;
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    const start = toCanvas(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (!additive) setSelected(new Set());
    setFolderSelected(new Set());
    setGesture({ type: "marquee", start, end: start, base: additive ? new Set(selected) : new Set(), pointerId: event.pointerId });
  }
  function onWindowTitlePointerDown(event: ReactPointerEvent) {
    if (event.button !== 0 || !folder || (event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setGesture({ type: "window", start: { x: event.clientX, y: event.clientY }, origin: { x: folder.x, y: folder.y }, pointerId: event.pointerId });
  }

  function onPointerMove(event: ReactPointerEvent) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    // Released outside the window before the drag started: nothing to apply.
    if (event.buttons === 0) { setGesture(null); return; }
    if (gesture.type === "window") {
      setFolder((previous) => previous && {
        ...previous,
        x: Math.max(0, gesture.origin.x + event.clientX - gesture.start.x),
        y: Math.max(0, gesture.origin.y + event.clientY - gesture.start.y),
      });
      return;
    }
    if (gesture.type === "drag" || gesture.type === "out") {
      const point = gesture.type === "drag" ? toCanvas(event) : { x: event.clientX, y: event.clientY };
      const delta = { x: point.x - gesture.start.x, y: point.y - gesture.start.y };
      const moved = gesture.moved || Math.hypot(delta.x, delta.y) > DRAG_THRESHOLD;
      if (moved && !gesture.moved) rootRef.current?.setPointerCapture(event.pointerId);
      const over = moved ? groupAt(event.clientX, event.clientY, gesture.ids) : null;
      setGesture(gesture.type === "drag" ? { ...gesture, delta, moved, over } : { ...gesture, client: point, moved, over });
      return;
    }
    const point = toCanvas(event);
    const left = Math.min(gesture.start.x, point.x);
    const topEdge = Math.min(gesture.start.y, point.y);
    const right = Math.max(gesture.start.x, point.x);
    const bottom = Math.max(gesture.start.y, point.y);
    const hit = new Set(gesture.base);
    for (const item of top) {
      const at = positionOf(item, layout, size);
      if (at.x < right && at.x + cell.width > left && at.y < bottom && at.y + cell.height > topEdge) hit.add(item.id);
    }
    setSelected(hit);
    setGesture({ ...gesture, end: point });
  }

  function onPointerUp(event: ReactPointerEvent) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    setGesture(null);
    if (gesture.type === "drag" && gesture.moved) {
      const { ids, delta } = gesture;
      const over = groupAt(event.clientX, event.clientY, ids);
      if (over) moveInto(ids, over);
      else if (openFolder && overFolderWindow(event.clientX, event.clientY)) moveInto(ids, openFolder.id);
      else setTop((list) => moveItems(list, ids, delta, layout, size, columns));
    } else if (gesture.type === "out" && gesture.moved) {
      const over = groupAt(event.clientX, event.clientY, gesture.ids);
      if (over && over !== openFolder?.id) moveInto(gesture.ids, over);
      else if (!overFolderWindow(event.clientX, event.clientY)) moveToDesktop(gesture.ids, toCanvas(event));
    }
  }

  function onDragOver(event: DragEvent) {
    if (!current || ![...event.dataTransfer.types].some((type) => type === "text/uri-list" || type === "text/plain")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "link";
  }
  /** A link dropped from another tab or app becomes a shortcut where it is dropped. */
  function onDrop(event: DragEvent) {
    if (!current) return;
    const raw = (event.dataTransfer.getData("text/uri-list").split(/\r?\n/).find((line) => line && !line.startsWith("#"))
      ?? event.dataTransfer.getData("text/plain")).trim();
    const normalized = normalizeTarget("link", raw);
    if (!raw || "error" in normalized || /\s/.test(raw)) return;
    event.preventDefault();
    const at = toCanvas(event);
    addItem({ kind: "link", label: hostOf(normalized.target).slice(0, 80), target: normalized.target, color: null }, null,
      { x: at.x - cell.width / 2, y: at.y - cell.height / 2 });
  }

  // ---- Keyboard ---------------------------------------------------------------------------------------------------

  const blocked = loading || !current || Boolean(editor || removal || nameDialog);
  function onKeyDown(event: KeyboardEvent) {
    if (blocked) return;
    const chosen = top.filter((item) => selected.has(item.id));
    const step: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
    if (event.key === "Enter" && chosen.length) { event.preventDefault(); chosen.forEach(open); }
    else if ((event.key === "Delete" || event.key === "Backspace") && chosen.length) { event.preventDefault(); setRemoval({ type: "items", ids: chosen.map((item) => item.id) }); }
    else if (event.key === "F2" && chosen.length === 1) { event.preventDefault(); edit(chosen[0]); }
    else if (event.key.toLowerCase() === "a" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); setSelected(new Set(top.map((item) => item.id))); }
    else if (event.key === "Escape") { if (folder) setFolder(null); else setSelected(new Set()); }
    else if (step[event.key] && chosen.length && !locked) {
      event.preventDefault();
      const unit = layout === "grid" ? { x: cell.width, y: cell.height } : { x: event.shiftKey ? 1 : 10, y: event.shiftKey ? 1 : 10 };
      const ids = new Set(chosen.map((item) => item.id));
      setTop((list) => moveItems(list, ids, { x: step[event.key].x * unit.x, y: step[event.key].y * unit.y }, layout, size, columns));
    }
  }
  function onFolderKeyDown(event: KeyboardEvent) {
    if (blocked) return;
    event.stopPropagation();
    const chosen = folderItems.filter((item) => folderSelected.has(item.id));
    if (event.key === "Escape") setFolder(null);
    else if (event.key === "Enter" && chosen.length) chosen.forEach(open);
    else if ((event.key === "Delete" || event.key === "Backspace") && chosen.length) setRemoval({ type: "items", ids: chosen.map((item) => item.id) });
    else if (event.key === "F2" && chosen.length === 1) edit(chosen[0]);
  }
  // "N" creates a shortcut from anywhere on the desktop.
  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (blocked || event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== "n") return;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      setEditor({ mode: "new", parentId: null });
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [blocked]);

  // ---- Menus ------------------------------------------------------------------------------------------------------

  const desktopMenu = (at: Point): ContextMenuItems => [
    { label: "New shortcut…", icon: <HiOutlinePlus />, hint: "N", onSelect: () => setEditor({ mode: "new", at, parentId: null }) },
    { label: "New folder", icon: <HiOutlineFolderPlus />, onSelect: () => newFolder(null, at) },
    { type: "separator" },
    { type: "label", label: "View" },
    { label: "Grid", icon: check(layout === "grid"), onSelect: () => setLayout("grid") },
    { label: "Free", icon: check(layout === "free"), onSelect: () => setLayout("free") },
    { type: "separator" },
    ...(["sm", "md", "lg"] as DesktopIconSize[]).map((value) => ({ label: sizeLabels[value], icon: check(size === value), onSelect: () => setIconSize(value) })),
    { type: "separator" },
    { label: "Arrange by name", disabled: !top.length, onSelect: () => arrangeBy(byName) },
    { label: "Arrange by type", disabled: !top.length, onSelect: () => arrangeBy(byKind) },
    { label: "Tidy up", disabled: !top.length, onSelect: () => arrangeBy() },
    { label: locked ? "Unlock layout" : "Lock layout", icon: locked ? <HiOutlineLockOpen /> : <HiOutlineLockClosed />, onSelect: toggleLock },
    { type: "separator" },
    { type: "label", label: "Desktop" },
    { label: "New desktop…", onSelect: () => { setNameValue(""); setNameDialog({ mode: "new-desktop" }); } },
    { label: "Rename desktop…", onSelect: () => { setNameValue(current?.name ?? ""); setNameDialog({ mode: "rename-desktop" }); } },
    desktops.length > 1 && { label: "Delete desktop…", tone: "danger", onSelect: () => { if (current) setRemoval({ type: "desktop", desktop: current }); } },
    { type: "separator" },
    { label: "Refresh", icon: <HiOutlineArrowPath />, onSelect: () => void load(desktopId) },
  ];
  const folderMenu = (parentId: string): ContextMenuItems => [
    { label: "New shortcut…", icon: <HiOutlinePlus />, onSelect: () => setEditor({ mode: "new", parentId }) },
    { label: "New folder", icon: <HiOutlineFolderPlus />, onSelect: () => newFolder(parentId) },
  ];
  const itemMenu = (item: DesktopItem, chosen: Set<string>): ContextMenuItems => {
    const ids = chosen.has(item.id) ? [...chosen] : [item.id];
    return [
      { label: "Open", icon: <HiOutlineArrowTopRightOnSquare />, hint: "Enter", onSelect: () => open(item) },
      item.kind === "graph" && parseGraphTarget(item.target).appId !== null && isAppEnabled("graph") && { label: "Open in Graph", icon: apps.find((app) => app.id === "graph")?.icon,
        onSelect: () => navigate(`/graph/${encodeURIComponent(parseGraphTarget(item.target).graphId)}`) },
      ids.length === 1 && { label: item.kind === "group" ? "Rename…" : "Edit…", icon: <HiOutlinePencilSquare />, hint: "F2", onSelect: () => edit(item) },
      item.kind === "link" && { label: "Copy address", onSelect: () => void navigator.clipboard?.writeText(item.target) },
      (item.kind === "file" || item.kind === "folder") && { label: "Copy path", onSelect: () => void navigator.clipboard?.writeText(item.target) },
      item.parentId !== null && { label: "Move to desktop", icon: <HiOutlineArrowUturnLeft />, onSelect: () => moveToDesktop(new Set(ids)) },
      { type: "separator" },
      { label: ids.length > 1 ? `Remove ${ids.length} items` : item.kind === "group" ? "Delete folder" : "Remove from desktop", icon: <HiOutlineTrash />, tone: "danger", hint: "Del",
        onSelect: () => setRemoval({ type: "items", ids }) },
    ];
  };

  // The status bar switches desktops like files, and keeps the save state beside them; everything else is in the
  // right-click menu, so there are no menus.
  useAppHeader({
    menus: [],
    picker: {
      label: "Desktops", placeholder: "Desktop", recentKey: "desktop.recent", loading: loading && !desktops.length,
      sections: [{ id: "desktops", label: "Desktops", icon: <HiOutlineComputerDesktop /> }],
      items: desktops.map((desktop) => ({
        id: desktop.id, name: desktop.name, section: "desktops", icon: <HiOutlineComputerDesktop />, updatedAt: desktop.updatedAt,
        meta: desktop.items.length,
        detail: `${desktop.items.length} item${desktop.items.length === 1 ? "" : "s"} · ${desktop.layout === "grid" ? "Grid" : "Free"}`,
      })),
      selected: desktopId ? [desktopId] : [],
      disabled: Boolean(editor || removal || nameDialog),
      emptyText: "No desktop yet.",
      onSelect: (id) => { if (id !== desktopId) void switchTo(id); },
    },
    fileStatus: saveState === "saving" ? { tone: "pending", text: "Saving..." }
      : saveState === "saved" ? { tone: "success", text: "Saved" }
      : saveState === "error" ? { tone: "error", text: "Not saved" }
      : undefined,
  });

  const editing = editor?.mode === "edit" ? byId.get(editor.id) : undefined;
  const removedCount = removal?.type === "items" ? descendants(removal.ids).size : 0;
  const removesFolder = removal?.type === "items" && removal.ids.some((id) => byId.get(id)?.kind === "group");
  const rootRect = outGhost ? rootRef.current?.getBoundingClientRect() : undefined;
  const parentFolder = openFolder?.parentId ? byId.get(openFolder.parentId) : undefined;
  const dropTarget = dragging?.over ?? outGhost?.over ?? null;
  const ghostItem = outGhost ? byId.get([...outGhost.ids][0]) : undefined;

  return (
    <div ref={rootRef} className="relative h-full w-full select-none overflow-hidden text-white" style={BACKGROUND}
      onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => setGesture(null)}>
      <div ref={canvasRef} tabIndex={0} role="listbox" aria-multiselectable="true" aria-label={`Desktop ${current?.name ?? ""}`} aria-busy={loading}
        data-canvas="1" className="absolute inset-0 touch-none overflow-auto outline-none"
        onPointerDown={onCanvasPointerDown} onKeyDown={onKeyDown} onDragOver={onDragOver} onDrop={onDrop}
        onContextMenu={(event) => { if (current && !blocked) menu.openAt(event, desktopMenu(toCanvas(event))); }}>
        <div data-canvas="1" aria-hidden="true" style={{ width: area.width, height: area.height }} className="pointer-events-none" />

        {dragging && !dragging.over && layout === "grid" && drawn.filter((item) => dragging.ids.has(item.id)).map((item) => {
          const at = positionOf(item, layout, size);
          return <div key={`slot-${item.id}`} aria-hidden="true" className="pointer-events-none absolute rounded-xl border border-dashed border-white/25 bg-white/[0.03]"
            style={{ left: at.x + 4, top: at.y + 4, width: cell.width - 8, height: cell.height - 8 }} />;
        })}

        {drawn.map((item) => {
          const isDragged = Boolean(dragging?.ids.has(item.id));
          const base = positionOf(isDragged ? byId.get(item.id) ?? item : item, layout, size);
          const at = isDragged && dragging ? { x: base.x + dragging.delta.x, y: base.y + dragging.delta.y } : base;
          return <ItemView key={item.id} item={item} size={size} selected={selected.has(item.id)} target={dropTarget === item.id}
            style={{ left: at.x, top: at.y }}
            className={`absolute ${isDragged ? "pointer-events-none z-20 opacity-80" : "transition-[left,top] duration-150"}`}
            onPointerDown={(event) => onItemPointerDown(event, item)}
            onDoubleClick={() => open(item)}
            onContextMenu={(event) => {
              if (blocked) return;
              const chosen = selected.has(item.id) ? selected : new Set([item.id]);
              setSelected(chosen);
              menu.openAt(event, itemMenu(item, chosen));
            }} />;
        })}

        {marqueeRect && <div aria-hidden="true" className="pointer-events-none absolute rounded-sm border border-sky-300/60 bg-sky-400/10" style={marqueeRect} />}
      </div>

      {openFolder && folder && (
        <section data-folder-window aria-label={`Folder ${openFolder.label}`} tabIndex={-1} onKeyDown={onFolderKeyDown}
          className={`absolute z-30 flex max-h-[80%] flex-col overflow-hidden rounded-xl border border-white/10 bg-gray-900/80 shadow-2xl shadow-black/60 outline-none backdrop-blur-xl ${dragging && !dragging.over ? "ring-2 ring-sky-300/40" : ""}`}
          style={{ left: folder.x, top: folder.y, width: FOLDER_COLUMNS * cell.width + 24 }}
          onPointerDown={(event) => { event.stopPropagation(); setSelected(new Set()); }}
          onContextMenu={(event) => {
            event.stopPropagation();
            if (blocked) { event.preventDefault(); return; }
            menu.openAt(event, folderMenu(openFolder.id));
          }}>
          <header onPointerDown={onWindowTitlePointerDown} className="flex shrink-0 cursor-default items-center gap-1 border-b border-white/10 px-2 py-1.5">
            {parentFolder && <button type="button" aria-label={`Back to ${parentFolder.label}`} title={`Back to ${parentFolder.label}`}
              onClick={() => openFolderWindow(parentFolder)} className="rounded-md p-1 text-gray-300 hover:bg-white/10 hover:text-white">
              <HiOutlineChevronLeft className="h-4 w-4" />
            </button>}
            <h2 className="min-w-0 flex-1 truncate px-1 text-xs font-semibold text-gray-200">{openFolder.label}</h2>
            <span className="text-[11px] text-gray-500">{folderItems.length} item{folderItems.length === 1 ? "" : "s"}</span>
            <button type="button" aria-label="Close folder" title="Close (Esc)" onClick={() => setFolder(null)}
              className="rounded-md p-1 text-gray-300 hover:bg-white/10 hover:text-white">
              <HiOutlineXMark className="h-4 w-4" />
            </button>
          </header>
          <div role="listbox" aria-multiselectable="true" aria-label={`Contents of ${openFolder.label}`}
            className="flex min-h-[7rem] flex-wrap content-start overflow-y-auto p-3"
            onPointerDown={(event) => { if (event.target === event.currentTarget) setFolderSelected(new Set()); }}>
            {folderItems.map((item) => (
              <ItemView key={item.id} item={item} size={size} selected={folderSelected.has(item.id)} target={dropTarget === item.id}
                className={outGhost?.ids.has(item.id) ? "opacity-30" : ""}
                onPointerDown={(event) => onFolderItemPointerDown(event, item)}
                onDoubleClick={() => open(item)}
                onContextMenu={(event) => {
                  event.stopPropagation();
                  if (blocked) { event.preventDefault(); return; }
                  const chosen = folderSelected.has(item.id) ? folderSelected : new Set([item.id]);
                  setFolderSelected(chosen);
                  menu.openAt(event, itemMenu(item, chosen));
                }} />
            ))}
            {!folderItems.length && <p className="pointer-events-none m-auto text-center text-[11px] text-gray-500">Drag shortcuts here</p>}
          </div>
        </section>
      )}

      {outGhost && rootRect && ghostItem && (
        <div aria-hidden="true" className="pointer-events-none absolute z-40 opacity-90"
          style={{ left: outGhost.client.x - rootRect.left - cell.width / 2, top: outGhost.client.y - rootRect.top - cell.height / 2 }}>
          <ItemView item={ghostItem} size={size} selected />
          {outGhost.ids.size > 1 && <span className="absolute right-2 top-1 rounded-full bg-sky-600 px-1.5 text-[10px] font-semibold">{outGhost.ids.size}</span>}
        </div>
      )}

      {menu.menu}

      {editor && (editor.mode === "new" || editing) && <ShortcutEditor
        editing={editor.mode === "edit"}
        initial={editing ? { kind: editing.kind, label: editing.label, target: editing.target, color: editing.color } : { kind: "link", label: "", target: "", color: null }}
        onClose={() => setEditor(null)} onSave={saveShortcut} />}

      <ConfirmDialog open={removal !== null} tone="danger" loading={busy}
        title={removal?.type === "desktop" ? "Delete this desktop?"
          : removesFolder ? (removal && removal.ids.length > 1 ? `Delete ${removal.ids.length} items?` : "Delete this folder?")
          : removal && removal.ids.length > 1 ? `Remove ${removal.ids.length} shortcuts?` : "Remove this shortcut?"}
        description={removal?.type === "desktop"
          ? `“${removal.desktop.name}” and its ${removal.desktop.items.length} item(s) will be deleted. Files, graphs, apps and websites themselves are not affected.`
          : removesFolder
            ? `${removedCount} item(s) will be removed, including everything in the folder. Files, graphs, apps and websites themselves are not affected.`
            : "Only the shortcut is removed from the desktop; the file, folder, graph, application or website is not affected."}
        confirmLabel={removal?.type === "desktop" ? "Delete desktop" : removesFolder ? "Delete" : "Remove"}
        onCancel={() => setRemoval(null)}
        onConfirm={() => { if (removal?.type === "desktop") void removeDesktop(removal.desktop); else if (removal) removeItems(removal.ids); }} />

      {nameDialog && <Modal open size="sm" busy={busy}
        title={nameDialog.mode === "new-desktop" ? "New desktop" : nameDialog.mode === "rename-desktop" ? "Rename desktop" : "Folder name"}
        onClose={() => setNameDialog(null)}>
        <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); void submitName(); }}>
          <label className="flex flex-col gap-2 text-xs text-gray-300">Name
            <Input autoFocus required maxLength={80} value={nameValue} onFocus={(event) => event.currentTarget.select()}
              placeholder={nameDialog.mode === "rename-item" ? "Folder name" : "Work, Media, Admin…"} onChange={(event) => setNameValue(event.target.value)} />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={() => setNameDialog(null)}>Cancel</Button>
            <Button type="submit" loading={busy} disabled={!nameValue.trim()}>{nameDialog.mode === "new-desktop" ? "Create" : "Save"}</Button>
          </div>
        </form>
      </Modal>}
    </div>
  );
}
