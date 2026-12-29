import { useMemo, type ReactNode } from "react";
import { Cartesian3, Cartographic, Math as CesiumMath } from "cesium";
import { FaLock } from "react-icons/fa6";
import { LuCrosshair } from "react-icons/lu";
import { MdFilterCenterFocus } from "react-icons/md";
import type { GraphOrbitSource, OrbitRow } from "../../../api/graphs";
import PanelWindow from "../../../ui/PanelWindow";
import { epochAgeDays, launchYear, ORBIT_CLASS_COLORS, orbitColor, positionAt } from "../orbits";
import GraphDetails from "./GraphDetails";
import ModelPreview from "./ModelPreview";
import type { OrbitItem } from "./OrbitObjects";

const action = "flex items-center justify-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-medium transition";
const number = (value: number, digits = 1) => value.toLocaleString("en", { maximumFractionDigits: digits });

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="text-[10px] uppercase tracking-wide text-gray-500">{label}</dt><dd className="truncate tabular-nums text-gray-200">{children}</dd></div>;
}

/** Orbit details of the selected object, with where it is at the timeline's date. */
function OrbitDetails({ row, date, onFlyTo }: { row: OrbitRow; date: Date; onFlyTo: () => void }) {
  const now = useMemo(() => {
    const point = positionAt(row, date);
    if (!point) return null;
    const place = Cartographic.fromCartesian(new Cartesian3(point.x, point.y, point.z));
    return place ? { latitude: CesiumMath.toDegrees(place.latitude), longitude: CesiumMath.toDegrees(place.longitude), altitude: place.height / 1000 } : null;
  }, [row, date]);
  const age = epochAgeDays(row, date.getTime());
  return <div className="space-y-2 p-2 text-[11px]">
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5">
      <Detail label="NORAD">{row.noradId || "—"}</Detail>
      <Detail label="COSPAR">{row.cosparId || "—"}</Detail>
      <Detail label="Launch">{launchYear(row.cosparId) ?? "—"}</Detail>
      <Detail label="Class"><span style={{ color: ORBIT_CLASS_COLORS[row.orbitClass] }}>{row.orbitClass}</span></Detail>
      <Detail label="Period">{number(row.periodMinutes, 2)} min</Detail>
      <Detail label="Inclination">{number(row.inclination, 2)}°</Detail>
      <Detail label="Apogee">{number(row.apogeeKm)} km</Detail>
      <Detail label="Perigee">{number(row.perigeeKm)} km</Detail>
      <Detail label="Semi-major axis">{number(row.semiMajorAxisKm)} km</Detail>
      <Detail label="Eccentricity">{number(row.eccentricity, 7)}</Detail>
      <Detail label="RAAN">{number(row.raan, 4)}°</Detail>
      <Detail label="Arg. of perigee">{number(row.argOfPericenter, 4)}°</Detail>
      <Detail label="Mean anomaly">{number(row.meanAnomaly, 4)}°</Detail>
      <Detail label="Mean motion">{number(row.meanMotion, 8)} rev/d</Detail>
      <Detail label="B*">{row.bstar.toExponential(3)}</Detail>
      <Detail label="Epoch"><span title={row.epoch} className={age > 14 ? "text-amber-300" : undefined}>{row.epoch.slice(0, 16).replace("T", " ")} · {number(age)} d</span></Detail>
      {row.category && <Detail label="Category">{row.category}</Detail>}
    </dl>
    {row.description && <p className="text-gray-300">{row.description}</p>}
    <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-1.5">
      <span className="tabular-nums text-gray-400">
        {now ? `Now: ${number(now.latitude, 2)}°, ${number(now.longitude, 2)}° · ${number(now.altitude, 0)} km` : "No position (decayed or elements too old)"}
      </span>
      <button type="button" onClick={onFlyTo} disabled={!now} className="flex shrink-0 items-center gap-1 rounded border border-white/15 px-1.5 py-0.5 text-violet-200 hover:bg-white/10 disabled:opacity-40">
        <LuCrosshair className="h-3 w-3" />Fly to
      </button>
    </div>
  </div>;
}

/** The selected object in orbit. */
export default function OrbitWindow({ item, sources, beside, tracked, onToggleTrack, locked, onLock, model, date, onFlyTo, onClose }: {
  item: OrbitItem; sources: GraphOrbitSource[];
  /** Next to the Sources window; otherwise in its place. */
  beside: boolean;
  /** In Tracked objects. */
  tracked: boolean; onToggleTrack: () => void;
  /** Followed by the camera; locking tracks it first. */
  locked: boolean; onLock: () => void;
  /** The 3D model joined to it (Files → Assets → Join to data), if any. */
  model: string | null;
  date: Date; onFlyTo: () => void; onClose: () => void;
}) {
  return <PanelWindow title={item.row.name} onClose={onClose}
    className={`pointer-events-auto absolute ${beside ? "left-[calc(var(--globe-left,0px)+23.5rem)] max-w-[calc(100%-24.5rem-var(--globe-left,0px))]" : "left-[calc(var(--globe-left,0px)+0.5rem)] max-w-[calc(100%-1rem-var(--globe-left,0px))]"} top-[calc(var(--globe-top,2.75rem)+0.5rem)] z-50 flex w-80 max-sm:left-[calc(var(--globe-left,0px)+0.5rem)] max-sm:right-2 max-sm:z-[55] max-sm:w-auto max-sm:max-w-none max-h-[calc(100%-var(--globe-top,2.75rem)-1rem-var(--globe-bottom,0px))] flex-col overflow-hidden rounded-lg border border-white/10 bg-black/75 backdrop-blur-md`}
    headerClassName="px-2 pt-2 pb-1" titleClassName="truncate" bodyClassName="min-h-0 flex-1 overflow-y-auto">
    <div className="flex items-center gap-2 px-2 text-[11px] text-gray-400">
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: orbitColor(item.row) }} />
      <span className="truncate">{item.row.noradId}{item.row.cosparId ? ` · ${item.row.cosparId}` : ""}</span>
      <span className="ml-auto shrink-0 font-semibold" style={{ color: ORBIT_CLASS_COLORS[item.row.orbitClass] }}>{item.row.orbitClass}</span>
    </div>
        <div className="grid grid-cols-2 gap-1.5 px-2 pt-2">
          <button type="button" onClick={() => onToggleTrack()} aria-pressed={tracked}
            title={tracked ? "Remove from Tracked objects" : "Add to Tracked objects (T)"}
            className={`${action} ${tracked ? "border-emerald-300/50 bg-emerald-400/15 text-emerald-100" : "border-white/15 text-gray-200 hover:bg-white/10"}`}>
            <MdFilterCenterFocus className="h-3.5 w-3.5" />{tracked ? "Tracked" : "Track"}
          </button>
          <button type="button" onClick={() => onLock()} aria-pressed={locked} title={locked ? "Unlock the camera" : "Follow it with the camera"}
            className={`${action} ${locked ? "border-sky-300/60 bg-sky-400/20 text-sky-100" : "border-white/15 text-gray-200 hover:bg-white/10"}`}>
            <FaLock className="h-3 w-3" />{locked ? "Locked" : "Lock camera"}
          </button>
        </div>
        {model && <div className="mx-2 mt-2 overflow-hidden rounded-md border border-white/10 bg-black/50">
          <ModelPreview className="h-40 w-full" src={model} alt={`${item.row.name} 3D model`} />
        </div>}
    <GraphDetails sources={sources} id={item.id} name={item.row.name} />
    <OrbitDetails row={item.row} date={date} onFlyTo={() => onFlyTo()} />
  </PanelWindow>;
}
