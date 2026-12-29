import { useEffect, useRef, useState, type ReactElement } from "react";
import { createPortal } from "react-dom";
import { LuCircle, LuCrosshair, LuEye, LuEyeOff, LuList, LuMapPin, LuMousePointer2, LuPentagon, LuRedo2, LuRuler, LuSave, LuSquare, LuTrash2, LuUndo2, LuX } from "react-icons/lu";
import IconButton from "../../../ui/IconButton";
import { ANNOTATION_COLORS, type AnnotationTool } from "../annotations/model";
import type { MapAnnotations } from "../annotations/useMapAnnotations";
import ToolbarButton from "./ToolbarButton";

export const ANNOTATION_TOOLS: { tool: AnnotationTool; label: string; hint: string; icon: ReactElement }[] = [
  { tool: "select", label: "Select and edit", hint: "Click an annotation to select it, then drag it or its handles", icon: <LuMousePointer2 /> },
  { tool: "point", label: "Place points", hint: "Click to place a point", icon: <LuMapPin /> },
  { tool: "coordinates", label: "Show coordinates", hint: "Click to write the coordinates of a place", icon: <LuCrosshair /> },
  { tool: "circle", label: "Draw a circle", hint: "Click the centre, then the edge", icon: <LuCircle /> },
  { tool: "rectangle", label: "Draw a rectangle", hint: "Click two opposite corners", icon: <LuSquare /> },
  { tool: "polygon", label: "Draw a polygon", hint: "Click each corner, then double-click or press Enter", icon: <LuPentagon /> },
  { tool: "measure", label: "Measure a distance", hint: "Click each step, then double-click or press Enter", icon: <LuRuler /> },
];

const ACTIVE = "border-orange-300/60 bg-orange-300/30 text-orange-100";
const INACTIVE = "border-transparent text-gray-200 hover:bg-white/10";
const DISABLED = "disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent";
const Separator = () => <span aria-hidden="true" className="my-0.5 h-px w-6 shrink-0 bg-white/15" />;

function ColorButton({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !popup.current?.contains(event.target) && !button.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", escape, true); };
  }, [open]);
  const bounds = open ? button.current?.getBoundingClientRect() : undefined;
  return <>
    <button ref={button} type="button" aria-label="Colour" title="Colour" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((previous) => !previous)}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent hover:bg-white/10">
      <span className="h-4 w-4 rounded-full border border-white/70" style={{ backgroundColor: value }} />
    </button>
    {/* In the body: the toolbar would cut it, even fixed (its blur makes it the containing block). */}
    {open && bounds && createPortal(<div ref={popup} className="fixed z-[1200] rounded-lg border border-white/10 bg-black/90 p-2 shadow-xl" style={{ left: bounds.right + 8, top: bounds.top - 4 }}>
      <ColorSwatches value={value} onChange={(color) => { onChange(color); setOpen(false); }} />
    </div>, document.body)}
  </>;
}

export function ColorSwatches({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return <div role="radiogroup" aria-label="Colour" className="flex gap-1.5">
    {ANNOTATION_COLORS.map((color) => <button key={color} type="button" role="radio" aria-checked={color === value} aria-label={color} title={color} onClick={() => onChange(color)}
      className={`h-5 w-5 rounded-full border-2 transition ${color === value ? "border-white" : "border-black/40 hover:border-white/50"}`} style={{ backgroundColor: color }} />)}
  </div>;
}

/** Vertical toolbar on the left of the globe while annotating. */
export default function AnnotationToolbar({ map, onSave, onClose }: { map: MapAnnotations; onSave: () => void; onClose: () => void }) {
  const { tool, selected } = map;
  return <div role="toolbar" aria-label="Annotation tools" aria-orientation="vertical"
    className="pointer-events-auto absolute left-2 top-[calc(var(--globe-top,2.75rem)+0.5rem)] z-50 flex max-h-[calc(100%-var(--globe-top,2.75rem)-1rem-var(--globe-bottom,0px))] flex-col items-center gap-1 overflow-y-auto overflow-x-hidden rounded-lg border border-white/10 bg-black/70 p-1 backdrop-blur-md [scrollbar-width:none]">
    {ANNOTATION_TOOLS.map((item, index) => <ToolbarButton key={item.tool} shortcut={String(index + 1)} icon={item.icon} active={tool === item.tool}
      activeClassName={ACTIVE} inactiveClassName={INACTIVE} aria-label={item.label} aria-pressed={tool === item.tool} title={item.label} onClick={() => map.setTool(item.tool)} />)}
    <Separator />
    <ColorButton value={selected?.color ?? map.color} onChange={(color) => {
      map.setColor(color);
      if (selected) map.update({ ...selected, color });
    }} />
    <IconButton icon={<LuUndo2 />} inactiveClassName={INACTIVE} className={DISABLED} disabled={!map.canUndo} onClick={() => map.undo()} aria-label="Undo" title="Undo (Ctrl+Z)" />
    <IconButton icon={<LuRedo2 />} inactiveClassName={INACTIVE} className={DISABLED} disabled={!map.canRedo} onClick={() => map.redo()} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" />
    <IconButton icon={<LuTrash2 />} inactiveClassName={INACTIVE} className={DISABLED} disabled={!selected} onClick={() => selected && map.remove(selected.id)} aria-label="Delete the selected annotation" title="Delete (Del)" />
    <Separator />
    <IconButton icon={<LuList />} active={map.panelOpen} activeClassName={ACTIVE} inactiveClassName={INACTIVE} onClick={() => map.setPanelOpen(!map.panelOpen)}
      aria-label="List of annotations" aria-pressed={map.panelOpen} title="List of annotations" />
    <IconButton icon={map.visible ? <LuEye /> : <LuEyeOff />} inactiveClassName={INACTIVE} onClick={() => map.setVisible(!map.visible)}
      aria-label="Show annotations" aria-pressed={map.visible} title={map.visible ? "Hide annotations" : "Show annotations"} />
    {!map.filePath && <IconButton icon={<LuSave />} inactiveClassName={INACTIVE} className={DISABLED} disabled={!map.filesEnabled || !map.annotations.length} onClick={onSave}
      aria-label="Save as a map file" title={map.filesEnabled ? "Save as a map file" : "Turn on the Files app to save maps"} />}
    <IconButton icon={<LuX />} inactiveClassName={INACTIVE} onClick={onClose} aria-label="Close annotation tools" title="Close" />
  </div>;
}
