import { useMemo, useState } from "react";
import { LuX } from "react-icons/lu";
import type { TrackRow } from "../../../api/graphs";
import { compareTracks, TRACK_SORTS, trackColor, type TrackItem, type TrackSort } from "../tracks";
import { FIRST_ROWS, MORE_ROWS } from "./list-page";

const summary = (row: TrackRow) => [row.reference !== row.label && row.reference, row.category, row.latitude === null ? "no position" : row.onGround ? "on the ground" : row.altitudeM === null ? "" : `${row.altitudeM.toLocaleString("en")} m`,
  row.speedMps === null ? "" : `${Math.round(row.speedMps * 3.6)} km/h`].filter(Boolean).join(" · ");

/** The moving objects of an output. */
export default function TrackList({ items, total, loading, search, onClearSearch, selectedId, onSelect }: {
  /** Objects passing the search of the window: the globe draws only them. */
  items: TrackItem[]; total: number; loading: boolean;
  /** What the graph was searched for; empty: its default search, or not searchable. */
  search: string; onClearSearch: () => void;
  selectedId: string | null; onSelect: (id: string | null) => void;
}) {
  const [shown, setShown] = useState(FIRST_ROWS);
  const [sort, setSort] = useState<TrackSort>("label");
  const sorted = useMemo(() => [...items].sort(compareTracks(sort)), [items, sort]);
  return <div className="space-y-1">
    {search && <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
      <span className="min-w-0 truncate">Results for <strong className="text-gray-100">{search}</strong></span>
      <button type="button" onClick={onClearSearch} className="flex shrink-0 items-center gap-0.5 rounded border border-white/15 px-1 py-0.5 text-gray-200 hover:bg-white/10"><LuX className="h-3 w-3" />Clear</button>
    </div>}
    <div className="flex items-center justify-between gap-2 text-[11px] text-gray-400">
      <span role="status" className="tabular-nums">{loading && !total ? "Loading…" : `${items.length.toLocaleString("en")}${items.length !== total ? ` of ${total.toLocaleString("en")}` : ""} object${total === 1 ? "" : "s"}`}</span>
      <select aria-label="Sort objects" value={sort} onChange={(event) => { setShown(FIRST_ROWS); setSort(event.target.value as TrackSort); }}
        className="rounded border border-white/10 bg-black/40 px-1 py-0.5 text-[11px] text-gray-200 outline-none">
        {TRACK_SORTS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
    {!items.length && !loading && <p className="text-[11px] text-gray-400">{total ? "Nothing matches this search." : search ? `Nothing found for “${search}”.` : "No object right now."}</p>}
    <div className="space-y-0.5">
        {sorted.slice(0, shown).map((item) => {
          const open = item.id === selectedId;
          return <button key={item.id} type="button" onClick={() => onSelect(open ? null : item.id)} aria-pressed={open}
            className={`flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-white/5 ${open ? "bg-teal-400/10" : ""}`}>
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.row.latitude === null ? "transparent" : trackColor(item.row), border: `1px solid ${trackColor(item.row)}` }} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs text-gray-100">{item.row.label}</span>
              <span className="block truncate text-[10.5px] tabular-nums text-gray-400">{summary(item.row)}</span>
            </span>
          </button>;
        })}
    </div>
    {items.length > shown && <button type="button" onClick={() => setShown((count) => count + MORE_ROWS)} className="w-full py-1 text-xs text-teal-300 hover:text-teal-100">Show {Math.min(MORE_ROWS, items.length - shown)} more</button>}
  </div>;
}
