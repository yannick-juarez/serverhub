import { useState, type ReactNode } from "react";
import {
  LuAlignCenterHorizontal, LuAlignCenterVertical, LuAlignEndHorizontal, LuAlignEndVertical, LuAlignHorizontalSpaceBetween, LuAlignStartHorizontal,
  LuAlignStartVertical, LuAlignVerticalSpaceBetween, LuBold, LuSquareDashed, LuCopy, LuTrash2, LuWandSparkles, LuX,
} from "react-icons/lu";
import type { AnnotationColor, GraphAnnotation, ZoneDirection } from "../../api/graphs";
import Button from "../../ui/Button";
import SegmentedControl from "../../ui/SegmentedControl";
import { FONT_SIZES, THICKNESS, annotationColors, annotationIcons, annotationLabels, isBold, textLook, textSizes, type AnnotationPatch } from "./annotations";
import type { Arrangement } from "./layout";

const arrangements: { how: Arrangement; label: string; keys: string; icon: ReactNode }[] = [
  { how: "left", label: "Align left", keys: "Alt+A", icon: <LuAlignStartVertical /> },
  { how: "center", label: "Align horizontal centers", keys: "Alt+H", icon: <LuAlignCenterVertical /> },
  { how: "right", label: "Align right", keys: "Alt+D", icon: <LuAlignEndVertical /> },
  { how: "top", label: "Align top", keys: "Alt+W", icon: <LuAlignStartHorizontal /> },
  { how: "middle", label: "Align vertical centers", keys: "Alt+V", icon: <LuAlignCenterHorizontal /> },
  { how: "bottom", label: "Align bottom", keys: "Alt+S", icon: <LuAlignEndHorizontal /> },
  { how: "spread-x", label: "Distribute horizontally", keys: "Alt+Shift+H", icon: <LuAlignHorizontalSpaceBetween /> },
  { how: "spread-y", label: "Distribute vertically", keys: "Alt+Shift+V", icon: <LuAlignVerticalSpaceBetween /> },
];
const heading = "text-[11px] font-semibold uppercase tracking-wide text-gray-400";
const field = "w-full rounded-md border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-gray-100 outline-none transition placeholder:text-gray-600 focus:border-white/40";

function Swatches({ value, onChange }: { value: AnnotationColor | null; onChange: (color: AnnotationColor) => void }) {
  return <div role="group" aria-label="Color" className="flex gap-2">
    {(Object.keys(annotationColors) as AnnotationColor[]).map((color) => <button key={color} type="button" aria-label={annotationColors[color].label} title={annotationColors[color].label}
      aria-pressed={value === color} onClick={() => onChange(color)} style={{ backgroundColor: annotationColors[color].hex }}
      className={`h-5 w-5 rounded-full ring-offset-2 ring-offset-zinc-950 ${value === color ? "ring-2 ring-white" : "hover:ring-2 hover:ring-white/40"}`} />)}
  </div>;
}

/** Shown when several items are selected. `movable` counts those that move on their own (a zone counts for its contents). */
export function SelectionPanel({ count, movable, autoLayout, colors, chips, onArrange, onTidy, onGroup, onColor, onDuplicate, onDelete }: {
  count: number; movable: number; autoLayout: boolean;
  /** Colours of the selected annotations; empty when only nodes are selected. */
  colors: AnnotationColor[]; chips: ReactNode;
  onArrange: (how: Arrangement) => void; onTidy: () => void; onGroup: () => void; onColor: (color: AnnotationColor) => void; onDuplicate: () => void; onDelete: () => void;
}) {
  return <aside aria-label="Selection" className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-l border-white/10 bg-zinc-950 p-3 text-xs text-gray-300">
    <p className="font-semibold">{count} items selected</p>
    <section className="space-y-1.5">
      <h3 className={heading}>Align and distribute</h3>
      <div className="grid w-fit grid-cols-3 gap-1">
        {arrangements.map(({ how, label, keys, icon }) => {
          const needed = how.startsWith("spread") ? 3 : 2;
          return <button key={how} type="button" aria-label={label} disabled={autoLayout || movable < needed} onClick={() => onArrange(how)}
            title={autoLayout ? "Auto layout places the items" : movable < needed ? `${label}: select ${needed} items` : `${label} (${keys})`}
            className="rounded-md border border-white/10 p-2 transition enabled:hover:bg-white/10 disabled:opacity-30 [&>svg]:h-4 [&>svg]:w-4">{icon}</button>;
        })}
      </div>
      {autoLayout && <p className="text-[11px] text-gray-500">Auto layout places the items. Turn it off to align them yourself.</p>}
    </section>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" onClick={onGroup} title="Draw a zone around the selection (Ctrl+G)"><LuSquareDashed className="h-3.5 w-3.5" />Group in a zone</Button>
      {!autoLayout && <Button size="sm" variant="secondary" onClick={onTidy} title="Arrange the selection along its wires (L)"><LuWandSparkles className="h-3.5 w-3.5" />Tidy</Button>}
    </div>
    {colors.length > 0 && <section className="space-y-1.5"><h3 className={heading}>Annotation color</h3>
      <Swatches value={colors.every((color) => color === colors[0]) ? colors[0] : null} onChange={onColor} /></section>}
    <div className="flex flex-wrap gap-1">{chips}</div>
    <div className="flex gap-2">
      <Button size="sm" variant="secondary" onClick={onDuplicate}>Duplicate</Button>
      <Button size="sm" variant="destructive" onClick={onDelete}>Delete</Button>
    </div>
  </aside>;
}

/** A number typed freely; it applies once it is within its limits, and falls back to the last good one. */
function NumberField({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return <label className="flex items-center gap-2"><span className={heading}>{label}</span>
    <input type="number" aria-label={label} min={min} max={max} value={typed ?? value} onBlur={() => setTyped(null)} onChange={(event) => {
      setTyped(event.target.value);
      const next = Math.round(Number(event.target.value));
      if (event.target.value && next >= min && next <= max) onChange(next);
    }} className={`${field} !w-16 tabular-nums`} /><span className="text-gray-500">px</span></label>;
}

/** Settings of the selected zone, text, note or line. */
export function AnnotationPanel({ item, detected, onChange, onDirection, onTidy, onDuplicate, onDelete, onClose }: {
  item: GraphAnnotation; onChange: (patch: AnnotationPatch) => void;
  /** Zones: the direction read from where the contents are, null with fewer than two. */
  detected: ZoneDirection | null;
  /** Undefined: detected. */
  onDirection: (direction: ZoneDirection | undefined) => void;
  /** Absent when auto layout does it. */
  onTidy?: () => void;
  onDuplicate: () => void; onDelete: () => void; onClose: () => void;
}) {
  const Icon = annotationIcons[item.type];
  return <aside aria-label={`${annotationLabels[item.type]} settings`} className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-l border-white/10 bg-zinc-950 p-3 text-xs text-gray-300">
    <header className="flex items-center gap-2">
      <Icon className="h-4 w-4" /><h2 className="flex-1 text-sm font-semibold text-white">{annotationLabels[item.type]}</h2>
      <button type="button" aria-label="Close" onClick={onClose} className="rounded p-1 text-gray-400 hover:bg-white/10 hover:text-white"><LuX className="h-4 w-4" /></button>
    </header>
    {item.type === "zone" && <label className="block space-y-1.5"><span className={heading}>Title</span>
      <input value={item.title} maxLength={200} placeholder="Zone title" onChange={(event) => onChange({ title: event.target.value })} className={field} /></label>}
    {item.type !== "line" && <label className="block space-y-1.5"><span className={heading}>{item.type === "zone" ? "Description" : "Text"}</span>
      <textarea value={item.text} maxLength={4000} rows={6} placeholder={item.type === "zone" ? "What this part of the graph does" : ""}
        onChange={(event) => onChange({ text: event.target.value })} className={`${field} resize-y`} /></label>}
    {item.type === "text" && <SegmentedControl label="Style" value={item.size} onChange={(size) => onChange({ size, fontSize: undefined, bold: undefined })}
      options={(Object.keys(textSizes) as (keyof typeof textSizes)[]).map((value) => ({ value, label: textSizes[value].label }))} />}
    {(item.type === "text" || item.type === "note") && <div className="flex items-center gap-3">
      <NumberField label="Size" value={textLook(item).font} {...FONT_SIZES} onChange={(fontSize) => onChange({ fontSize })} />
      <button type="button" aria-label="Bold" title="Bold (Ctrl+B)" aria-pressed={isBold(item)} onClick={() => onChange({ bold: !isBold(item) })}
        className={`rounded-md border border-white/10 p-1.5 ${isBold(item) ? "bg-white text-black" : "hover:bg-white/10"}`}><LuBold className="h-4 w-4" /></button>
    </div>}
    {item.type === "zone" && <section className="space-y-1.5">
      <SegmentedControl label="Direction" value={item.direction ?? "auto"} onChange={(value) => onDirection(value === "auto" ? undefined : value)}
        options={[{ value: "auto", label: "Auto" }, { value: "horizontal", label: "Horizontal" }, { value: "vertical", label: "Vertical" }]} />
      {!item.direction && <p className="text-[11px] text-gray-500">{detected ? `Detected: ${detected}.` : "Detected once the zone holds two items."}</p>}
      {onTidy && <Button size="sm" variant="secondary" onClick={onTidy} title="Arrange what the zone holds (L)"><LuWandSparkles className="h-3.5 w-3.5" />Tidy the zone</Button>}
    </section>}
    {item.type === "line" && <>
      <SegmentedControl label="Stroke" value={item.stroke} onChange={(stroke) => onChange({ stroke })} options={[{ value: "solid", label: "Solid" }, { value: "dashed", label: "Dashed" }]} />
      <NumberField label="Thickness" value={item.thickness} {...THICKNESS} onChange={(thickness) => onChange({ thickness })} />
    </>}
    <section className="space-y-1.5"><h3 className={heading}>Color</h3><Swatches value={item.color} onChange={(color) => onChange({ color })} /></section>
    <div className="flex gap-2">
      <Button size="sm" variant="secondary" onClick={onDuplicate}><LuCopy className="h-3.5 w-3.5" />Duplicate</Button>
      <Button size="sm" variant="destructive" onClick={onDelete}><LuTrash2 className="h-3.5 w-3.5" />Delete</Button>
    </div>
    {item.type === "zone" && <p className="text-[11px] text-gray-500">Moving a zone moves the nodes inside it. Deleting it keeps them.</p>}
  </aside>;
}
