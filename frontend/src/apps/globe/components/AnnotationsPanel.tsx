import { useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { LuCircle, LuEye, LuEyeOff, LuMapPin, LuPentagon, LuRuler, LuSquare } from "react-icons/lu";
import { ContextMenuButton, type ContextMenuItems } from "../../../ui/ContextMenu";
import PanelWindow from "../../../ui/PanelWindow";
import { anchorOf, annotationTitle, areaOf, formatArea, formatCoordinates, formatDistance, isZone, lengthOf, parseCoordinates, setRotation, type Annotation, type AnnotationKind } from "../annotations/model";
import type { MapAnnotations } from "../annotations/useMapAnnotations";
import { ColorSwatches } from "./AnnotationToolbar";

export const KIND_ICONS: Record<AnnotationKind, ReactElement> = {
  point: <LuMapPin />, line: <LuRuler />, circle: <LuCircle />, rectangle: <LuSquare />, polygon: <LuPentagon />,
};
const inputClass = "w-full rounded-md border border-white/10 bg-black/40 px-2 py-1 text-xs text-gray-100 outline-none placeholder:text-gray-500 focus:border-orange-300/50 aria-[invalid=true]:border-rose-400/70";

const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-[11px] text-gray-400"><span className="mb-0.5 block">{label}</span>{children}</label>;

/** Applied on Enter or when leaving the field, once `read` accepts the text. */
function ValueField({ label, value, read }: { label: string; value: string; read: (text: string) => boolean }) {
  const [text, setText] = useState(value);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { setText(value); setInvalid(false); }, [value]);
  const apply = () => { if (text !== value) setInvalid(!read(text)); };
  return <Field label={label}><input className={`${inputClass} tabular-nums`} value={text} aria-invalid={invalid} onChange={(event) => { setText(event.target.value); setInvalid(false); }}
    onBlur={apply} onKeyDown={(event) => { if (event.key === "Enter") apply(); }} /></Field>;
}

function Editor({ item, map }: { item: Annotation; map: MapAnnotations }) {
  const facts: [string, string][] = [
    ...(item.kind === "line" ? [["Distance", formatDistance(lengthOf(item))], ["Points", String(item.points.length)]] as [string, string][] : []),
    ...(isZone(item.kind) ? [["Area", formatArea(areaOf(item))], ["Perimeter", formatDistance(lengthOf(item))]] as [string, string][] : []),
    ...(item.kind === "rectangle" || item.kind === "polygon" ? [["Centre", formatCoordinates(anchorOf(item), map.format)]] as [string, string][] : []),
    ...(item.kind === "point" && map.format === "dms" ? [["Position", formatCoordinates(item.points[0], "dms")]] as [string, string][] : []),
  ];
  const nameInput = useRef<HTMLInputElement>(null);
  const { namingId, namingDone } = map;
  useEffect(() => {
    if (namingId !== item.id) return;
    nameInput.current?.focus();
    nameInput.current?.select();
    namingDone();
  }, [namingId, namingDone, item.id]);
  return <div className="space-y-2 border-t border-white/10 p-2">
    <Field label="Name"><input ref={nameInput} className={inputClass} onKeyDown={(event) => { if (event.key === "Enter" || event.key === "Escape") event.currentTarget.blur(); }} value={item.name} maxLength={200} placeholder={annotationTitle({ ...item, name: "" })}
      onChange={(event) => map.update({ ...item, name: event.target.value }, `name:${item.id}`)} /></Field>
    {(item.kind === "point" || item.kind === "circle") && <ValueField label={`${item.kind === "circle" ? "Centre" : "Position"} (latitude, longitude)`} value={formatCoordinates(item.points[0])} read={(text) => {
      const position = parseCoordinates(text);
      if (position) map.update({ ...item, points: [position] });
      return !!position;
    }} />}
    {item.kind === "circle" && <ValueField label="Radius (m)" value={String(Number((item.radius ?? 0).toFixed(1)))} read={(text) => {
      const radius = Number(text.trim().replace(",", "."));
      const valid = text.trim() !== "" && radius > 0 && radius <= 10_000_000;
      if (valid) map.update({ ...item, radius });
      return valid;
    }} />}
    {item.kind === "rectangle" && <ValueField label="Rotation (°)" value={String(Number((item.rotation ?? 0).toFixed(1)))} read={(text) => {
      const rotation = Number(text.trim().replace(",", "."));
      const valid = text.trim() !== "" && Number.isFinite(rotation);
      if (valid) map.update(setRotation(item, rotation));
      return valid;
    }} />}
    {facts.length > 0 && <dl className="space-y-0.5 text-xs">{facts.map(([label, value]) => <div key={label} className="flex justify-between gap-2">
      <dt className="text-gray-400">{label}</dt><dd className="text-right tabular-nums text-gray-100">{value}</dd></div>)}</dl>}
    <ColorSwatches value={item.color} onChange={(color) => { map.setColor(color); map.update({ ...item, color }); }} />
    <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-200">
      <input type="checkbox" className="accent-orange-400" checked={item.details} onChange={(event) => map.update({ ...item, details: event.target.checked })} />
      {item.kind === "point" ? "Show coordinates on the map" : "Show measurements on the map"}
    </label>
    <Field label="Note"><textarea className={`${inputClass} resize-y`} rows={2} maxLength={5000} value={item.note}
      onChange={(event) => map.update({ ...item, note: event.target.value }, `note:${item.id}`)} /></Field>
  </div>;
}

/** Every annotation of the map, and the details of the selected one. */
export default function AnnotationsPanel({ map, menuFor, onFocus }: {
  map: MapAnnotations; menuFor: (item: Annotation) => ContextMenuItems; onFocus: (item: Annotation) => void;
}) {
  const { annotations, selected } = map;
  const list = useRef<HTMLUListElement>(null);
  const selectedId = selected?.id;
  useEffect(() => {
    if (selectedId) list.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);
  return <PanelWindow title={`Annotations${annotations.length ? ` (${annotations.length})` : ""}`} onClose={() => map.setPanelOpen(false)}
    className="pointer-events-auto flex max-h-[calc(100vh-7rem-var(--globe-top,2.75rem)-var(--globe-bottom,0px))] w-72 flex-col overflow-hidden rounded-lg border border-white/10 bg-black/70 backdrop-blur-md max-sm:w-full"
    headerClassName="px-2 py-1.5" bodyClassName="flex min-h-0 flex-1 flex-col overflow-y-auto">
    {annotations.length === 0 && <p className="p-3 text-xs text-gray-400">Nothing drawn yet. Pick a tool on the left, or right-click the map.</p>}
    <ul ref={list} className="max-h-60 shrink-0 overflow-y-auto p-1">
      {annotations.map((item) => {
        const active = item.id === selectedId, title = annotationTitle(item);
        return <li key={item.id} data-selected={active} className={`flex items-center gap-1 rounded pr-1 ${active ? "bg-white/10" : "hover:bg-white/5"} ${item.hidden ? "opacity-50" : ""}`}>
          <button type="button" aria-pressed={active} title={`${title}: double-click to go there`} onClick={() => map.openDetails(item.id)} onDoubleClick={() => onFocus(item)}
            className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1 text-left text-xs text-gray-100">
            <span aria-hidden="true" className="shrink-0" style={{ color: item.color }}>{KIND_ICONS[item.kind]}</span>
            <span className="min-w-0 flex-1 truncate">{title}</span>
            {item.kind !== "point" && <span className="shrink-0 tabular-nums text-gray-400">{item.kind === "line" ? formatDistance(lengthOf(item)) : formatArea(areaOf(item))}</span>}
          </button>
          <button type="button" aria-label={`Visible: ${title}`} aria-pressed={!item.hidden} title={item.hidden ? "Show" : "Hide"} onClick={() => map.update({ ...item, hidden: !item.hidden })}
            className="rounded p-1 text-gray-400 hover:bg-white/10 hover:text-white">{item.hidden ? <LuEyeOff className="h-3.5 w-3.5" /> : <LuEye className="h-3.5 w-3.5" />}</button>
          <ContextMenuButton label={`Actions: ${title}`} items={menuFor(item)} className="!h-6 !w-6" />
        </li>;
      })}
    </ul>
    {selected && <Editor key={selected.id} item={selected} map={map} />}
  </PanelWindow>;
}
