import { useEffect, useState } from "react";
import { LuChevronLeft, LuChevronRight, LuExternalLink, LuImageOff, LuLocateFixed } from "react-icons/lu";
import type { Row } from "../../../api/graphs";
import PanelWindow from "../../../ui/PanelWindow";
import { reducedImage } from "../../../api/graph-images";
import { imageOf, webLink } from "../location-images";

const text = (value: unknown) => typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
const dateOf = (value: unknown) => {
  const time = typeof value === "string" && value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? "" : new Date(time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
};

/** The images at one place, one at a time, with what the source says of them. */
export default function LocationImagePanel({ rows, onFocus, onClose }: { rows: Row[]; onFocus: (row: Row) => void; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState("");
  useEffect(() => { setIndex(0); setFailed(""); }, [rows]);
  const row = rows[Math.min(index, rows.length - 1)];
  if (!row) return null;
  const image = imageOf(row);
  const link = webLink(row.url);
  const title = text(row.label) || "Image";
  const [start, end] = [dateOf(row.start), dateOf(row.end)];
  const step = (by: number) => setIndex((current) => (current + by + rows.length) % rows.length);
  const arrow = "absolute top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-1.5 text-white hover:bg-black/80";
  return <PanelWindow title={title} onClose={onClose}
    className="pointer-events-auto z-50 flex w-80 flex-col overflow-hidden rounded-lg border border-white/15 bg-black/70 backdrop-blur-md max-sm:w-full"
    headerClassName="gap-2 px-3 py-2" titleClassName="min-w-0 truncate">
    <div className="relative bg-black/40">
      {image && failed !== image
        ? <img key={image} src={reducedImage(image, 1024)} alt={title} onError={() => setFailed(image)} className="max-h-[45vh] min-h-32 w-full object-contain" />
        : <p className="flex h-32 items-center justify-center gap-2 text-xs text-gray-400"><LuImageOff />{image ? "This image could not be loaded." : "No image."}</p>}
      {rows.length > 1 && <>
        <button type="button" aria-label="Previous image" onClick={() => step(-1)} className={`${arrow} left-1.5`}><LuChevronLeft /></button>
        <button type="button" aria-label="Next image" onClick={() => step(1)} className={`${arrow} right-1.5`}><LuChevronRight /></button>
        <span className="absolute bottom-1.5 right-1.5 rounded bg-black/70 px-1.5 text-[11px] tabular-nums text-white">{index + 1} / {rows.length}</span>
      </>}
    </div>
    <div className="max-h-[30vh] space-y-1.5 overflow-y-auto px-3 py-2 text-xs text-gray-200">
      {text(row.credit) && <p className="text-[11px] text-gray-400">© {text(row.credit).replace(/^©\s*/, "")}</p>}
      {text(row.category) && <p className="text-gray-300">{text(row.category)}</p>}
      {start && <p className="text-gray-300">{start}{end && end !== start ? ` → ${end}` : ""}</p>}
      {text(row.description) && <p className="whitespace-pre-line break-words">{text(row.description)}</p>}
      <div className="flex items-center gap-2 pt-1">
        <button type="button" onClick={() => onFocus(row)} title="Fly to this location"
          className="flex items-center gap-1 rounded border border-white/15 px-2 py-1 hover:bg-white/10"><LuLocateFixed />{Number(row.latitude).toFixed(5)}, {Number(row.longitude).toFixed(5)}</button>
        {link && <a href={link} target="_blank" rel="noopener noreferrer" className="ml-auto flex items-center gap-1 text-blue-300 hover:underline">Source<LuExternalLink /></a>}
      </div>
    </div>
  </PanelWindow>;
}
