import { describePeriod, type Period } from "../event-timeline";

/** Pixels an arrow key moves a handle by, and with Shift. */
const KEY_STEP = 5;
const KEY_STEP_LARGE = 50;
const LABEL_HALF_WIDTH = 150;

/** The picked period over the ticks and the events, with a handle on each side. The track handles their dragging (data-period-side). */
export default function TimelinePeriod({ period, cursorMs, msPerPx, width, picking, onMoveSide, onShow }: {
  period: Period; cursorMs: number; msPerPx: number; width: number;
  picking: boolean;
  onMoveSide: (side: "start" | "end", pixels: number) => void;
  /** Brings the period back in view. */
  onShow: () => void;
}) {
  const xOf = (time: number) => width / 2 + (time - cursorMs) / msPerPx;
  const start = xOf(period.start);
  const end = xOf(period.end);
  const description = describePeriod(period);
  if (end < 0 || start > width) {
    return <button type="button" onClick={onShow} title={`Show the selected period: ${description}`}
      className={`absolute bottom-0 z-20 rounded bg-white px-1.5 text-[10px] font-semibold leading-4 text-black hover:bg-gray-200 ${end < 0 ? "left-0" : "right-0"}`}>
      {end < 0 ? "◀ Range" : "Range ▶"}
    </button>;
  }
  // Clipped to the track: the frame has no side where the period goes on out of view.
  const left = Math.max(start, 0);
  const right = Math.min(end, width);
  const middle = Math.min(Math.max((left + right) / 2, LABEL_HALF_WIDTH), Math.max(width - LABEL_HALF_WIDTH, LABEL_HALF_WIDTH));
  return <div role="group" aria-label={`Selected period: ${description}`} className="group pointer-events-none absolute inset-0 z-20">
    <div className="absolute inset-y-0 left-0 bg-black/50" style={{ width: left }} />
    <div className="absolute inset-y-0 right-0 bg-black/50" style={{ width: width - right }} />
    <div className="absolute inset-y-0 border-y-2 border-white bg-white/5" style={{ left, width: right - left }} />
    {(["start", "end"] as const).map((side) => {
      const x = side === "start" ? start : end;
      if (x < 0 || x > width) return null;
      return <div key={side} data-period-side={side} role="slider" tabIndex={0} aria-label={side === "start" ? "Start of the period" : "End of the period"}
        aria-valuenow={period[side]} aria-valuemin={side === "start" ? undefined : period.start} aria-valuemax={side === "start" ? period.end : undefined}
        aria-valuetext={new Date(period[side]).toLocaleString()}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          event.stopPropagation();
          onMoveSide(side, (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? KEY_STEP_LARGE : KEY_STEP));
        }}
        // Outside the period, so both can be grabbed however narrow it is; the padding makes them easier to catch.
        className={`pointer-events-auto absolute inset-y-0 flex w-4 cursor-ew-resize outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${side === "start" ? "-translate-x-full justify-end" : "justify-start"}`}
        style={{ left: x }}>
        <span className={`flex h-full w-2.5 items-center justify-center bg-white ${side === "start" ? "rounded-l" : "rounded-r"}`}>
          <span className="h-3 w-0.5 rounded bg-gray-500" />
        </span>
      </div>;
    })}
    <div className={`absolute bottom-full mb-1 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/15 bg-black px-2 py-1 text-[11px] leading-4 tabular-nums text-white shadow-xl transition-opacity ${picking ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}
      style={{ left: middle }}>{description}</div>
  </div>;
}
