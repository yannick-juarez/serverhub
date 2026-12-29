import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { LuCircleAlert, LuLoader, LuMaximize, LuMinus, LuPlus, LuTriangleAlert } from "react-icons/lu";
import type { GraphAnnotation, GraphDocument, GraphNode, NodeDefinition, NodeResult, PinType } from "../../api/graphs";
import AnnotationItem, { type Corner } from "./AnnotationItem";
import { MIN_ANNOTATION, emptySelection, lineBox, lineEnds, newAnnotation, removeItems, selectAnnotations, selectNodes, updateAnnotation, withZoneContents, type AnnotationTool, type Line, type Selection } from "./annotations";
import { NodeIcon } from "./icons";
import { boundsOf, boxesOf, measureCanvas } from "./layout";
import {
  HEADER_HEIGHT, NODE_WIDTH, PIN_ROW, PIN_TOP, adapters, canvasPointer, categoryStyles, compactCount, connect, nodeAction, createsCycle, outputPinType, pinAccepts,
  pinColors, pinOffset, pinPosition, nodeExtent, snap, straightenStep, wirePath, wireState, wireStyles, type Definitions, type WireState,
} from "./model";

export type View = { x: number; y: number; zoom: number };
/** A wire being dragged from a pin, waiting for a target. */
export type PendingWire = { node: string; pin: string; direction: "in" | "out"; type: PinType };
export type PaletteRequest = { graph: { x: number; y: number }; screen: { x: number; y: number }; pending?: PendingWire;
  /** A wire dropped on a pin that does not take it: offers the nodes that convert one into the other. */
  between?: { from: WireEnd; to: WireEnd } };
export type WireEnd = { node: string; pin: string; type: PinType };

/** A shorter line could not be seen or caught again. */
const MIN_LINE = 16;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
/** Silence after which the next wheel event starts a new gesture (and may pick another mode). */
const WHEEL_GESTURE_GAP = 200;

type Drag =
  | { kind: "pan"; startX: number; startY: number; view: View; moved: boolean }
  | { kind: "nodes"; startX: number; startY: number; origin: GraphDocument; items: Selection; moved: boolean }
  | { kind: "resize"; startX: number; startY: number; origin: GraphDocument; item: GraphAnnotation; corner: Corner; moved: boolean }
  | { kind: "line-end"; origin: GraphDocument; item: Line; fixed: { x: number; y: number }; moved: boolean }
  | { kind: "draw"; tool: AnnotationTool; startX: number; startY: number; x: number; y: number }
  | { kind: "wire"; pending: PendingWire; x: number; y: number }
  | { kind: "box"; startX: number; startY: number; x: number; y: number; additive: boolean };

type Props = {
  document: GraphDocument;
  definitions: Definitions;
  results: Record<string, NodeResult | undefined>;
  /** The node running now, if any. */
  runningNode: string | null;
  /** How much of its load it did (0 to 1), null when unknown. */
  runningFraction: number | null;
  /** Nodes changed since the last run: their wires show as not run. */
  stale: Set<string>;
  summaries: Record<string, string>;
  titles: Record<string, string>;
  selection: Selection;
  view: View;
  canApply: boolean;
  /** Looked at, not edited: no hint about adding nodes. The page drops the edits. */
  readOnly?: boolean;
  applying: string | null;
  onViewChange: (view: View) => void;
  onSelectionChange: (selection: Selection) => void;
  /** `transient` changes (dragging) are shown but not recorded in the undo history. */
  onChange: (document: GraphDocument, options?: { transient?: boolean; coalesce?: string }) => void;
  onRequestPalette: (request: PaletteRequest) => void;
  onApply: (nodeId: string) => void;
  /** Headers only: node bodies are hidden and wires plug into the header's edges. */
  compact?: boolean;
  /** The annotation the next click or drag draws. */
  tool: AnnotationTool | null;
  onToolEnd: () => void;
};

export default function GraphCanvas(props: Props) {
  const { document: graph, definitions, view, selection, onViewChange, onSelectionChange, onChange, onRequestPalette } = props;
  const container = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const viewRef = useRef(view);
  viewRef.current = view;
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const compact = !!props.compact;
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const definitionsRef = useRef(definitions);
  definitionsRef.current = definitions;

  /** The annotation being typed in. */
  const [editing, setEditing] = useState<string | null>(null);

  const toGraph = useCallback((clientX: number, clientY: number) => {
    const rect = container.current!.getBoundingClientRect();
    const current = viewRef.current;
    return { x: (clientX - rect.left - current.x) / current.zoom, y: (clientY - rect.top - current.y) / current.zoom };
  }, []);

  // Wheel zooms around the cursor (non-passive listener so the page does not scroll); a two-finger
  // swipe that starts sideways pans. One gesture does one thing: its mode is chosen on its first
  // event and kept until the wheel rests (momentum included), so a pan never turns into a zoom halfway.
  // A pinch (ctrlKey on trackpads) always zooms.
  const wheelGesture = useRef<{ mode: "pan" | "zoom"; at: number } | null>(null);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = viewRef.current;
      const rect = element.getBoundingClientRect();
      const now = performance.now();
      const ongoing = wheelGesture.current && now - wheelGesture.current.at < WHEEL_GESTURE_GAP ? wheelGesture.current.mode : null;
      const mode = event.ctrlKey ? "zoom" : ongoing
        ?? (event.deltaMode === 0 && Math.abs(event.deltaX) > 0 && Math.abs(event.deltaX) > Math.abs(event.deltaY) * 0.5 ? "pan" : "zoom");
      wheelGesture.current = { mode, at: now };
      if (mode === "pan") {
        onViewChange({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY });
        return;
      }
      if (!event.ctrlKey && ongoing === "zoom" && event.deltaY === 0) return;
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.zoom * factor));
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      onViewChange({ zoom, x: px - ((px - current.x) * zoom) / current.zoom, y: py - ((py - current.y) * zoom) / current.zoom });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [onViewChange]);

  const fit = useCallback(() => {
    const element = container.current;
    if (!element) return;
    const bounds = boundsOf([...boxesOf(graphRef.current, definitionsRef.current, compactRef.current ? measureCanvas() : undefined).values()]);
    if (!bounds) { onViewChange({ x: element.clientWidth / 2 - NODE_WIDTH / 2, y: element.clientHeight / 3, zoom: 1 }); return; }
    const [minX, minY, maxX, maxY] = [bounds.x - 60, bounds.y - 60, bounds.x + bounds.width + 60, bounds.y + bounds.height + 60];
    const zoom = Math.min(1.1, Math.max(MIN_ZOOM, Math.min(element.clientWidth / (maxX - minX), element.clientHeight / (maxY - minY))));
    onViewChange({ zoom, x: (element.clientWidth - (maxX - minX) * zoom) / 2 - minX * zoom, y: (element.clientHeight - (maxY - minY) * zoom) / 2 - minY * zoom });
  }, [onViewChange]);

  // Frame the graph when it is first shown.
  const framedFor = useRef<GraphDocument | null>(null);
  useLayoutEffect(() => {
    if (framedFor.current === null) { framedFor.current = graph; fit(); }
  }, [graph, fit]);
  useEffect(() => {
    const onFit = () => fit();
    window.addEventListener("graph:fit", onFit);
    return () => window.removeEventListener("graph:fit", onFit);
  }, [fit]);

  const outputType = useCallback((nodeId: string, pin: string) => outputPinType(graph, definitions, nodeId, pin), [graph, definitions]);

  // ── Pointer handling ───────────────────────────────────────────────────────
  const startPan = (event: ReactPointerEvent) => {
    container.current?.setPointerCapture(event.pointerId);
    setDrag({ kind: "pan", startX: event.clientX, startY: event.clientY, view, moved: false });
  };

  const onBackgroundPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button === 1 || (event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey)) {
      if (event.button === 1) event.preventDefault();
      startPan(event);
    } else if (event.button === 0) {
      container.current?.setPointerCapture(event.pointerId);
      const point = toGraph(event.clientX, event.clientY);
      setDrag({ kind: "box", startX: point.x, startY: point.y, x: point.x, y: point.y, additive: true });
    }
  };

  /** Presses on a node or an annotation: selects it (Shift adds or removes), then drags the selection and what its zones hold. */
  const pressItem = (event: ReactPointerEvent, list: "nodes" | "annotations", id: string) => {
    if (event.button === 1) { event.stopPropagation(); startPan(event); return; }
    if (event.button !== 0) return;
    event.stopPropagation();
    const multi = event.shiftKey || event.ctrlKey || event.metaKey;
    const already = selection[list].includes(id);
    let items = selection;
    if (multi) items = { ...selection, [list]: already ? selection[list].filter((item) => item !== id) : [...selection[list], id], edge: null };
    else if (!already) items = list === "nodes" ? selectNodes([id]) : selectAnnotations([id]);
    if (items !== selection) onSelectionChange(items);
    if (multi && already) return;
    container.current?.setPointerCapture(event.pointerId);
    setDrag({ kind: "nodes", startX: event.clientX, startY: event.clientY, origin: graph, items: event.altKey ? items : withZoneContents(graph, items), moved: false });
  };
  const onNodePointerDown = (event: ReactPointerEvent, node: GraphNode) => pressItem(event, "nodes", node.id);

  // Pointer capture sends the double click to the canvas, so the second press is recognised here.
  const lastPress = useRef({ id: "", at: 0 });
  const onAnnotationPointerDown = (event: ReactPointerEvent, item: GraphAnnotation) => {
    const again = event.button === 0 && lastPress.current.id === item.id && event.timeStamp - lastPress.current.at < 400;
    lastPress.current = { id: again ? "" : item.id, at: event.timeStamp };
    if (!again || item.type === "line") { pressItem(event, "annotations", item.id); return; }
    event.preventDefault(); // Leaves the focus to the field that opens.
    event.stopPropagation();
    onSelectionChange(selectAnnotations([item.id]));
    setEditing(item.id);
  };
  const onResizeStart = (event: ReactPointerEvent, item: GraphAnnotation, corner: Corner) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    container.current?.setPointerCapture(event.pointerId);
    setDrag({ kind: "resize", startX: event.clientX, startY: event.clientY, origin: graph, item, corner, moved: false });
  };
  /** Where the end of a line lands: on an edge or the middle of something close, else on the grid. Shift keeps the line straight from `fixed`. */
  const snapEnd = (point: { x: number; y: number }, lineId?: string, fixed?: { x: number; y: number }, straight = false) => {
    const boxes = [...boxesOf(graphRef.current, definitions, measureCanvas())].filter(([id]) => id !== lineId).map(([, box]) => box);
    const reach = 8 / viewRef.current.zoom;
    const closest = (value: number, marks: number[]) => {
      const mark = marks.reduce((best, item) => Math.abs(item - value) < Math.abs(best - value) ? item : best, Infinity);
      return Math.abs(mark - value) <= reach ? Math.round(mark) : snap(value);
    };
    const end = {
      x: closest(point.x, boxes.flatMap((box) => [box.x, box.x + box.width / 2, box.x + box.width])),
      y: closest(point.y, boxes.flatMap((box) => [box.y, box.y + box.height / 2, box.y + box.height])),
    };
    if (!straight || !fixed) return end;
    return Math.abs(point.x - fixed.x) >= Math.abs(point.y - fixed.y) ? { x: end.x, y: fixed.y } : { x: fixed.x, y: end.y };
  };
  const onLineEndStart = (event: ReactPointerEvent, item: Line, end: 0 | 1) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    container.current?.setPointerCapture(event.pointerId);
    setDrag({ kind: "line-end", origin: graph, item, fixed: lineEnds(item)[end === 0 ? 1 : 0], moved: false });
  };
  const onAnnotationText = (item: GraphAnnotation, value: string) =>
    onChange(updateAnnotation(graphRef.current, item.id, item.type === "zone" ? { title: value } : { text: value }), { coalesce: `${item.id}:text` });
  const onEditEnd = (item: GraphAnnotation) => {
    setEditing((current) => current === item.id ? null : current);
    // A text left empty would be invisible.
    const current = graphRef.current.annotations?.find((candidate) => candidate.id === item.id);
    if (current?.type === "text" && !current.text.trim()) {
      onChange(removeItems(graphRef.current, selectAnnotations([item.id])));
      onSelectionChange(emptySelection);
    }
  };

  /** With a tool chosen, the next press draws, wherever it lands. */
  const onPointerDownCapture = (event: ReactPointerEvent) => {
    // The canvas is not selectable, so a press would leave text selected elsewhere, and Ctrl+C would copy that text.
    if (!(event.target as HTMLElement).closest("input, textarea, [contenteditable]")) window.getSelection()?.removeAllRanges();
    if (!props.tool || event.button !== 0 || (event.target as HTMLElement).closest("[data-canvas-ui]")) return;
    event.stopPropagation();
    container.current?.setPointerCapture(event.pointerId);
    const pressed = toGraph(event.clientX, event.clientY);
    const point = props.tool === "line" ? snapEnd(pressed) : pressed;
    setDrag({ kind: "draw", tool: props.tool, startX: point.x, startY: point.y, ...point });
  };
  const finishDrawing = (current: Extract<Drag, { kind: "draw" }>) => {
    if (current.tool === "line") {
      const { flip, ...box } = lineBox({ x: current.startX, y: current.startY }, current);
      const line = newAnnotation("line", box.width + box.height >= MIN_LINE ? box : { x: current.startX, y: current.startY }) as Line;
      onChange({ ...graph, annotations: [...(graph.annotations ?? []), flip && box.width + box.height >= MIN_LINE ? { ...line, flip } : line] });
      onSelectionChange(selectAnnotations([line.id]));
      props.onToolEnd();
      return;
    }
    const [x, y] = [Math.min(current.startX, current.x), Math.min(current.startY, current.y)];
    const [width, height] = [Math.abs(current.x - current.startX), Math.abs(current.y - current.startY)];
    const least = MIN_ANNOTATION[current.tool];
    const drawn = width >= 24 || height >= 24;
    const item = newAnnotation(current.tool, { x: snap(x), y: snap(y), ...(drawn ? { width: Math.max(least.width, snap(width)), height: Math.max(least.height, snap(height)) } : {}) });
    onChange({ ...graph, annotations: [...(graph.annotations ?? []), item] });
    onSelectionChange(selectAnnotations([item.id]));
    setEditing(item.id);
    props.onToolEnd();
  };

  const onPinPointerDown = (event: ReactPointerEvent, node: GraphNode, pin: string, direction: "in" | "out", type: PinType) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    // Alt-click (or dragging from a wired input) detaches.
    const existing = direction === "in" ? graph.edges.find((edge) => edge.to === node.id && edge.toPin === pin) : undefined;
    if (event.altKey) {
      onChange({ ...graph, edges: graph.edges.filter((edge) => direction === "in" ? !(edge.to === node.id && edge.toPin === pin) : !(edge.from === node.id && edge.fromPin === pin)) });
      return;
    }
    container.current?.setPointerCapture(event.pointerId);
    const point = toGraph(event.clientX, event.clientY);
    if (existing) {
      // Pick the wire up by its input end, like Blueprints: it can then be dropped elsewhere.
      onChange({ ...graph, edges: graph.edges.filter((edge) => edge.id !== existing.id) }, { transient: true });
      setDrag({ kind: "wire", pending: { node: existing.from, pin: existing.fromPin, direction: "out", type: outputType(existing.from, existing.fromPin) }, ...point });
      return;
    }
    setDrag({ kind: "wire", pending: { node: node.id, pin, direction, type }, ...point });
  };

  const onPointerMove = (event: ReactPointerEvent) => {
    const current = dragRef.current;
    if (!current) return;
    if (current.kind === "pan") {
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) current.moved = true;
      onViewChange({ ...current.view, x: current.view.x + dx, y: current.view.y + dy });
    } else if (current.kind === "nodes") {
      const dx = (event.clientX - current.startX) / view.zoom;
      const dy = (event.clientY - current.startY) / view.zoom;
      if (!current.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      current.moved = true;
      // Everything moves by the same step, the one that puts what leads the drag on the grid: arranged items keep their alignment.
      const lead = current.origin.nodes.find((node) => node.id === current.items.nodes[0]) ?? current.origin.annotations?.find((item) => item.id === current.items.annotations[0]);
      const stepX = lead ? snap(lead.x + dx) - lead.x : 0;
      // A wire about to be straight wins over the grid.
      const stepY = straightenStep(current.origin, definitions, current.items.nodes, dy, 6 / view.zoom, compact) ?? (lead ? snap(lead.y + dy) - lead.y : 0);
      onChange({
        ...current.origin,
        nodes: current.origin.nodes.map((node) => current.items.nodes.includes(node.id) ? { ...node, x: node.x + stepX, y: node.y + stepY } : node),
        ...(current.origin.annotations ? { annotations: current.origin.annotations.map((item) => current.items.annotations.includes(item.id) ? { ...item, x: item.x + stepX, y: item.y + stepY } : item) } : {}),
      }, { transient: true });
    } else if (current.kind === "resize") {
      const { item, corner } = current;
      const least = MIN_ANNOTATION[item.type];
      const dx = (event.clientX - current.startX) / view.zoom;
      const dy = (event.clientY - current.startY) / view.zoom;
      current.moved = true;
      const [right, bottom] = [item.x + item.width, item.y + item.height];
      const box = { x: item.x, y: item.y, width: item.width, height: item.height };
      if (corner === "nw" || corner === "sw") { box.x = Math.min(snap(item.x + dx), right - least.width); box.width = right - box.x; }
      else box.width = Math.max(least.width, snap(right + dx) - item.x);
      if (corner === "nw" || corner === "ne") { box.y = Math.min(snap(item.y + dy), bottom - least.height); box.height = bottom - box.y; }
      else if (corner !== "e") box.height = Math.max(least.height, snap(bottom + dy) - item.y);
      onChange(updateAnnotation(current.origin, item.id, box), { transient: true });
    } else if (current.kind === "line-end") {
      const box = lineBox(current.fixed, snapEnd(toGraph(event.clientX, event.clientY), current.item.id, current.fixed, event.shiftKey));
      if (box.width + box.height < MIN_LINE) return;
      current.moved = true;
      onChange(updateAnnotation(current.origin, current.item.id, box), { transient: true });
    } else {
      const point = toGraph(event.clientX, event.clientY);
      const line = current.kind === "draw" && current.tool === "line";
      setDrag({ ...current, ...(line ? snapEnd(point, undefined, { x: current.startX, y: current.startY }, event.shiftKey) : point) });
    }
  };

  const finishWire = (pending: PendingWire, clientX: number, clientY: number) => {
    const target = (window.document.elementFromPoint(clientX, clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-graph-pin]");
    if (target) {
      const { node, pinId: pin, dir, type } = target.dataset as { node: string; pinId: string; dir: "in" | "out"; type: PinType };
      if (dir === pending.direction || node === pending.node) { onChange(graph); return; }
      const from = pending.direction === "out" ? { node: pending.node, pin: pending.pin, type: pending.type } : { node, pin, type };
      const to = pending.direction === "out" ? { node, pin, type } : { node: pending.node, pin: pending.pin, type: pending.type };
      if (createsCycle(graph, from.node, to.node)) { onChange(graph); return; }
      if (!pinAccepts(to.type, from.type)) {
        onChange(graph);
        const rect = container.current!.getBoundingClientRect();
        onRequestPalette({ graph: toGraph(clientX, clientY), screen: { x: clientX - rect.left, y: clientY - rect.top }, between: { from, to } });
        return;
      }
      onChange(connect(graph, { from: from.node, fromPin: from.pin, to: to.node, toPin: to.pin }));
      return;
    }
    // Dropped on empty canvas: offer the nodes that accept this wire, connected automatically.
    onChange(graph);
    const rect = container.current!.getBoundingClientRect();
    onRequestPalette({ graph: toGraph(clientX, clientY), screen: { x: clientX - rect.left, y: clientY - rect.top }, pending });
  };

  const onPointerUp = (event: ReactPointerEvent) => {
    const current = dragRef.current;
    setDrag(null);
    if (!current) return;
    if (container.current?.hasPointerCapture(event.pointerId)) container.current.releasePointerCapture(event.pointerId);
    if (current.kind === "pan" && !current.moved && event.button === 0) onSelectionChange(emptySelection);
    else if ((current.kind === "nodes" || current.kind === "resize" || current.kind === "line-end") && current.moved) onChange(graph);
    else if (current.kind === "draw") { if (event.type !== "pointercancel") finishDrawing(current); }
    else if (current.kind === "wire") finishWire(current.pending, event.clientX, event.clientY);
    else if (current.kind === "box") {
      const [x1, x2] = [Math.min(current.startX, current.x), Math.max(current.startX, current.x)];
      const [y1, y2] = [Math.min(current.startY, current.y), Math.max(current.startY, current.y)];
      const inside = graph.nodes.filter((node) => node.x < x2 && node.x + NODE_WIDTH > x1 && node.y < y2 && node.y + nodeExtent(compact) > y1).map((node) => node.id);
      // A zone must be surrounded whole, so a selection can be drawn inside it.
      const boxes = boxesOf({ nodes: [], edges: [], annotations: graph.annotations }, definitions, measureCanvas());
      const annotations = (graph.annotations ?? []).filter((item) => {
        const box = boxes.get(item.id)!;
        return item.type === "zone" ? box.x >= x1 && box.y >= y1 && box.x + box.width <= x2 && box.y + box.height <= y2
          : box.x < x2 && box.x + box.width > x1 && box.y < y2 && box.y + box.height > y1;
      }).map((item) => item.id);
      onSelectionChange({ nodes: [...new Set([...selection.nodes, ...inside])], annotations: [...new Set([...selection.annotations, ...annotations])], edge: null });
    }
  };

  const converts = useCallback((from: PinType, to: PinType, targetKind: string) => adapters(definitions, from, to, targetKind).length > 0, [definitions]);

  const openPaletteAt = (clientX: number, clientY: number) => {
    const rect = container.current!.getBoundingClientRect();
    onRequestPalette({ graph: toGraph(clientX, clientY), screen: { x: clientX - rect.left, y: clientY - rect.top } });
  };

  // ── Rendering ──────────────────────────────────────────────────────────────
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const connectedInputs = new Set(graph.edges.map((edge) => `${edge.to}:${edge.toPin}`));
  const connectedOutputs = new Set(graph.edges.map((edge) => `${edge.from}:${edge.fromPin}`));
  const pending = drag?.kind === "wire" ? drag.pending : null;
  // Large zones are drawn first, so the ones inside them stay on top.
  const zones = (graph.annotations ?? []).filter((item) => item.type === "zone").sort((a, b) => b.width * b.height - a.width * a.height);
  const texts = (graph.annotations ?? []).filter((item) => item.type !== "zone");
  const annotationItem = (item: GraphAnnotation) => <AnnotationItem key={item.id} item={item} selected={selection.annotations.includes(item.id)} editing={editing === item.id}
    onPointerDown={onAnnotationPointerDown} onResizeStart={onResizeStart} onLineEndStart={onLineEndStart} onText={onAnnotationText} onEditEnd={onEditEnd} />;
  const gridSize = GRID_DOT * view.zoom;

  return (
    <div ref={container} data-graph-canvas tabIndex={-1}
      className={`relative h-full w-full touch-none select-none overflow-hidden bg-[#09090a] outline-none ${drag?.kind === "pan" && drag.moved ? "cursor-grabbing" : ""} ${props.tool ? "cursor-crosshair [&_*]:!cursor-crosshair" : ""}`}
      style={{
        backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.08) 1px, transparent 1.2px)",
        backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px`,
      }}
      onPointerDownCapture={onPointerDownCapture} onPointerDown={onBackgroundPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onDoubleClick={(event) => { if (window.document.elementFromPoint(event.clientX, event.clientY) === container.current) openPaletteAt(event.clientX, event.clientY); }}
      onContextMenu={(event) => { event.preventDefault(); if (!(event.target as HTMLElement).closest("[data-node]")) openPaletteAt(event.clientX, event.clientY); }}
      onMouseMove={(event) => { canvasPointer.x = event.clientX; canvasPointer.y = event.clientY; }}>
      <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        {zones.map(annotationItem)}
        <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1}>
          {graph.edges.map((edge) => {
            const from = byId.get(edge.from);
            const to = byId.get(edge.to);
            const fromDefinition = from && definitions.get(from.kind);
            const toDefinition = to && definitions.get(to.kind);
            if (!from || !to || !fromDefinition || !toDefinition) return null;
            const a = pinPosition(from, fromDefinition, edge.fromPin, "out", compact);
            const b = pinPosition(to, toDefinition, edge.toPin, "in", compact);
            const type = outputType(edge.from, edge.fromPin);
            const selected = selection.edge === edge.id;
            const [source, target] = [props.results[edge.from], props.results[edge.to]];
            const state = props.stale.has(edge.to) ? "idle" : wireState(source, target, props.runningNode === edge.to);
            const wire = wireStyles[state];
            const failed = target?.status === "error" ? { result: target, id: to.id } : { result: source, id: from.id };
            const hint = [`${pinColors[type].label} · ${wire.label.toLowerCase()}`,
              state === "blocked" ? `${props.titles[failed.id]}: ${failed.result?.error ?? "error"}` : ""].filter(Boolean).join("\n");
            const path = wirePath(a.x, a.y, b.x, b.y);
            return <g key={edge.id} className="pointer-events-auto cursor-pointer"
              onPointerDown={(event) => {
                event.stopPropagation();
                if (event.altKey) { onChange({ ...graph, edges: graph.edges.filter((item) => item.id !== edge.id) }); return; }
                onSelectionChange({ ...emptySelection, edge: edge.id });
              }} data-wire-state={state}>
              <title>{hint}</title>
              <path d={path} stroke="transparent" strokeWidth={14} fill="none" />
              {selected && <path d={path} stroke="white" strokeOpacity={0.35} strokeWidth={7} fill="none" />}
              {state === "running" && <>
                <path d={path} stroke={wire.stroke} strokeOpacity={0.15} strokeWidth={8} fill="none" />
                <path d={path} stroke={wire.stroke} strokeOpacity={0.45} strokeWidth={2.25} fill="none" />
              </>}
              <path d={path} stroke={wire.stroke} strokeOpacity={wire.opacity} strokeWidth={selected || state === "running" ? 3 : 2.25} fill="none"
                strokeDasharray={state === "running" ? "10 14" : state === "idle" ? "5 5" : undefined} className={state === "running" ? "graph-wire-running" : "graph-wire"} />
              {/* A cross as well as the colour: red and green look alike to some. */}
              {state === "blocked" && <g transform={`translate(${(a.x + b.x) / 2}, ${(a.y + b.y) / 2})`}>
                <circle r={7} fill="#09090a" stroke={wire.stroke} strokeWidth={1.5} />
                <path d="M-2.5,-2.5 L2.5,2.5 M2.5,-2.5 L-2.5,2.5" stroke={wire.stroke} strokeWidth={1.75} strokeLinecap="round" />
              </g>}
            </g>;
          })}
          {drag?.kind === "wire" && (() => {
            const node = byId.get(drag.pending.node);
            const definition = node && definitions.get(node.kind);
            if (!node || !definition) return null;
            const anchor = pinPosition(node, definition, drag.pending.pin, drag.pending.direction, compact);
            const path = drag.pending.direction === "out" ? wirePath(anchor.x, anchor.y, drag.x, drag.y) : wirePath(drag.x, drag.y, anchor.x, anchor.y);
            return <path d={path} stroke="#ffffff" strokeWidth={2.25} strokeDasharray="5 5" fill="none" />;
          })()}
          {drag?.kind === "box" && <rect x={Math.min(drag.startX, drag.x)} y={Math.min(drag.startY, drag.y)}
            width={Math.abs(drag.x - drag.startX)} height={Math.abs(drag.y - drag.startY)}
            fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.6)" strokeDasharray="4 3" />}
          {drag?.kind === "draw" && drag.tool === "line" && <line x1={drag.startX} y1={drag.startY} x2={drag.x} y2={drag.y} stroke="#9ca3af" strokeWidth={2} strokeLinecap="round" />}
          {drag?.kind === "draw" && drag.tool !== "line" && <rect x={Math.min(drag.startX, drag.x)} y={Math.min(drag.startY, drag.y)}
            width={Math.abs(drag.x - drag.startX)} height={Math.abs(drag.y - drag.startY)} rx={8} fill="rgba(96,165,250,0.08)" stroke="rgba(96,165,250,0.8)" />}
        </svg>
        {texts.map(annotationItem)}
        {graph.nodes.map((node) => {
          const definition = definitions.get(node.kind);
          if (!definition) return null;
          return <NodeCard key={node.id} node={node} definition={definition} result={props.results[node.id]} running={props.runningNode === node.id} fraction={props.runningNode === node.id ? props.runningFraction : null}
            title={props.titles[node.id] ?? definition.label} summary={props.summaries[node.id] ?? ""} selected={selection.nodes.includes(node.id)}
            outputTypes={definition.outputs.map((output) => outputType(node.id, output.id))}
            connectedInputs={definition.inputs.filter((input) => connectedInputs.has(`${node.id}:${input.id}`)).map((input) => input.id)}
            connectedOutputs={definition.outputs.filter((output) => connectedOutputs.has(`${node.id}:${output.id}`)).map((output) => output.id)}
            pending={pending} converts={converts} canApply={props.canApply} applying={props.applying === node.id} compact={compact}
            onPointerDown={onNodePointerDown} onPinPointerDown={onPinPointerDown} onApply={props.onApply} />;
        })}
      </div>

      {graph.nodes.length === 0 && !graph.annotations?.length && !props.tool && <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="max-w-sm rounded-xl border border-dashed border-white/15 bg-black/40 px-6 py-5 text-center">
          <p className="text-sm font-semibold text-gray-200">Empty graph</p>
          {!props.readOnly && <p className="mt-1 text-xs text-gray-400">Right-click, double-click or press <kbd className="rounded bg-white/10 px-1">Shift</kbd>+<kbd className="rounded bg-white/10 px-1">A</kbd> to add a node. Start from a source: a database, a local folder or a CSV file.</p>}
        </div>
      </div>}

      <div data-canvas-ui className="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg border border-white/10 bg-black/70 p-1 text-gray-300 backdrop-blur" onPointerDown={(event) => event.stopPropagation()}>
        <button type="button" className="rounded p-1.5 hover:bg-white/10" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}><LuMinus className="h-3.5 w-3.5" /></button>
        <span className="w-11 text-center text-[11px] tabular-nums">{Math.round(view.zoom * 100)}%</span>
        <button type="button" className="rounded p-1.5 hover:bg-white/10" aria-label="Zoom in" onClick={() => zoomBy(1.2)}><LuPlus className="h-3.5 w-3.5" /></button>
        <button type="button" className="rounded p-1.5 hover:bg-white/10" aria-label="Frame the graph" title="Frame the graph (F)" onClick={fit}><LuMaximize className="h-3.5 w-3.5" /></button>
      </div>
      {graph.edges.length > 0 && <div aria-label="Wire colours" className="pointer-events-none absolute bottom-3 right-3 hidden items-center gap-3 rounded-lg border border-white/10 bg-black/70 px-2.5 py-1.5 text-[11px] text-gray-300 backdrop-blur md:flex">
        {(Object.keys(wireStyles) as WireState[]).map((state) => <span key={state} className="flex items-center gap-1.5">
          <svg width={18} height={4} aria-hidden="true"><line x1={0} x2={18} y1={2} y2={2} stroke={wireStyles[state].stroke} strokeOpacity={wireStyles[state].opacity}
            strokeWidth={state === "running" ? 3 : 2} strokeDasharray={state === "idle" ? "4 3" : undefined} /></svg>{wireStyles[state].label}
        </span>)}
      </div>}
    </div>
  );

  function zoomBy(factor: number) {
    const element = container.current;
    if (!element) return;
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom * factor));
    const px = element.clientWidth / 2;
    const py = element.clientHeight / 2;
    onViewChange({ zoom, x: px - ((px - view.x) * zoom) / view.zoom, y: py - ((py - view.y) * zoom) / view.zoom });
  }
}

const GRID_DOT = 24;

// ── Node ───────────────────────────────────────────────────────────────────────

type NodeCardProps = {
  node: GraphNode; definition: NodeDefinition; result?: NodeResult; running: boolean; fraction: number | null; title: string; summary: string; selected: boolean;
  outputTypes: PinType[]; connectedInputs: string[]; connectedOutputs: string[]; pending: PendingWire | null;
  /** Whether a node can be inserted between two pins that do not match. */
  converts: (from: PinType, to: PinType, targetKind: string) => boolean;
  canApply: boolean; applying: boolean; compact: boolean;
  onPointerDown: (event: ReactPointerEvent, node: GraphNode) => void;
  onPinPointerDown: (event: ReactPointerEvent, node: GraphNode, pin: string, direction: "in" | "out", type: PinType) => void;
  onApply: (nodeId: string) => void;
};

const NodeCard = memo(function NodeCard({ node, definition, result, running, fraction, title, summary, selected, outputTypes, connectedInputs, connectedOutputs, pending, converts, canApply, applying, compact, onPointerDown, onPinPointerDown, onApply }: NodeCardProps) {
  const style = categoryStyles[definition.category];
  const action = nodeAction(node, definition);
  const rows = Math.max(definition.inputs.length, definition.outputs.length);
  const status = result?.status;
  const compatible = (direction: "in" | "out", type: PinType) => !pending || pending.node === node.id || pending.direction === direction ? null
    : direction === "in" ? pinAccepts(type, pending.type) : pinAccepts(pending.type, type);

  const pinDot = (direction: "in" | "out", pin: string, type: PinType, connected: boolean, top?: number) => {
    const accepts = compatible(direction, type);
    // Dragging back from an input, the kind that receives is not this node's: the drop tells.
    const convertible = accepts === false && !!pending && (direction === "in" ? converts(pending.type, type, node.kind) : converts(type, pending.type, ""));
    return <span data-graph-pin data-node={node.id} data-pin-id={pin} data-dir={direction} data-type={type}
      title={`${pinColors[type].label}${direction === "in" ? " input" : " output"} — drag to connect, Alt-click to disconnect`}
      onPointerDown={(event) => onPinPointerDown(event, node, pin, direction, type)} style={top === undefined ? undefined : { top }}
      className={`absolute ${top === undefined ? "top-1/2" : ""} z-10 flex h-5 w-5 -translate-y-1/2 cursor-crosshair items-center justify-center ${direction === "in" ? "-left-2.5" : "-right-2.5"}`}>
      <span className={`block rounded-full border-2 transition ${top === undefined ? "h-3 w-3" : "h-2.5 w-2.5"} border-gray-200 ${connected ? "bg-gray-200" : "bg-[#09090a]"} ${convertible ? "ring-2 ring-amber-300/60" : accepts === false ? "opacity-25" : ""} ${accepts ? "scale-125 ring-2 ring-white/60" : ""}`} />
    </span>;
  };

  const preview = result?.output;
  // A row count sits in the header, short (10k); the body only says what is not a count.
  const count = status === "ok" && preview && "rows" in preview ? preview.total : null;
  // Success is the header's green light ("Connected" on hover); the body only shows what needs reading.
  const okLabel = preview?.type === "folder" ? "Folder ready" : preview?.type === "database" || preview?.type === "shopify" || preview?.type === "prestashop" || preview?.type === "mailaccount" || preview?.type === "api" ? "Connected" : "Ready";
  // The body holds the pins, and an error if there is one; settings and what the node waits for are read on hover.
  const message = status === "ok" ? "" : result?.error ?? "";
  const error = status === "error" ? message : "";

  return <div data-node={node.id}
    className={`absolute rounded-lg border bg-[#14171f]/95 shadow-[0_10px_30px_rgba(0,0,0,0.5)] ${selected ? "border-white ring-2 ring-white/30" : status === "error" ? "border-rose-400/60" : "border-white/10"}`}
    style={{ left: node.x, top: node.y, width: NODE_WIDTH }}>
    <div onPointerDown={(event) => onPointerDown(event, node)}
      className={`relative flex cursor-grab items-center gap-2 bg-gradient-to-r px-2.5 active:cursor-grabbing ${compact ? "rounded-lg" : "rounded-t-lg"} ${style.header}`} style={{ height: HEADER_HEIGHT }}
      title={[title === definition.label ? "" : definition.label, summary, message].filter(Boolean).join("\n") || undefined}>
      {compact && definition.inputs.map((input, index) => <Fragment key={`in-${input.id}`}>
        {pinDot("in", input.id, input.type, connectedInputs.includes(input.id), pinOffset(index, definition.inputs.length, true))}</Fragment>)}
      {compact && definition.outputs.map((output, index) => <Fragment key={`out-${output.id}`}>
        {pinDot("out", output.id, outputTypes[index], connectedOutputs.includes(output.id), pinOffset(index, definition.outputs.length, true))}</Fragment>)}
      <NodeIcon kind={node.kind} className="h-4 w-4 shrink-0 text-white/90" />
      <span className="min-w-0 flex-1 truncate text-xs font-semibold text-white">{title}</span>
      {count !== null && !running && <span title={`${count.toLocaleString()} ${count === 1 ? "row" : "rows"}`}
        className="shrink-0 rounded bg-black/30 px-1.5 py-px font-mono text-[10px] tabular-nums text-white/85">{compactCount(count)}</span>}
      {running ? <LuLoader className="h-3.5 w-3.5 animate-spin text-white/70" />
        : status === "error" ? <LuCircleAlert className="h-3.5 w-3.5 text-rose-200" />
          : result?.warnings?.length ? <span title={result.warnings.join("\n")}><LuTriangleAlert className="h-3.5 w-3.5 text-amber-200" /></span>
            : status === "ok" ? <span role="img" aria-label={okLabel} title={okLabel} className="h-2 w-2 rounded-full bg-emerald-300 shadow-[0_0_6px_rgba(110,231,183,0.8)]" />
              : <span role="img" aria-label="Not run" title="Not run" className="h-2 w-2 rounded-full bg-white/25" />}
      {/* Load of the running node: how far it is when its size is known, else a moving bar once it takes a while. */}
      {running && <span className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
        <span role="progressbar" aria-label="Loading" aria-valuemin={0} aria-valuemax={100} aria-valuenow={fraction === null ? undefined : Math.round(fraction * 100)}
          className={`absolute bottom-0 left-0 h-0.5 bg-white ${fraction === null ? "graph-load" : "transition-[width] duration-150"}`}
          style={fraction === null ? undefined : { width: `${fraction * 100}%` }} />
      </span>}
    </div>
    {!compact && <>
    <div className="relative" style={{ paddingTop: PIN_TOP, height: PIN_TOP + rows * PIN_ROW }} onPointerDown={(event) => onPointerDown(event, node)}>
      {Array.from({ length: rows }, (_, index) => {
        const input = definition.inputs[index];
        const output = definition.outputs[index];
        return <div key={index} className="relative flex items-center justify-between px-3 text-[11px] text-gray-300" style={{ height: PIN_ROW }}>
          {input ? <>{pinDot("in", input.id, input.type, connectedInputs.includes(input.id))}<span>{input.label}</span></> : <span />}
          {output ? <><span>{output.label}</span>{pinDot("out", output.id, outputTypes[index], connectedOutputs.includes(output.id))}</> : <span />}
        </div>;
      })}
    </div>
    {/* Each part keeps the node a whole number of grid steps high, borders included (see boxesOf). */}
    {(error || action) && <div className="px-3 pb-2 pt-1" onPointerDown={(event) => onPointerDown(event, node)}>
      {error && <p className="line-clamp-2 text-[11px] leading-4 text-rose-300" title={error}>{error}</p>}
      {action && <button type="button" disabled={!canApply || status !== "ok" || applying}
        title={!canApply ? "Save the graph first" : status !== "ok" ? "Run the graph first" : action.description}
        onPointerDown={(event) => event.stopPropagation()} onClick={() => onApply(node.id)}
        className="mt-1 block h-7 w-full rounded-md border border-white/15 bg-white/5 px-2 text-[11px] font-semibold text-gray-100 transition enabled:hover:bg-white/15 disabled:opacity-40">
        {applying ? "Working…" : action.label}
      </button>}
    </div>}
    {!(error || action) && <div className="h-1" />}
    </>}
  </div>;
});
