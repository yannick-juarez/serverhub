import { memo, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { GraphAnnotation } from "../../api/graphs";
import { ZONE_HEADER, annotationColors, lineEnds, textLook } from "./annotations";

type Line = Extract<GraphAnnotation, { type: "line" }>;
export type Corner = "nw" | "ne" | "sw" | "se" | "e";
const handles: Record<Corner, string> = {
  nw: "-left-1.5 -top-1.5 cursor-nwse-resize", ne: "-right-1.5 -top-1.5 cursor-nesw-resize",
  sw: "-bottom-1.5 -left-1.5 cursor-nesw-resize", se: "-bottom-1.5 -right-1.5 cursor-nwse-resize",
  e: "-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize",
};

type Props = {
  item: GraphAnnotation; selected: boolean; editing: boolean;
  onPointerDown: (event: ReactPointerEvent, item: GraphAnnotation) => void;
  onResizeStart: (event: ReactPointerEvent, item: GraphAnnotation, corner: Corner) => void;
  /** `end`: 0 is the left end of the line, 1 the right one. */
  onLineEndStart: (event: ReactPointerEvent, item: Line, end: 0 | 1) => void;
  onText: (item: GraphAnnotation, value: string) => void;
  onEditEnd: (item: GraphAnnotation) => void;
};

/** A zone, text, note or line on the canvas. Only a zone's title bar catches the pointer: its inside stays canvas. */
const AnnotationItem = memo(function AnnotationItem({ item, selected, editing, onPointerDown, onResizeStart, onLineEndStart, onText, onEditEnd }: Props) {
  const { hex, ink } = annotationColors[item.color];
  const ring = selected ? "ring-2 ring-white/70" : "";
  if (item.type === "line") {
    const ends = lineEnds(item).map((end) => ({ x: end.x - item.x, y: end.y - item.y }));
    const shape = { x1: ends[0].x, y1: ends[0].y, x2: ends[1].x, y2: ends[1].y, strokeLinecap: "round" as const };
    const dash = item.stroke === "dashed" ? `${item.thickness * 3 + 2} ${item.thickness * 2 + 4}` : undefined;
    return <svg data-annotation={item.id} data-type="line" width={1} height={1} className="pointer-events-none absolute overflow-visible" style={{ left: item.x, top: item.y }}>
      <g className="cursor-grab active:cursor-grabbing" style={{ pointerEvents: "stroke" }} onPointerDown={(event) => onPointerDown(event, item)}>
        <line {...shape} stroke={selected ? "rgba(255,255,255,0.3)" : "transparent"} strokeWidth={Math.max(selected ? 0 : 14, item.thickness + 8)} />
        <line {...shape} stroke={hex} strokeWidth={item.thickness} strokeDasharray={dash} />
      </g>
      {selected && ends.map((end, index) => <circle key={index} data-line-end={index} cx={end.x} cy={end.y} r={Math.max(6, item.thickness / 2 + 3)} fill="white" stroke="black"
        className="pointer-events-auto cursor-move" onPointerDown={(event) => onLineEndStart(event, item, index as 0 | 1)} />)}
    </svg>;
  }
  const corners: Corner[] = !selected || editing ? [] : item.type === "text" ? ["e"] : ["nw", "ne", "sw", "se"];
  const grips = corners.map((corner) => <span key={corner} data-resize={corner} onPointerDown={(event) => onResizeStart(event, item, corner)}
    className={`pointer-events-auto absolute z-10 h-3 w-3 rounded-sm border border-black bg-white ${handles[corner]}`} />);
  const field = {
    autoFocus: true, "aria-label": item.type === "zone" ? "Zone title" : "Text",
    onPointerDown: (event: ReactPointerEvent) => event.stopPropagation(),
    onBlur: () => onEditEnd(item),
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === "Escape" || (item.type === "zone" && event.key === "Enter")) { event.preventDefault(); event.currentTarget.blur(); }
    },
  };

  if (item.type === "zone") return <div data-annotation={item.id} data-type="zone" className={`pointer-events-none absolute rounded-xl border ${ring}`}
    style={{ left: item.x, top: item.y, width: item.width, height: item.height, borderColor: `${hex}66`, backgroundColor: `${hex}12` }}>
    <div className="pointer-events-auto flex cursor-grab items-center rounded-t-[11px] px-3 active:cursor-grabbing" onPointerDown={(event) => onPointerDown(event, item)}
      title="Drag to move the zone and what it holds (Alt: the zone alone), double-click to rename" style={{ height: ZONE_HEADER, backgroundColor: `${hex}26`, color: ink }}>
      {editing ? <input {...field} value={item.title} maxLength={200} placeholder="Zone title" onChange={(event) => onText(item, event.target.value)}
        className="w-full bg-transparent text-sm font-semibold outline-none placeholder:text-white/40" />
        : <span className={`truncate text-sm font-semibold ${item.title ? "" : "opacity-50"}`}>{item.title || "Zone"}</span>}
    </div>
    {item.text && <p className="overflow-hidden whitespace-pre-wrap break-words px-3 pt-2 text-xs leading-[18px] text-gray-300" style={{ maxHeight: item.height - ZONE_HEADER }}>{item.text}</p>}
    {grips}
  </div>;

  const look = textLook(item);
  const type: CSSProperties = { fontSize: look.font, lineHeight: `${look.line}px`, fontWeight: look.weight, color: item.type === "note" || item.color === "gray" ? "#f3f4f6" : ink };
  const placeholder = item.type === "note" ? "Write a note…" : "Text";
  return <div data-annotation={item.id} data-type={item.type} onPointerDown={(event) => onPointerDown(event, item)}
    className={`absolute cursor-grab active:cursor-grabbing ${item.type === "note" ? "rounded-lg border px-3 py-2 shadow-[0_6px_20px_rgba(0,0,0,0.4)]" : "rounded"} ${ring}`}
    style={{ left: item.x, top: item.y, width: item.width, ...type,
      ...(item.type === "note" ? { minHeight: item.height, borderColor: `${hex}66`, backgroundImage: `linear-gradient(${hex}24, ${hex}24)`, backgroundColor: "#14171f" } : {}) }}>
    {/* The text keeps the box at its height while the field over it is typed in. */}
    <div className={`min-h-[1lh] whitespace-pre-wrap break-words ${editing ? "invisible" : item.text ? "" : "opacity-40"}`}>{editing ? `${item.text}\u200b` : item.text || placeholder}</div>
    {editing && <textarea {...field} value={item.text} maxLength={4000} placeholder={placeholder} onChange={(event) => onText(item, event.target.value)}
      className={`absolute inset-0 h-full w-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-white/30 ${item.type === "note" ? "px-3 py-2" : ""}`}
      style={{ font: "inherit", color: "inherit" }} />}
    {grips}
  </div>;
});
export default AnnotationItem;
