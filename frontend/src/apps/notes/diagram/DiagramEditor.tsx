import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react';
import {
  LuArrowDownToLine, LuArrowUpToLine, LuClipboardPaste, LuCopy, LuMaximize, LuPanelRightClose, LuPanelRightOpen, LuPencil, LuPin, LuPinOff,
  LuRedo2, LuTrash2, LuUndo2, LuZoomIn, LuZoomOut,
} from 'react-icons/lu';
import type { Note } from '../../../api/notes';
import { ContextMenuButton, type ContextMenuItems } from '../../../ui/ContextMenu';
import IconButton from '../../../ui/IconButton';
import { useContextMenu } from '../../../ui/useContextMenu';
import { formatLongDate } from '../model';
import DiagramInspector from './DiagramInspector';
import { edgeAppearance, SHAPE_ICONS } from './appearance';
import { BlockVisual, EdgeMarkers, EdgeStyleSample } from './DiagramShapes';
import {
  alignNodes, boundaryPoint, boundsOf, cloneSelection, createNode, EDGE_STYLES, edgeEnds, intersects, MIN_SIZE, newId,
  parseDiagram, serializeDiagram, SHAPES, snap, type Diagram, type DiagramEdge, type DiagramNode, type DiagramShape,
  type EdgeStyle, type Point, type Rect,
} from './model';
import { useHistory } from './useHistory';

type Viewport = { x: number; y: number; zoom: number };
type Selection = { nodes: Set<string>; edges: Set<string> };
type Drag =
  | { type: 'pan'; startX: number; startY: number; origin: Viewport; moved: boolean }
  | { type: 'move'; start: Point; origins: Map<string, Point>; moved: boolean; clickedId: string; additive: boolean }
  | { type: 'resize'; id: string; start: Point; width: number; height: number }
  | { type: 'connect'; from: string; start: Point }
  | { type: 'marquee'; start: Point; additive: boolean };

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2.5;
const EMPTY: Selection = { nodes: new Set(), edges: new Set() };
const viewKey = (id: string) => `notes_diagram_view_${id}`;
const INSPECTOR_KEY = 'notes_diagram_inspector';
/** Copied blocks, shared by every diagram of the tab so they can be pasted into another note. */
let clipboard: { nodes: DiagramNode[]; edges: DiagramEdge[] } | null = null;

const readView = (id: string): Viewport | null => {
  try {
    const value = JSON.parse(localStorage.getItem(viewKey(id)) ?? 'null') as Viewport | null;
    return value && [value.x, value.y, value.zoom].every(Number.isFinite) ? value : null;
  } catch { return null; }
};
const isTyping = (target: EventTarget | null) => target instanceof HTMLElement
  && (target.isContentEditable || target.matches('input, textarea, select'));

/** Height a block needs for its text, so edited blocks grow instead of cutting their text. */
function fitHeight(node: DiagramNode): number {
  const lines = node.text.split('\n').length;
  const needed = node.shape === 'class' ? lines * 17 + 24
    : node.shape === 'diamond' ? lines * 20 * 1.8 + 24
      : node.shape === 'ellipse' ? lines * 20 * 1.3 + 20
        : lines * 20 + (node.shape === 'sticky' ? 24 : 16);
  return Math.max(node.height, snap(needed));
}

export default function DiagramEditor({ note, body, readOnly = false, menuItems, onChange, onTogglePin }: {
  note: Note;
  body: string;
  readOnly?: boolean;
  menuItems: ContextMenuItems;
  onChange: (body: string) => void;
  onTogglePin: () => void;
}) {
  const {
    present: diagram, presentRef, commit: commitHistory, preview, cancelPreview, undo: undoHistory, redo: redoHistory, reset, canUndo, canRedo,
  } = useHistory<Diagram>(parseDiagram(body));
  const emitted = useRef(body);
  // Another version of the note was loaded (conflict resolved): start over from it.
  useEffect(() => {
    if (body === emitted.current) return;
    emitted.current = body;
    reset(parseDiagram(body));
  }, [body, reset]);

  const commit = useCallback((next: Diagram, coalesce?: string) => {
    commitHistory(next, coalesce);
    const text = serializeDiagram(next);
    if (text !== emitted.current) { emitted.current = text; onChange(text); }
  }, [commitHistory, onChange]);
  const emitPresent = useCallback(() => {
    const text = serializeDiagram(presentRef.current);
    if (text !== emitted.current) { emitted.current = text; onChange(text); }
  }, [presentRef, onChange]);

  const [selection, setSelection] = useState<Selection>(EMPTY);
  const [editing, setEditing] = useState<{ kind: 'node' | 'edge'; id: string; value: string } | null>(null);
  const [connecting, setConnecting] = useState<{ from: string; point: Point; target: string | null } | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(() => localStorage.getItem(INSPECTOR_KEY) !== 'closed');
  const [viewport, setViewport] = useState<Viewport>(() => readView(note.id) ?? { x: 0, y: 0, zoom: 1 });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const canvasRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const lastStyle = useRef<EdgeStyle>('arrow');
  const { openAt, menu } = useContextMenu('Diagram');

  // Remember where the user left each diagram.
  useEffect(() => {
    const timer = window.setTimeout(() => localStorage.setItem(viewKey(note.id), JSON.stringify(viewport)), 300);
    return () => window.clearTimeout(timer);
  }, [note.id, viewport]);

  const nodeById = useMemo(() => new Map(diagram.nodes.map((node) => [node.id, node])), [diagram.nodes]);
  const selectedNodes = diagram.nodes.filter((node) => selection.nodes.has(node.id));
  const selectedEdge = selection.edges.size === 1 && !selection.nodes.size
    ? diagram.edges.find((edge) => selection.edges.has(edge.id)) ?? null : null;

  // ── Coordinates ──────────────────────────────────────────────────────────
  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const view = viewportRef.current;
    return { x: (clientX - (rect?.left ?? 0) - view.x) / view.zoom, y: (clientY - (rect?.top ?? 0) - view.y) / view.zoom };
  }, []);
  const visibleCenter = useCallback((): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return toWorld((rect?.left ?? 0) + (rect?.width ?? 0) / 2, (rect?.top ?? 0) + (rect?.height ?? 0) / 2);
  }, [toWorld]);
  const zoomAt = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const px = (clientX ?? rect.left + rect.width / 2) - rect.left;
    const py = (clientY ?? rect.top + rect.height / 2) - rect.top;
    setViewport((view) => {
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
      return { zoom, x: px - ((px - view.x) / view.zoom) * zoom, y: py - ((py - view.y) / view.zoom) * zoom };
    });
  }, []);
  const fit = useCallback((nodes?: DiagramNode[]) => {
    nodes ??= presentRef.current.nodes;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const bounds = boundsOf(nodes);
    if (!bounds) { setViewport({ x: rect.width / 2, y: rect.height / 2, zoom: 1 }); return; }
    const padding = 48;
    const zoom = Math.min(1.25, Math.max(MIN_ZOOM, Math.min((rect.width - padding * 2) / bounds.width, (rect.height - padding * 2) / bounds.height)));
    setViewport({ zoom, x: rect.width / 2 - (bounds.x + bounds.width / 2) * zoom, y: rect.height / 2 - (bounds.y + bounds.height / 2) * zoom });
  }, [presentRef]);
  // First visit of a diagram: show all of it (once; the editor is remounted for each note).
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current) return;
    fitted.current = true;
    if (!readView(note.id)) fit();
  }, [note.id, fit]);

  // Wheel: Ctrl/⌘ or a pinch zooms, otherwise it pans. Registered by hand: React wheel listeners are passive.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      if (event.target instanceof HTMLElement && event.target.closest('textarea')) return;
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) zoomAt(Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
      else setViewport((view) => ({ ...view, x: view.x - (event.shiftKey ? event.deltaY : event.deltaX), y: view.y - (event.shiftKey ? 0 : event.deltaY) }));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // ── Changes ──────────────────────────────────────────────────────────────
  const update = useCallback((change: (current: Diagram) => Diagram, coalesce?: string) => {
    if (readOnly) return;
    commit(change(presentRef.current), coalesce);
  }, [commit, presentRef, readOnly]);

  const addNode = useCallback((shape: DiagramShape, at?: Point, edit = false) => {
    if (readOnly) return;
    const point = at ?? visibleCenter();
    // Blocks added from the toolbar fan out instead of piling up on the same spot.
    let node = createNode(shape, point.x, point.y);
    while (!at && presentRef.current.nodes.some((item) => item.x === node.x && item.y === node.y)) node = { ...node, x: node.x + 24, y: node.y + 24 };
    update((current) => ({ ...current, nodes: [...current.nodes, node] }));
    setSelection({ nodes: new Set([node.id]), edges: new Set() });
    if (edit) setEditing({ kind: 'node', id: node.id, value: node.text });
    canvasRef.current?.focus({ preventScroll: true });
  }, [presentRef, readOnly, update, visibleCenter]);

  const deleteSelection = useCallback(() => {
    if (!selection.nodes.size && !selection.edges.size) return;
    update((current) => ({
      ...current,
      nodes: current.nodes.filter((node) => !selection.nodes.has(node.id)),
      edges: current.edges.filter((edge) => !selection.edges.has(edge.id) && !selection.nodes.has(edge.from) && !selection.nodes.has(edge.to)),
    }));
    setSelection(EMPTY);
  }, [selection, update]);

  const copySelection = useCallback(() => {
    const current = presentRef.current;
    const nodes = current.nodes.filter((node) => selection.nodes.has(node.id));
    if (!nodes.length) return false;
    clipboard = { nodes, edges: current.edges.filter((edge) => selection.nodes.has(edge.from) && selection.nodes.has(edge.to)) };
    return true;
  }, [presentRef, selection]);

  const paste = useCallback((nodes: DiagramNode[], edges: DiagramEdge[], offset: number) => {
    const copy = cloneSelection(nodes, edges, offset);
    update((current) => ({ ...current, nodes: [...current.nodes, ...copy.nodes], edges: [...current.edges, ...copy.edges] }));
    setSelection({ nodes: new Set(copy.nodes.map((node) => node.id)), edges: new Set() });
  }, [update]);
  const duplicate = useCallback(() => {
    const current = presentRef.current;
    paste(current.nodes.filter((node) => selection.nodes.has(node.id)), current.edges, 24);
  }, [presentRef, paste, selection]);
  const pasteClipboard = useCallback((at?: Point) => {
    if (!clipboard) return;
    const bounds = boundsOf(clipboard.nodes)!;
    const target = at ?? visibleCenter();
    // Paste around the pointer or the middle of the view, keeping the copied layout.
    const shift = { x: snap(target.x - bounds.x - bounds.width / 2), y: snap(target.y - bounds.y - bounds.height / 2) };
    paste(clipboard.nodes.map((node) => ({ ...node, x: node.x + shift.x, y: node.y + shift.y })), clipboard.edges, 0);
  }, [paste, visibleCenter]);

  const changeNodes = useCallback((change: Partial<Pick<DiagramNode, 'shape' | 'color' | 'text'>>, coalesce?: string) => {
    update((current) => ({
      ...current,
      nodes: current.nodes.map((node) => {
        if (!selection.nodes.has(node.id)) return node;
        const next = { ...node, ...change };
        // A new shape takes that shape's usual size when the block still has the old shape's default size.
        if (change.shape && change.shape !== node.shape) {
          const before = SHAPES.find((shape) => shape.value === node.shape)!;
          const after = SHAPES.find((shape) => shape.value === change.shape)!;
          if (node.width === before.width && node.height === before.height) { next.width = after.width; next.height = after.height; }
          if (change.shape === 'sticky' && node.color === 'neutral') next.color = 'yellow';
        }
        return change.text !== undefined ? { ...next, height: fitHeight(next) } : next;
      }),
    }), coalesce);
  }, [selection, update]);

  const changeEdge = useCallback((id: string, change: Partial<Pick<DiagramEdge, 'style' | 'label' | 'from' | 'to'>>, coalesce?: string) => {
    if (change.style) lastStyle.current = change.style;
    update((current) => ({ ...current, edges: current.edges.map((edge) => edge.id === id ? { ...edge, ...change } : edge) }), coalesce);
  }, [update]);

  const commitEditing = useCallback(() => {
    if (!editing) return;
    const { kind, id, value } = editing;
    setEditing(null);
    if (kind === 'node') update((current) => ({ ...current, nodes: current.nodes.map((node) => node.id === id ? { ...node, text: value, height: fitHeight({ ...node, text: value }) } : node) }));
    else changeEdge(id, { label: value.trim() });
    canvasRef.current?.focus({ preventScroll: true });
  }, [changeEdge, editing, update]);

  const undo = useCallback(() => { if (undoHistory()) { setSelection(EMPTY); emitPresent(); } }, [emitPresent, undoHistory]);
  const redo = useCallback(() => { if (redoHistory()) { setSelection(EMPTY); emitPresent(); } }, [emitPresent, redoHistory]);

  // ── Pointer ──────────────────────────────────────────────────────────────
  const nodeAt = useCallback((point: Point, except?: string) => {
    const nodes = presentRef.current.nodes;
    for (let index = nodes.length - 1; index >= 0; index -= 1) {
      const node = nodes[index];
      if (node.id !== except && point.x >= node.x && point.x <= node.x + node.width && point.y >= node.y && point.y <= node.y + node.height) return node;
    }
    return null;
  }, [presentRef]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('textarea, input, [data-diagram-ui]') || (event.button !== 0 && event.button !== 1)) return;
    if (editing) commitEditing();
    canvasRef.current?.focus({ preventScroll: true });
    const point = toWorld(event.clientX, event.clientY);
    const handle = target.closest<HTMLElement>('[data-handle]');
    const resize = target.closest<HTMLElement>('[data-resize]');
    const nodeElement = target.closest<HTMLElement>('[data-node-id]');
    const edgeElement = target.closest<HTMLElement>('[data-edge-id]');
    const additive = event.shiftKey || event.metaKey || event.ctrlKey;
    event.currentTarget.setPointerCapture(event.pointerId);

    if (event.button === 1) {
      drag.current = { type: 'pan', startX: event.clientX, startY: event.clientY, origin: viewportRef.current, moved: true };
      return;
    }
    if (!readOnly && handle) {
      drag.current = { type: 'connect', from: handle.dataset.handle!, start: point };
      setConnecting({ from: handle.dataset.handle!, point, target: null });
      return;
    }
    if (!readOnly && resize) {
      const node = nodeById.get(resize.dataset.resize!);
      if (node) drag.current = { type: 'resize', id: node.id, start: point, width: node.width, height: node.height };
      return;
    }
    if (nodeElement) {
      const id = nodeElement.dataset.nodeId!;
      let nodes = selection.nodes;
      if (additive) {
        nodes = new Set(nodes);
        if (nodes.has(id)) nodes.delete(id); else nodes.add(id);
      } else if (!nodes.has(id)) nodes = new Set([id]);
      setSelection({ nodes, edges: new Set() });
      const origins = new Map(presentRef.current.nodes.filter((node) => nodes.has(node.id)).map((node) => [node.id, { x: node.x, y: node.y }]));
      drag.current = readOnly ? null : { type: 'move', start: point, origins, moved: false, clickedId: id, additive };
      return;
    }
    if (edgeElement) {
      const id = edgeElement.dataset.edgeId!;
      setSelection((current) => additive
        ? { nodes: current.nodes, edges: new Set(current.edges.has(id) ? [...current.edges].filter((item) => item !== id) : [...current.edges, id]) }
        : { nodes: new Set(), edges: new Set([id]) });
      drag.current = null;
      return;
    }
    if (event.shiftKey) {
      drag.current = { type: 'marquee', start: point, additive: true };
      setMarquee({ x: point.x, y: point.y, width: 0, height: 0 });
      return;
    }
    drag.current = { type: 'pan', startX: event.clientX, startY: event.clientY, origin: viewportRef.current, moved: false };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    if (current.type === 'pan') {
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      if (!current.moved && Math.hypot(dx, dy) < 3) return;
      current.moved = true;
      setViewport({ ...current.origin, x: current.origin.x + dx, y: current.origin.y + dy });
      return;
    }
    const point = toWorld(event.clientX, event.clientY);
    if (current.type === 'move') {
      const dx = point.x - current.start.x;
      const dy = point.y - current.start.y;
      if (!current.moved && Math.hypot(dx, dy) * viewportRef.current.zoom < 3) return;
      current.moved = true;
      const place = (value: number) => event.altKey ? Math.round(value) : snap(value);
      preview({
        ...presentRef.current,
        nodes: presentRef.current.nodes.map((node) => {
          const origin = current.origins.get(node.id);
          return origin ? { ...node, x: place(origin.x + dx), y: place(origin.y + dy) } : node;
        }),
      });
    } else if (current.type === 'resize') {
      preview({
        ...presentRef.current,
        nodes: presentRef.current.nodes.map((node) => node.id !== current.id ? node : {
          ...node,
          width: Math.max(MIN_SIZE.width, snap(current.width + point.x - current.start.x)),
          height: Math.max(MIN_SIZE.height, snap(current.height + point.y - current.start.y)),
        }),
      });
    } else if (current.type === 'connect') {
      setConnecting({ from: current.from, point, target: nodeAt(point, current.from)?.id ?? null });
    } else if (current.type === 'marquee') {
      setMarquee({ x: Math.min(point.x, current.start.x), y: Math.min(point.y, current.start.y),
        width: Math.abs(point.x - current.start.x), height: Math.abs(point.y - current.start.y) });
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!current) return;
    if (current.type === 'pan') {
      if (!current.moved) setSelection(EMPTY);
    } else if (current.type === 'move') {
      if (current.moved) commit(presentRef.current);
      // A plain click inside a multiple selection keeps only the clicked block.
      else if (!current.additive && current.origins.size > 1) setSelection({ nodes: new Set([current.clickedId]), edges: new Set() });
    } else if (current.type === 'resize') {
      commit(presentRef.current);
    } else if (current.type === 'connect') {
      const point = toWorld(event.clientX, event.clientY);
      const target = nodeAt(point, current.from);
      const source = nodeById.get(current.from);
      setConnecting(null);
      if (!source) return;
      if (target) {
        const exists = presentRef.current.edges.some((edge) => edge.from === source.id && edge.to === target.id);
        if (!exists) {
          const edge: DiagramEdge = { id: newId('e'), from: source.id, to: target.id, style: lastStyle.current, label: '' };
          update((diagramNow) => ({ ...diagramNow, edges: [...diagramNow.edges, edge] }));
          setSelection({ nodes: new Set(), edges: new Set([edge.id]) });
        }
      } else if (Math.hypot(point.x - current.start.x, point.y - current.start.y) * viewportRef.current.zoom > 24) {
        // Dropped in empty space: a new block of the same kind, already linked.
        const node = { ...createNode(source.shape, point.x, point.y, source.color), text: '' };
        const edge: DiagramEdge = { id: newId('e'), from: source.id, to: node.id, style: lastStyle.current, label: '' };
        update((diagramNow) => ({ ...diagramNow, nodes: [...diagramNow.nodes, node], edges: [...diagramNow.edges, edge] }));
        setSelection({ nodes: new Set([node.id]), edges: new Set() });
        setEditing({ kind: 'node', id: node.id, value: '' });
      }
    } else if (current.type === 'marquee') {
      const rect = marquee;
      setMarquee(null);
      if (!rect) return;
      const hits = presentRef.current.nodes.filter((node) => intersects(node, rect)).map((node) => node.id);
      setSelection((selected) => ({ nodes: new Set([...(current.additive ? selected.nodes : []), ...hits]), edges: new Set() }));
    }
  };

  const handlePointerCancel = () => {
    if (drag.current?.type === 'move' || drag.current?.type === 'resize') cancelPreview();
    drag.current = null;
    setConnecting(null);
    setMarquee(null);
  };

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (readOnly || target.closest('textarea, input, [data-diagram-ui], [data-handle], [data-resize]')) return;
    const nodeElement = target.closest<HTMLElement>('[data-node-id]');
    const edgeElement = target.closest<HTMLElement>('[data-edge-id]');
    if (nodeElement) {
      const node = nodeById.get(nodeElement.dataset.nodeId!);
      if (node) setEditing({ kind: 'node', id: node.id, value: node.text });
    } else if (edgeElement) {
      const edge = diagram.edges.find((item) => item.id === edgeElement.dataset.edgeId);
      if (edge) setEditing({ kind: 'edge', id: edge.id, value: edge.label });
    } else addNode('box', toWorld(event.clientX, event.clientY), true);
  };

  // ── Keyboard ─────────────────────────────────────────────────────────────
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTyping(event.target) || event.nativeEvent.isComposing) return;
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();
    const run = (action: () => void) => { event.preventDefault(); event.stopPropagation(); action(); };
    if (mod && key === 'z') return run(event.shiftKey ? redo : undo);
    if (mod && key === 'y') return run(redo);
    if (mod && key === 'a') return run(() => setSelection({ nodes: new Set(diagram.nodes.map((node) => node.id)), edges: new Set(diagram.edges.map((edge) => edge.id)) }));
    if (event.key === 'Escape') return run(() => { setSelection(EMPTY); handlePointerCancel(); });
    if (readOnly) return;
    if (mod && key === 'c') { if (copySelection()) event.preventDefault(); return; }
    if (mod && key === 'x') { if (copySelection()) run(deleteSelection); return; }
    if (mod && key === 'v') { if (clipboard) run(() => pasteClipboard()); return; }
    if (mod && key === 'd') return run(duplicate);
    if (event.key === 'Delete' || event.key === 'Backspace') return run(deleteSelection);
    if (event.key === 'Enter' && selectedNodes.length === 1) return run(() => setEditing({ kind: 'node', id: selectedNodes[0].id, value: selectedNodes[0].text }));
    if (event.key === 'Enter' && selectedEdge) return run(() => setEditing({ kind: 'edge', id: selectedEdge.id, value: selectedEdge.label }));
    const arrows: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
    const direction = arrows[event.key];
    if (direction && selection.nodes.size) {
      const step = event.shiftKey ? 32 : 8;
      return run(() => update((current) => ({
        ...current,
        nodes: current.nodes.map((node) => selection.nodes.has(node.id) ? { ...node, x: node.x + direction.x * step, y: node.y + direction.y * step } : node),
      }), 'nudge'));
    }
  };

  // ── Context menus ────────────────────────────────────────────────────────
  const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest('textarea, input, [data-diagram-ui]')) return;
    const nodeElement = target.closest<HTMLElement>('[data-node-id]');
    const edgeElement = target.closest<HTMLElement>('[data-edge-id]');
    const point = toWorld(event.clientX, event.clientY);
    if (nodeElement) {
      const id = nodeElement.dataset.nodeId!;
      if (!selection.nodes.has(id)) setSelection({ nodes: new Set([id]), edges: new Set() });
      const ids = selection.nodes.has(id) ? selection.nodes : new Set([id]);
      const node = nodeById.get(id)!;
      // The menu runs after the selection state updates, so actions read the ids captured here.
      const only = (action: (picked: Set<string>) => void) => () => action(ids);
      openAt(event, [
        ids.size === 1 && { label: 'Edit text', icon: <LuPencil className="h-4 w-4" />, hint: 'Enter', disabled: readOnly,
          onSelect: () => setEditing({ kind: 'node', id, value: node.text }) },
        { label: 'Duplicate', icon: <LuCopy className="h-4 w-4" />, hint: 'Ctrl+D', disabled: readOnly,
          onSelect: only((picked) => paste(presentRef.current.nodes.filter((item) => picked.has(item.id)), presentRef.current.edges, 24)) },
        { label: 'Copy', hint: 'Ctrl+C', onSelect: only((picked) => {
          const current = presentRef.current;
          clipboard = { nodes: current.nodes.filter((item) => picked.has(item.id)), edges: current.edges.filter((edge) => picked.has(edge.from) && picked.has(edge.to)) };
        }) },
        { type: 'separator' },
        { label: 'Bring to front', icon: <LuArrowUpToLine className="h-4 w-4" />, disabled: readOnly, onSelect: only((picked) => update((current) => ({
          ...current, nodes: [...current.nodes.filter((item) => !picked.has(item.id)), ...current.nodes.filter((item) => picked.has(item.id))] }))) },
        { label: 'Send to back', icon: <LuArrowDownToLine className="h-4 w-4" />, disabled: readOnly, onSelect: only((picked) => update((current) => ({
          ...current, nodes: [...current.nodes.filter((item) => picked.has(item.id)), ...current.nodes.filter((item) => !picked.has(item.id))] }))) },
        { type: 'separator' },
        { label: ids.size > 1 ? `Delete ${ids.size} blocks` : 'Delete', icon: <LuTrash2 className="h-4 w-4" />, tone: 'danger', hint: 'Del', disabled: readOnly,
          onSelect: only((picked) => {
            update((current) => ({ ...current, nodes: current.nodes.filter((item) => !picked.has(item.id)),
              edges: current.edges.filter((edge) => !picked.has(edge.from) && !picked.has(edge.to)) }));
            setSelection(EMPTY);
          }) },
      ]);
    } else if (edgeElement) {
      const edge = diagram.edges.find((item) => item.id === edgeElement.dataset.edgeId);
      if (!edge) return;
      setSelection({ nodes: new Set(), edges: new Set([edge.id]) });
      openAt(event, [
        { type: 'label', label: 'Style' },
        ...EDGE_STYLES.map((style) => ({ id: `style-${style.value}`, label: style.label, icon: <EdgeStyleSample style={style.value} />,
          disabled: readOnly || edge.style === style.value, onSelect: () => changeEdge(edge.id, { style: style.value }) })),
        { type: 'separator' },
        { label: edge.label ? 'Edit label' : 'Add label', icon: <LuPencil className="h-4 w-4" />, disabled: readOnly,
          onSelect: () => setEditing({ kind: 'edge', id: edge.id, value: edge.label }) },
        { label: 'Reverse direction', disabled: readOnly, onSelect: () => changeEdge(edge.id, { from: edge.to, to: edge.from }) },
        { type: 'separator' },
        { label: 'Delete link', icon: <LuTrash2 className="h-4 w-4" />, tone: 'danger', disabled: readOnly, onSelect: () => {
          update((current) => ({ ...current, edges: current.edges.filter((item) => item.id !== edge.id) }));
          setSelection(EMPTY);
        } },
      ]);
    } else {
      openAt(event, [
        { type: 'label', label: 'Add here' },
        ...SHAPES.map((shape) => ({ id: `add-${shape.value}`, label: shape.label, icon: <span className="[&>svg]:h-4 [&>svg]:w-4">{SHAPE_ICONS[shape.value]}</span>,
          disabled: readOnly, onSelect: () => addNode(shape.value, point, true) })),
        { type: 'separator' },
        clipboard && { label: 'Paste here', icon: <LuClipboardPaste className="h-4 w-4" />, hint: 'Ctrl+V', disabled: readOnly, onSelect: () => pasteClipboard(point) },
        { label: 'Select all', hint: 'Ctrl+A', disabled: !diagram.nodes.length,
          onSelect: () => setSelection({ nodes: new Set(presentRef.current.nodes.map((node) => node.id)), edges: new Set() }) },
        { label: 'Fit to content', icon: <LuMaximize className="h-4 w-4" />, onSelect: () => fit() },
      ]);
    }
  };

  // ── Rendering ────────────────────────────────────────────────────────────
  const toolButton = 'border-transparent text-white/60 hover:border-white/10 hover:bg-white/5 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent';
  const tool = (label: string, icon: ReactElement, onClick: () => void, disabled = false, title = label) =>
    <IconButton key={label} icon={icon} aria-label={label} title={title} disabled={disabled} className={toolButton} sizeClassName="h-7 w-7" onClick={onClick} />;
  const single = selectedNodes.length === 1 ? selectedNodes[0] : null;
  const connectSource = connecting ? nodeById.get(connecting.from) : undefined;
  const connectTarget = connecting?.target ? nodeById.get(connecting.target) : undefined;

  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-white/10 pb-1.5">
      <div role="toolbar" aria-label="Add a block" className="flex items-center gap-0.5 border-r border-white/10 pr-1">
        {SHAPES.map((shape) => tool(`Add ${shape.label.toLowerCase()}`, SHAPE_ICONS[shape.value], () => addNode(shape.value), readOnly))}
      </div>
      <div className="flex items-center gap-0.5 border-r border-white/10 pr-1">
        {tool('Undo', <LuUndo2 />, undo, readOnly || !canUndo, 'Undo (Ctrl+Z)')}
        {tool('Redo', <LuRedo2 />, redo, readOnly || !canRedo, 'Redo (Ctrl+Shift+Z)')}
      </div>
      <div className="flex items-center gap-0.5">
        {tool('Zoom out', <LuZoomOut />, () => zoomAt(1 / 1.2), viewport.zoom <= MIN_ZOOM)}
        <button type="button" onClick={() => zoomAt(1 / viewport.zoom)} title="Reset zoom to 100%"
          className="h-7 min-w-12 rounded-lg px-1 text-[11px] tabular-nums text-white/60 hover:bg-white/5 hover:text-white">
          {Math.round(viewport.zoom * 100)}%
        </button>
        {tool('Zoom in', <LuZoomIn />, () => zoomAt(1.2), viewport.zoom >= MAX_ZOOM)}
        {tool('Fit to content', <LuMaximize />, () => fit())}
      </div>
      <div className="ml-auto flex items-center gap-1">
        <IconButton icon={inspectorOpen ? <LuPanelRightClose /> : <LuPanelRightOpen />} aria-pressed={inspectorOpen}
          aria-label={inspectorOpen ? 'Hide inspector' : 'Show inspector'} title={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
          sizeClassName="h-7 w-7" className={toolButton} onClick={() => setInspectorOpen((open) => {
            localStorage.setItem(INSPECTOR_KEY, open ? 'closed' : 'open');
            return !open;
          })} />
        <IconButton icon={note.pinned ? <LuPinOff /> : <LuPin />} active={note.pinned} disabled={readOnly || note.access !== 'owner'}
          aria-label={note.pinned ? 'Unpin note' : 'Pin note'} title={note.pinned ? 'Unpin note' : 'Pin note'} aria-pressed={note.pinned}
          onClick={onTogglePin} sizeClassName="h-7 w-7"
          className={note.pinned ? 'border-yellow-400/30 bg-yellow-400/10 text-yellow-300' : toolButton} />
        <ContextMenuButton items={menuItems} label="Note actions" disabled={!menuItems.length} />
      </div>
    </div>
    <div className="flex shrink-0 flex-col items-center gap-0.5 py-2">
      <input value={diagram.title} readOnly={readOnly} maxLength={200} placeholder="Diagram title" aria-label="Diagram title"
        onChange={(event) => update((current) => ({ ...current, title: event.target.value }), 'title')}
        className="w-full max-w-xl bg-transparent text-center text-base font-semibold text-white placeholder:text-white/30 focus:outline-none" />
      <p className="text-[11px] text-white/40">{formatLongDate(note.updatedAt)}</p>
    </div>
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
      <div ref={canvasRef} tabIndex={0} role="application" aria-roledescription="diagram canvas"
        aria-label={`${diagram.title || 'Diagram'}: ${diagram.nodes.length} blocks, ${diagram.edges.length} links`}
        onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerCancel}
        onDoubleClick={handleDoubleClick} onKeyDown={handleKeyDown} onContextMenu={handleContextMenu}
        className={`relative min-h-[24rem] flex-1 touch-none select-none overflow-hidden rounded-lg border border-white/10 bg-black focus:outline-none focus-visible:ring-2 focus-visible:ring-white/20 ${connecting ? 'cursor-crosshair' : drag.current?.type === 'pan' ? 'cursor-grabbing' : 'cursor-default'}`}
        style={{
          backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)',
          backgroundSize: `${24 * viewport.zoom}px ${24 * viewport.zoom}px`,
          backgroundPosition: `${viewport.x}px ${viewport.y}px`,
        }}>
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}>
          <svg className="pointer-events-none absolute left-0 top-0 h-px w-px overflow-visible" aria-hidden="true">
            <EdgeMarkers />
            {diagram.edges.map((edge) => {
              const from = nodeById.get(edge.from);
              const to = nodeById.get(edge.to);
              if (!from || !to) return null;
              const { start, end } = edgeEnds(from, to);
              const look = edgeAppearance(edge.style, selection.edges.has(edge.id));
              return <g key={edge.id} data-edge-id={edge.id}>
                <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke="transparent" strokeWidth={14 / viewport.zoom} className="pointer-events-auto cursor-pointer" />
                <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} stroke={look.stroke} strokeWidth={1.5} strokeDasharray={look.dash}
                  markerStart={look.start} markerEnd={look.end} />
              </g>;
            })}
            {connectSource && connecting && <line {...(() => {
              const start = boundaryPoint(connectSource, connectTarget ? { x: connectTarget.x + connectTarget.width / 2, y: connectTarget.y + connectTarget.height / 2 } : connecting.point);
              const end = connectTarget ? boundaryPoint(connectTarget, start) : connecting.point;
              return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
            })()} stroke="rgba(250,204,21,0.9)" strokeWidth={1.5} strokeDasharray="5 4" markerEnd="url(#dg-arrow-s)" />}
          </svg>
          {diagram.nodes.map((node) => {
            const selected = selection.nodes.has(node.id);
            const isEditing = editing?.kind === 'node' && editing.id === node.id;
            const target = connecting?.target === node.id;
            return <div key={node.id} data-node-id={node.id}
              className={`group absolute ${readOnly ? '' : 'cursor-move'} ${selected || target ? 'z-10' : ''}`}
              style={{ left: node.x, top: node.y, width: node.width, height: node.height }}>
              <BlockVisual node={node} />
              {(selected || target) && <div aria-hidden="true" className={`pointer-events-none absolute -inset-1 rounded-lg border-2 ${target ? 'border-sky-400' : 'border-yellow-400/80'}`} />}
              {isEditing && <textarea autoFocus value={editing.value} maxLength={4000} aria-label="Block text"
                onFocus={(event) => event.currentTarget.select()} onBlur={commitEditing}
                onChange={(event) => setEditing({ ...editing, value: event.target.value })}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === 'Escape') { event.preventDefault(); setEditing(null); canvasRef.current?.focus(); }
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); commitEditing(); }
                }}
                className={`absolute inset-0 z-20 resize-none rounded-md border border-yellow-400/60 bg-black/95 p-2 text-sm text-white focus:outline-none ${node.shape === 'class' ? 'font-mono text-xs' : 'text-center'}`} />}
              {!readOnly && !isEditing && !connecting && <>
                {(['top', 'right', 'bottom', 'left'] as const).map((side) => <span key={side} data-handle={node.id} title="Drag to link"
                  className={`absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-crosshair rounded-full border border-yellow-300 bg-black transition-opacity ${selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                  style={{ left: side === 'left' ? 0 : side === 'right' ? '100%' : '50%', top: side === 'top' ? 0 : side === 'bottom' ? '100%' : '50%' }} />)}
                {single?.id === node.id && <span data-resize={node.id} title="Drag to resize"
                  className="absolute -bottom-1.5 -right-1.5 h-3 w-3 cursor-nwse-resize rounded-sm border border-yellow-300 bg-yellow-400" />}
              </>}
            </div>;
          })}
          {/* Labels sit above the blocks so a short link between close blocks keeps its label readable. */}
          {diagram.edges.map((edge) => {
            const from = nodeById.get(edge.from);
            const to = nodeById.get(edge.to);
            if (!from || !to) return null;
            const isEditing = editing?.kind === 'edge' && editing.id === edge.id;
            if (!edge.label && !isEditing) return null;
            const { mid } = edgeEnds(from, to);
            return <div key={edge.id} data-edge-id={edge.id} className="absolute z-20 -translate-x-1/2 -translate-y-1/2" style={{ left: mid.x, top: mid.y }}>
              {isEditing
                ? <input autoFocus value={editing.value} maxLength={120} aria-label="Link label" onBlur={commitEditing}
                  onChange={(event) => setEditing({ ...editing, value: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') { event.preventDefault(); commitEditing(); }
                    if (event.key === 'Escape') { event.preventDefault(); setEditing(null); canvasRef.current?.focus(); }
                  }}
                  className="w-36 rounded border border-yellow-400/50 bg-black px-1.5 py-0.5 text-center text-xs text-white focus:outline-none" />
                : <span className={`block max-w-48 cursor-pointer truncate rounded bg-black px-1.5 py-0.5 text-xs ${selection.edges.has(edge.id) ? 'text-yellow-200' : 'text-gray-300'}`}>{edge.label}</span>}
            </div>;
          })}
          {marquee && <div aria-hidden="true" className="absolute border border-yellow-400/70 bg-yellow-400/10"
            style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }} />}
        </div>
        {!diagram.nodes.length && <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
          <div className="max-w-sm space-y-1">
            <p className="text-sm font-semibold text-white/80">An empty canvas</p>
            <p className="text-xs text-white/50">Double-click anywhere to add a block, or pick a shape in the toolbar. Drag the dots on a block to link it.</p>
          </div>
        </div>}
      </div>
      {inspectorOpen && <DiagramInspector diagram={diagram} nodes={readOnly ? [] : selectedNodes} edge={readOnly ? null : selectedEdge}
        onNodes={changeNodes} onEdge={(change, coalesce) => selectedEdge && changeEdge(selectedEdge.id, change, coalesce)}
        onAlign={(alignment) => update((current) => ({ ...current, nodes: alignNodes(current.nodes, selection.nodes, alignment) }))}
        onDuplicate={duplicate} onDelete={deleteSelection} />}
    </div>
    {menu}
  </div>;
}
