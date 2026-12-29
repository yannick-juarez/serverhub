import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowsPointingOutIcon, CalendarDaysIcon, LockClosedIcon, MinusIcon, PlusIcon, XMarkIcon } from "@heroicons/react/24/outline";
import type { CalendarEvent } from "../../api/calendar";
import type { Task, TaskBoard } from "../../api/tasks";
import { STATUS_LABELS } from "../../components/planning/constants";
import Checkbox from "../../ui/Checkbox";
import EmptyState from "../../ui/EmptyState";
import Select from "../../ui/Select";
import { DuePill, StatusPill } from "./CardTile";
import { buildFlow, eventKey, NODE, type FlowLink, type FlowNode } from "./graph";
import { cardClass, dueDate, formatDate, type Slot } from "./model";

type Props = {
  /** The tasks of the board, archived ones left out. */
  shown: Task[];
  /** Every task, for the requirements on other boards. */
  tasks: Task[];
  boards: TaskBoard[];
  boardId: string;
  events: CalendarEvent[];
  slots: Map<string, Slot>;
  /** Tasks kept by the filters; null without filters. */
  visible: Set<string> | null;
  blockedOf: (task: Task) => string | null;
  now: number;
  selectedId: string | null;
  onOpen: (task: Task) => void;
  /** `from` comes before `to`; keys of nodes. */
  onLink: (from: string, to: string) => void;
  onUnlink: (link: FlowLink) => void;
};
type Camera = { x: number; y: number; zoom: number };
type Point = { x: number; y: number };

const MARGIN = 40;
const clampZoom = (zoom: number) => Math.min(1.5, Math.max(0.25, zoom));
const curve = (a: Point, b: Point) => {
  const bend = Math.max(36, Math.abs(b.x - a.x) / 2);
  return `M ${a.x} ${a.y} C ${a.x + bend} ${a.y}, ${b.x - bend} ${b.y}, ${b.x} ${b.y}`;
};
const outOf = (node: Point): Point => ({ x: node.x + NODE.width, y: node.y + NODE.height / 2 });
const into = (node: Point): Point => ({ x: node.x, y: node.y + NODE.height / 2 });
const toolClass = "rounded p-1.5 text-gray-300 hover:bg-white/10 hover:text-white [&>svg]:h-4 [&>svg]:w-4";

/** Tasks as a sequence: links go from what comes first to what waits for it. */
export default function GraphView({ shown, tasks, boards, boardId, events, slots, visible, blockedOf, now, selectedId, onOpen, onLink, onUnlink }: Props) {
  const [showClosed, setShowClosed] = useState(true);
  const [pinned, setPinned] = useState<string[]>([]);
  const [selectedLink, setSelectedLink] = useState<string | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: MARGIN, y: MARGIN, zoom: 1 });
  const [drawing, setDrawing] = useState<{ from: string; to: Point; over: string | null } | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const panning = useRef<{ x: number; y: number; camera: Camera } | null>(null);

  const flow = useMemo(() => buildFlow({
    tasks, events, slots, now, pinned, shown: shown.filter((task) => showClosed || task.status === "todo" || task.status === "in_progress"),
  }), [tasks, shown, events, slots, now, pinned, showClosed]);
  const nodes = useMemo(() => new Map(flow.nodes.map((node) => [node.key, node])), [flow]);

  const fit = useCallback(() => {
    const box = viewport.current;
    if (!box || !flow.width) return;
    const zoom = Math.min(1, Math.max(0.4, Math.min((box.clientWidth - 2 * MARGIN) / flow.width, (box.clientHeight - 2 * MARGIN) / flow.height)));
    setCamera({ x: Math.max(MARGIN, (box.clientWidth - flow.width * zoom) / 2), y: MARGIN, zoom });
  }, [flow.width, flow.height]);
  // Frames everything when the board opens; later changes leave the view where it is.
  const framed = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (framed.current === boardId || !flow.nodes.length) return;
    framed.current = boardId;
    fit();
  }, [boardId, fit, flow.nodes.length]);

  const zoomAt = useCallback((factor: number, at?: Point) => setCamera((previous) => {
    const zoom = clampZoom(previous.zoom * factor);
    const box = viewport.current;
    const center = at ?? { x: (box?.clientWidth ?? 0) / 2, y: (box?.clientHeight ?? 0) / 2 };
    const ratio = zoom / previous.zoom;
    return { zoom, x: center.x - (center.x - previous.x) * ratio, y: center.y - (center.y - previous.y) * ratio };
  }), []);
  // React listens to the wheel passively: the page would zoom along.
  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) zoomAt(Math.exp(-event.deltaY * 0.005), { x: event.clientX - box.left, y: event.clientY - box.top });
      else setCamera((previous) => ({ ...previous, x: previous.x - (event.shiftKey ? event.deltaY : event.deltaX), y: previous.y - (event.shiftKey ? 0 : event.deltaY) }));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const toCanvas = (event: ReactPointerEvent): Point => {
    const box = viewport.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left - camera.x) / camera.zoom, y: (event.clientY - box.top - camera.y) / camera.zoom };
  };
  const nodeUnder = (event: ReactPointerEvent) =>
    document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-flow-node]")?.dataset.flowNode ?? null;
  /** Two events cannot be linked; nor a node to itself, nor twice. */
  const canLink = (from: string, to: string | null): to is string => !!to && from !== to && !(from.startsWith("event:") && to.startsWith("event:"))
    && !flow.links.some((link) => link.from === from && link.to === to);

  function startLink(event: ReactPointerEvent, node: FlowNode) {
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedLink(null);
    setDrawing({ from: node.key, to: toCanvas(event), over: null });
  }
  function endLink(event: ReactPointerEvent) {
    if (!drawing) return;
    const target = nodeUnder(event);
    if (canLink(drawing.from, target)) onLink(drawing.from, target);
    setDrawing(null);
  }

  const active = flow.links.find((link) => link.id === selectedLink);
  const linkable = events.filter((event) => Date.parse(event.start_at) > now && !nodes.has(eventKey(event.event_id)) && !event.task_id)
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
  const titleOf = (key: string) => { const node = nodes.get(key); return node?.kind === "task" ? node.task.title : node?.event.title ?? ""; };

  return <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/10 px-3 py-1.5 text-xs text-gray-400">
      <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 bg-gray-300" />Requirement</span>
      <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 border-t-2 border-dashed border-amber-400" />Deadline</span>
      <span className="flex items-center gap-1.5"><span className="h-0.5 w-5 bg-emerald-500" />Done</span>
      <span className="hidden text-gray-500 xl:inline">Drag the dot on the right of a task to what comes after it. Numbers give the order to work in.</span>
      <span className="ml-auto flex items-center gap-3">
        <Checkbox label="Completed" checked={showClosed} onChange={(event) => setShowClosed(event.target.checked)} />
        {linkable.length > 0 && <Select label="Add an event to link" placeholder="Add event" searchable value={null} onChange={(id: string) => setPinned((previous) => [...previous, id])}
          options={linkable.map((event) => ({ value: event.event_id, label: event.title, description: formatDate(event.start_at) }))} />}
      </span>
    </div>
    <div ref={viewport} role="group" aria-label="Graph of tasks" className={`relative min-h-0 flex-1 select-none touch-none overflow-hidden bg-[radial-gradient(rgba(255,255,255,0.07)_1px,transparent_1px)] [background-size:20px_20px] ${drawing ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing"}`}
      style={{ backgroundPosition: `${camera.x}px ${camera.y}px` }}
      onPointerDown={(event) => {
        if (event.button > 1 || (event.target as Element).closest("button, [data-link]")) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        setSelectedLink(null);
        panning.current = { x: event.clientX, y: event.clientY, camera };
      }}
      onPointerMove={(event) => {
        const start = panning.current;
        if (start) setCamera({ ...start.camera, x: start.camera.x + event.clientX - start.x, y: start.camera.y + event.clientY - start.y });
      }}
      onPointerUp={() => { panning.current = null; }} onPointerCancel={() => { panning.current = null; }}>
      {!flow.nodes.length && <div className="flex h-full items-center justify-center"><EmptyState title="No tasks to order" description="Tasks of this board appear here, linked by their requirements and deadlines." /></div>}
      <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}>
        {flow.lanes.map((lane) => <h2 key={lane.title} className="absolute whitespace-nowrap text-sm font-semibold text-gray-300" style={{ top: lane.y, left: 0 }}>{lane.title}</h2>)}
        <svg width={Math.max(1, flow.width)} height={Math.max(1, flow.height)} className="absolute left-0 top-0 overflow-visible" fill="none">
          <defs>{Object.entries({ requirement: "#d1d5db", deadline: "#fbbf24", met: "#10b981" }).map(([id, color]) =>
            <marker key={id} id={`flow-${id}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 8 4 0 8Z" fill={color} /></marker>)}</defs>
          {flow.links.map((link) => {
            const path = curve(outOf(nodes.get(link.from)!), into(nodes.get(link.to)!));
            const color = link.met ? "stroke-emerald-500" : link.kind === "deadline" ? "stroke-amber-400" : "stroke-gray-300";
            return <g key={link.id} data-link={link.id} className="cursor-pointer" onClick={() => setSelectedLink(link.id)}>
              <path d={path} stroke="transparent" strokeWidth={14} style={{ pointerEvents: "stroke" }} />
              <path d={path} className={color} strokeWidth={selectedLink === link.id ? 3 : 1.75} strokeDasharray={link.kind === "deadline" ? "6 5" : undefined}
                markerEnd={`url(#flow-${link.met ? "met" : link.kind})`} opacity={link.met && selectedLink !== link.id ? 0.6 : 1} />
            </g>;
          })}
          {drawing && <path d={curve(outOf(nodes.get(drawing.from) ?? drawing.to), drawing.to)} className="stroke-white" strokeWidth={2} strokeDasharray="4 4" />}
        </svg>
        {flow.nodes.map((node) => {
          const target = drawing?.over === node.key && canLink(drawing.from, node.key);
          const faded = drawing && drawing.from !== node.key && !canLink(drawing.from, node.key);
          return <div key={node.key} data-flow-node={node.key} className={`absolute ${faded ? "opacity-40" : ""}`} style={{ left: node.x, top: node.y, width: NODE.width, height: NODE.height }}>
            {node.kind === "task"
              ? <TaskNode task={node.task} order={node.order} board={node.task.board_id === boardId ? null : boards.find((board) => board.board_id === node.task.board_id)?.name ?? null}
                column={boards.flatMap((board) => board.lists).find((list) => list.list_id === node.task.list_id)?.name ?? STATUS_LABELS[node.task.status]}
                due={dueDate(node.task, events)} slot={slots.get(node.task.task_id)} blocked={blockedOf(node.task)} now={now}
                active={target || selectedId === node.task.task_id} dimmed={!!visible && !visible.has(node.task.task_id)} onOpen={() => onOpen(node.task)} />
              : <div className={`flex h-full flex-col justify-center gap-1 rounded-xl border bg-[#17111f] px-3 ${target ? "border-white" : "border-purple-400/30"}`}>
                <span className="flex items-center gap-1.5 text-[11px] text-purple-200"><CalendarDaysIcon className="h-3.5 w-3.5 shrink-0" />{formatDate(node.event.start_at)}</span>
                <span className="line-clamp-2 text-[13px] leading-snug text-gray-100">{node.event.title}</span>
              </div>}
            <button type="button" tabIndex={-1} aria-label={`Link ${titleOf(node.key)} to what comes after it`} title="Drag to what comes after it"
              onPointerDown={(event) => startLink(event, node)}
              onPointerMove={(event) => { if (drawing) setDrawing({ ...drawing, to: toCanvas(event), over: nodeUnder(event) }); }}
              onPointerUp={endLink} onPointerCancel={() => setDrawing(null)}
              className="absolute -right-2.5 top-1/2 flex h-5 w-5 -translate-y-1/2 cursor-crosshair touch-none items-center justify-center">
              <span className="h-3 w-3 rounded-full border-2 border-gray-300 bg-black hover:bg-white" />
            </button>
          </div>;
        })}
        {active && (() => {
          const [a, b] = [outOf(nodes.get(active.from)!), into(nodes.get(active.to)!)];
          return <button type="button" onClick={() => { onUnlink(active); setSelectedLink(null); }}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 whitespace-nowrap rounded-md border border-white/20 bg-neutral-900 px-2 py-1 text-xs text-gray-100 hover:bg-neutral-800"
            style={{ left: (a.x + b.x) / 2, top: (a.y + b.y) / 2 }}>
            <XMarkIcon className="h-3.5 w-3.5" />{active.kind === "deadline" ? "Remove deadline" : "Remove requirement"}
          </button>;
        })()}
      </div>
      <div className="absolute bottom-3 left-3 flex items-center rounded-lg border border-white/10 bg-black p-0.5">
        <button type="button" aria-label="Zoom out" title="Zoom out" className={toolClass} onClick={() => zoomAt(1 / 1.25)}><MinusIcon /></button>
        <span className="w-10 text-center text-xs tabular-nums text-gray-400">{Math.round(camera.zoom * 100)}%</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" className={toolClass} onClick={() => zoomAt(1.25)}><PlusIcon /></button>
        <button type="button" aria-label="Show everything" title="Show everything" className={toolClass} onClick={fit}><ArrowsPointingOutIcon /></button>
      </div>
    </div>
  </div>;
}

function TaskNode({ task, order, board, column, due, slot, blocked, now, active, dimmed, onOpen }: {
  task: Task; order: number | null; board: string | null; column: string; due: string | null; slot?: Slot; blocked: string | null; now: number;
  active: boolean; dimmed: boolean; onOpen: () => void;
}) {
  const closed = order === null;
  // Planned after what it was due for.
  const late = !closed && !!due && !!slot && slot.start > due;
  return <button type="button" onClick={onOpen}
    className={`flex h-full w-full flex-col justify-between gap-1 overflow-hidden p-3 ${cardClass} ${active ? "border-white/60 bg-[#1f1f1f]" : "border-white/15 bg-[#0e0e0e] hover:border-white/30 hover:bg-[#161616]"} ${dimmed ? "opacity-30" : ""}`}>
    <span className="flex w-full items-baseline gap-2">
      {order !== null && <span title="Order to work in" className="shrink-0 font-mono tabular-nums text-gray-400">{order}</span>}
      <span title={task.title} className={`min-w-0 flex-1 truncate text-[13px] font-semibold ${closed ? "text-gray-400" : "text-gray-100"}`}>{task.title}</span>
      {task.color && <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: task.color }} />}
    </span>
    <span className="flex w-full items-center gap-1.5 truncate text-[11px] tabular-nums text-gray-500 [&_svg]:h-3.5 [&_svg]:w-3.5 [&_svg]:shrink-0">
      {!closed && slot && task.status === "todo" ? <span title={late ? "Planned after its deadline" : slot.planned ? "Planned" : "Suggested slot"} className={`flex items-center gap-1 ${late ? "text-rose-300" : slot.planned ? "text-sky-300" : ""}`}>
        <CalendarDaysIcon />{slot.planned ? "" : "~"}{formatDate(slot.start)}</span> : closed && task.completed_at ? <span>{formatDate(task.completed_at)}</span> : null}
      {board && <span className="truncate">{board}</span>}
    </span>
    <span className="flex w-full min-w-0 items-center gap-1 overflow-hidden">
      <StatusPill status={task.status}>{column}</StatusPill>
      {due && !closed && <DuePill task={task} due={due} now={now} />}
      {blocked && <LockClosedIcon title={blocked} className="ml-auto h-3.5 w-3.5 shrink-0 text-amber-200" />}
    </span>
  </button>;
}
