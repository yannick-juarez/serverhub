import { useEffect, useState, type ReactNode } from "react";
import { LuCrosshair } from "react-icons/lu";
import type { GraphTrackSource } from "../../../api/graphs";
import PanelWindow from "../../../ui/PanelWindow";
import ScrollArea from "../../../ui/ScrollArea";
import { agoText, altitudeText, atSea, speedText, trackPositionAt, type TrackItem } from "../tracks";
import GraphDetails, { type FoundWay } from "./GraphDetails";

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-[10px] uppercase tracking-wide text-gray-500">{label}</dt><dd className="truncate tabular-nums text-gray-200">{children}</dd></div>;
}

/** Re-renders every second: ages and positions run on between two refreshes. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function TrackDetails({ item, trailPoints, onFlyTo }: { item: TrackItem; trailPoints: number; onFlyTo: () => void }) {
  const now = useNow() - item.clockOffset;
  const { row } = item;
  const position = trackPositionAt(row, now);
  return <div className="space-y-2 p-2 text-[11px]">
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
      <Detail label="Reference">{row.reference || "—"}</Detail>
      <Detail label="Id">{row.key}</Detail>
      <Detail label="Category">{row.category || "—"}</Detail>
      <Detail label="Heading">{row.heading === null ? "—" : `${Math.round(row.heading)}°`}</Detail>
      {atSea(item) ? null : <Detail label="Altitude">{altitudeText(row)}</Detail>}
      <Detail label="Speed">{speedText(row)}</Detail>
      {row.status && <Detail label="Status">{row.status}</Detail>}
      {atSea(item) ? null : <Detail label="Vertical rate">{row.verticalMps === null ? "—" : `${row.verticalMps > 0 ? "+" : ""}${row.verticalMps.toFixed(1)} m/s`}</Detail>}
      <Detail label="Last seen">{agoText(now - Date.parse(row.time))}</Detail>
    </dl>
    {row.description && <p className="text-gray-300">{row.description}</p>}
    <p className="text-gray-500">{trailPoints > 1 ? `Trail: ${trailPoints} positions.` : "Its trail builds up as it moves."}</p>
    <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-1.5">
      <span className="tabular-nums text-gray-400">{position ? `${position.latitude.toFixed(3)}°, ${position.longitude.toFixed(3)}°` : "No position received"}</span>
      <button type="button" onClick={onFlyTo} disabled={!position} className="flex shrink-0 items-center gap-1 rounded border border-white/15 px-1.5 py-0.5 text-teal-200 hover:bg-white/10 disabled:opacity-40">
        <LuCrosshair className="h-3 w-3" />Fly to
      </button>
    </div>
  </div>;
}

/** The selected moving object. */
export default function TrackWindow({ item, sources, search, trailPoints, beside, onFound, onFlyTo, onClose }: {
  item: TrackItem; sources: GraphTrackSource[];
  /** What the graph was searched for. */
  search: string;
  trailPoints: number;
  /** Next to the Sources window; otherwise in its place. */
  beside: boolean;
  /** The path or destination a section of the graph's details found for the object; null: none any more. */
  onFound: (section: string, found: FoundWay | null) => void;
  onFlyTo: () => void; onClose: () => void;
}) {
  return <PanelWindow title={item.row.label} onClose={onClose}
    className={`pointer-events-auto absolute ${beside ? "left-[calc(var(--globe-left,0px)+23.5rem)] max-w-[calc(100%-24.5rem-var(--globe-left,0px))]" : "left-[calc(var(--globe-left,0px)+0.5rem)] max-w-[calc(100%-1rem-var(--globe-left,0px))]"} top-[calc(var(--globe-top,2.75rem)+0.5rem)] z-50 flex w-80 max-sm:left-[calc(var(--globe-left,0px)+0.5rem)] max-sm:right-2 max-sm:z-[55] max-sm:w-auto max-sm:max-w-none max-h-[calc(100%-var(--globe-top,2.75rem)-1rem-var(--globe-bottom,0px))] flex-col overflow-hidden rounded-lg border border-white/10 bg-black/75 backdrop-blur-md`}
    headerClassName="px-2 pt-2 pb-1" titleClassName="truncate" bodyClassName="flex min-h-0 flex-1 flex-col">
    <ScrollArea label={`${item.row.label} details`}>
      <GraphDetails sources={sources} id={item.id} name={item.row.label} query={search} onFound={onFound} />
      <TrackDetails item={item} trailPoints={trailPoints} onFlyTo={onFlyTo} />
    </ScrollArea>
  </PanelWindow>;
}
