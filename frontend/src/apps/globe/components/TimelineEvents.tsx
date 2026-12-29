import { useMemo, useState } from "react";
import { layoutEvents, zoomLevel, type TimelineBar } from "../event-groups";
import { countUntil, describePeriod, type EventTimeline, type Period } from "../event-timeline";

const MIN_WIDTH = 3;
/** Nearer than this to an edge, the label of the hovered event is aligned on its bar instead of centred. */
const LABEL_HALF_WIDTH = 170;
const ROW_HEIGHT = 18;
/** Room for "1,234 events", and for "1,234" alone. */
const COUNT_WIDTH = 80;
const SHORT_COUNT_WIDTH = 36;

/** Free room an edge needs to say how many events are past it, and what "◀ Range" takes there when shown. */
const EDGE_WIDTH = 120;
const RANGE_BUTTON_WIDTH = 60;

const countLabel = (count: number) => `${count.toLocaleString("en")} ${count === 1 ? "event" : "events"}`;
const titleOf = (bar: TimelineBar) => bar.count > 1 ? countLabel(bar.count) : bar.label || "Untitled event";
/** Busier groups are brighter. */
const groupShade = (count: number, largest: number) => 0.14 + 0.3 * (Math.log(count) / Math.log(Math.max(largest, 2)));

/** Index of the first bar of a row ending after `time` (a row is sorted and never overlaps). */
function firstEndingAfter(row: TimelineBar[], time: number): number {
  let low = 0;
  let high = row.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (row[middle].drawnEnd <= time) low = middle + 1; else high = middle;
  }
  return low;
}

/**
 * Bars of the dated locations, above the ticks and on their scale; clicking one goes to its start. Zoomed out, events
 * too close to tell apart share one bar with their count, and clicking it zooms onto them.
 */
export default function TimelineEvents({ timeline, cursorMs, period, msPerPx, width, onSeek, onZoomTo }: {
  timeline: EventTimeline; cursorMs: number;
  /** When set, its events are highlighted instead of those at the cursor. */
  period: Period | null; msPerPx: number; width: number; onSeek: (ms: number) => void; onZoomTo: (period: Period) => void;
}) {
  const { events, starts } = timeline;
  const half = width / 2;
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const level = zoomLevel(msPerPx);
  const { rows, largest } = useMemo(() => layoutEvents(events, level), [events, level]);
  /** The hovered bar, as drawn now: the label follows it, and goes when it leaves the view. */
  const hovered: { current: { bar: TimelineBar; left: number; right: number } | null } = { current: null };
  /** Where the bars in view begin and stop, all rows together. */
  let firstLeft = Infinity;
  let lastRight = -Infinity;
  const bars = rows.flatMap((row, rowIndex) => {
    const rowBars = [];
    let drawnUntil = -Infinity;
    for (let index = firstEndingAfter(row, cursorMs - half * msPerPx); index < row.length; index++) {
      const bar = row[index];
      const start = (bar.start - cursorMs) / msPerPx;
      if (start > half) break;
      // Clipped to the track, so the title of a long event stays in view.
      const left = Math.max(start, -half);
      const right = Math.min(Math.max((bar.drawnEnd - cursorMs) / msPerPx, start + MIN_WIDTH), half);
      // Bars narrower than a pixel share the one already drawn there.
      if (right <= drawnUntil) continue;
      drawnUntil = right;
      firstLeft = Math.min(firstLeft, half + left);
      lastRight = Math.max(lastRight, half + right);
      if (bar.id === hoveredId) hovered.current = { bar, left: half + left, right: half + right };
      const isGroup = bar.count > 1;
      const active = period ? bar.start < period.end && bar.end > period.start : bar.start <= cursorMs && cursorMs < bar.end;
      // A pixel is left between groups that follow each other.
      const barWidth = Math.max(right - left - (isGroup ? 1 : 0), MIN_WIDTH);
      const text = !isGroup ? (barWidth > 24 ? bar.label : "")
        : barWidth > COUNT_WIDTH ? countLabel(bar.count) : barWidth > SHORT_COUNT_WIDTH ? bar.count.toLocaleString("en") : "";
      rowBars.push(<button key={bar.id} type="button" onClick={() => isGroup ? onZoomTo(bar) : onSeek(bar.start)}
        aria-label={isGroup ? `${titleOf(bar)}, zoom in` : titleOf(bar)}
        onPointerEnter={() => setHoveredId(bar.id)} onFocus={() => setHoveredId(bar.id)}
        onPointerLeave={() => setHoveredId(null)} onBlur={() => setHoveredId(null)}
        className={`absolute h-4 overflow-hidden whitespace-nowrap rounded-sm border-l-[3px] border-orange-400 text-[10px] leading-4 ${isGroup ? "text-center font-medium tabular-nums hover:brightness-150" : "text-left"} ${active ? "bg-white/30 text-white" : `bg-white/10 text-gray-300 ${isGroup ? "" : "hover:bg-white/20"}`}`}
        style={{ left: half + left, width: barWidth, top: rowIndex * ROW_HEIGHT, borderColor: bar.color, backgroundColor: isGroup ? `rgba(255,255,255,${groupShade(bar.count, largest).toFixed(2)})` : undefined }}>
        {text && <span className="px-1">{text}</span>}
      </button>);
    }
    return rowBars;
  });
  // Events out of view, told on the edges the bars leave free. No bar at an edge: all that started before it has ended too.
  const viewStart = cursorMs - half * msPerPx;
  const viewEnd = cursorMs + half * msPerPx;
  const before = width > 0 && firstLeft > EDGE_WIDTH ? countUntil(starts, viewStart) : 0;
  const after = width > 0 && lastRight < width - EDGE_WIDTH ? starts.length - countUntil(starts, viewEnd) : 0;
  const edgeClass = "absolute top-px z-20 whitespace-nowrap rounded bg-orange-400 px-1.5 text-[10px] font-semibold leading-4 tabular-nums text-black hover:bg-orange-300";
  return <div className="relative">
    {hovered.current && <EventLabel {...hovered.current} width={width} />}
    <div role="group" aria-label="Events" className="relative overflow-hidden" style={{ height: rows.length * ROW_HEIGHT }}>
      {bars}
      {before > 0 && <button type="button" onClick={() => onSeek(starts[before - 1])} title="Go to the nearest event before"
        aria-label={`${countLabel(before)} before, go to the nearest`} className={edgeClass}
        style={{ left: period && period.end < viewStart ? RANGE_BUTTON_WIDTH : 0 }}>◀ {countLabel(before)}</button>}
      {after > 0 && <button type="button" onClick={() => onSeek(starts[starts.length - after])} title="Go to the nearest event after"
        aria-label={`${countLabel(after)} after, go to the nearest`} className={edgeClass}
        style={{ right: period && period.start > viewEnd ? RANGE_BUTTON_WIDTH : 0 }}>{countLabel(after)} ▶</button>}
      {width > 0 && bars.length === 0 && <p className="pointer-events-none absolute left-1/2 top-0 z-20 -translate-x-1/2 whitespace-nowrap bg-black px-2 text-[11px] leading-[18px] text-gray-400">No events in this period</p>}
    </div>
  </div>;
}

/** Name (or count) and dates of the hovered bar, above the bars. */
function EventLabel({ bar, left, right, width }: { bar: TimelineBar; left: number; right: number; width: number }) {
  const middle = (left + right) / 2;
  const position = middle < LABEL_HALF_WIDTH ? { left: Math.max(left, 0) }
    : middle > width - LABEL_HALF_WIDTH ? { right: Math.max(width - right, 0) }
    : { left: middle, transform: "translateX(-50%)" };
  return <div role="tooltip" style={position}
    className="pointer-events-none absolute bottom-full z-20 mb-1 max-w-[340px] rounded-md border border-white/15 bg-black px-2 py-1 text-[11px] leading-4 shadow-xl">
    <div className="flex items-center gap-1.5 font-medium text-white">
      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-sm bg-orange-400" style={{ backgroundColor: bar.color }} />
      <span className="truncate">{titleOf(bar)}</span>
    </div>
    <div className="whitespace-nowrap tabular-nums text-gray-400">{describePeriod(bar)}</div>
    {bar.count > 1 && <div className="text-gray-400">Click to zoom in</div>}
  </div>;
}
