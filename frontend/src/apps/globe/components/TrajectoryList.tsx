import type { TrajectoryRow } from "../../../api/graphs";
import { trajectoryColor, trajectorySummary } from "../trajectories";

/** The recorded movements of an output; a click goes to one and opens Tracked objects, where it is followed. */
export default function TrajectoryList({ items, onOpen }: { items: { id: string; row: TrajectoryRow }[]; onOpen: (id: string) => void }) {
  if (!items.length) return <p className="text-[11px] text-gray-400">No trajectory.</p>;
  return <div className="space-y-0.5">{items.map(({ id, row }) => <button key={id} type="button" onClick={() => onOpen(id)} title="Go there and open Tracked objects"
    className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-white/5">
    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: trajectoryColor(row) }} />
    <span className="min-w-0 flex-1">
      <span className="block truncate text-xs text-gray-100">{row.label}</span>
      <span className="block truncate text-[10.5px] tabular-nums text-gray-400">{trajectorySummary(row)}</span>
    </span>
  </button>)}</div>;
}
