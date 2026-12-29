import { Dispatch, SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { FaPause, FaPlay, FaStepBackward, FaStepForward } from "react-icons/fa";
import { TbArrowAutofitWidth, TbBrackets, TbFilter, TbFilterOff, TbMinusVertical } from "react-icons/tb";
import IconButton from "../../../ui/IconButton";
import SegmentedControl from "../../../ui/SegmentedControl";
import Tooltip from "../../../ui/Tooltip";

import { TIMELINE_SCALES, fromWall, isTimelineScale, jumpReference, neighbourStart, periodBetween, rangeOf, rangeTicks, toWall, type EventTimeline, type Period, type TimelineScale } from "../event-timeline";
import TimelineEvents from "./TimelineEvents";
import TimelinePeriod from "./TimelinePeriod";

const TICK_SPACING = 22;
/** Room kept on each side of the events when the timeline shows their whole range. */
const RANGE_MARGIN = 32;
const MIN_RANGE_MS = 600_000;
/** Zoom limits: about 20 minutes to 50 years across a wide screen. */
const MIN_MS_PER_PX = 1000;
const MAX_MS_PER_PX = 1.2e9;
/** Below this many pixels a press is a click (on an event), above it a drag. */
const DRAG_THRESHOLD = 4;
/** The narrowest period, so its handles stay apart. */
const MIN_PERIOD_PX = 6;
/** Time constant of the glide that evens out the uneven steps of a trackpad. */
const GLIDE_MS = 55;
/** Wheel events closer than this belong to one gesture. */
const GESTURE_GAP_MS = 150;
const ZOOM_PER_PX = 0.006;

/** Set by Range period (fits the events at any width) or by a zoom gesture; null: one of the fixed scales. */
type FreeZoom = { spanMs: number } | { msPerPx: number } | null;

/** An hour per second. */
const FAST_WARP = 3600;

type TimeDisplayMode = "seconds" | "clock";

type TimelineControlsProps = {
  setTimelineOrbits: Dispatch<SetStateAction<number>>;
  isLive: boolean;
  onGoLive: () => void;
  isPlaying: boolean;
  setIsPlaying: Dispatch<SetStateAction<boolean>>;
  timeLabel: string;
  /** Shown small above the time, when set. */
  dateLabel: string | null;
  timeDisplayMode: TimeDisplayMode;
  setTimeDisplayMode: Dispatch<SetStateAction<TimeDisplayMode>>;
  timeWarp: number;
  setTimeWarp: Dispatch<SetStateAction<number>>;
  /** Offers an hour per second too: forecasts cover days. */
  fastPlayback: boolean;
  orbitalPeriodSeconds: number;
  timelineOffsetMs: number;
  /** The time shown, and when the page opened (T+0). */
  cursorMs: number;
  startMs: number;
  /** Dated locations of the visible sources. */
  events: EventTimeline;
  /** On: the globe shows only the events at the cursor. Off: all of them, whatever the time. */
  filterByTime: boolean;
  setFilterByTime: Dispatch<SetStateAction<boolean>>;
  /** Picked period, filtering instead of the cursor; null: the cursor. */
  period: Period | null;
  setPeriod: (period: Period | null) => void;
  onSeek: (ms: number) => void;
  formatSeconds: (seconds: number) => string;
};

const TimelineControls = ({
  setTimelineOrbits,
  isLive,
  onGoLive,
  isPlaying,
  setIsPlaying,
  timeLabel,
  dateLabel,
  timeDisplayMode,
  setTimeDisplayMode,
  timeWarp,
  setTimeWarp,
  fastPlayback,
  orbitalPeriodSeconds,
  timelineOffsetMs,
  cursorMs,
  startMs,
  events,
  filterByTime,
  setFilterByTime,
  period,
  setPeriod,
  onSeek,
  formatSeconds,
}: TimelineControlsProps) => {
  const dragState = useRef<{
    startX: number; lastX: number; moved: boolean;
    /** Picks a period instead of moving: its fixed side, and how far the pointer is from the side it moves. */
    pick: { anchor: number; offsetPx: number } | null;
  } | null>(null);
  const [isPicking, setIsPicking] = useState(false);
  /** The press that just ended was a drag: its click must not jump to the event under it. */
  const draggedRef = useRef(false);
  // The ticks and the events, as state: what listens to or measures this element follows it when React replaces it.
  const [track, setTrack] = useState<HTMLDivElement | null>(null);

  /** Dragging and the wheel move by what the scale shows. */
  const msPerPxRef = useRef(TIMELINE_SCALES.minutes.tick / TICK_SPACING);
  /** Start of the event last jumped to, until the timeline is moved some other way. */
  const [jumpedTo, setJumpedTo] = useState<number | null>(null);
  const moveByPixels = useCallback((pixels: number) => {
    setJumpedTo(null);
    setTimelineOrbits((prev) => prev + (pixels * msPerPxRef.current) / 1000 / orbitalPeriodSeconds);
  }, [setTimelineOrbits, orbitalPeriodSeconds]);

  const [freeZoom, setFreeZoom] = useState<FreeZoom>(null);
  /** Zooms around the cursor, so the time shown does not change. */
  const zoomBy = useCallback((factor: number) => {
    // Kept in the ref at once: several gestures can arrive before the next render.
    msPerPxRef.current = Math.min(Math.max(msPerPxRef.current * factor, MIN_MS_PER_PX), MAX_MS_PER_PX);
    setFreeZoom({ msPerPx: msPerPxRef.current });
  }, []);

  /** What the gestures asked for and is not shown yet: pixels to scroll, and the logarithm of the zoom. */
  const glide = useRef({ pan: 0, zoom: 0, frame: 0, last: 0 });
  const stopGlide = useCallback(() => {
    cancelAnimationFrame(glide.current.frame);
    glide.current = { pan: 0, zoom: 0, frame: 0, last: 0 };
  }, []);
  const glideBy = useCallback((pan: number, zoom: number) => {
    const state = glide.current;
    state.pan += pan;
    state.zoom += zoom;
    if (state.frame) return;
    const step = (now: number) => {
      const share = 1 - Math.exp(-Math.min(now - state.last, 100) / GLIDE_MS);
      state.last = now;
      const panStep = Math.abs(state.pan) < 0.5 ? state.pan : state.pan * share;
      const zoomStep = Math.abs(state.zoom) < 0.001 ? state.zoom : state.zoom * share;
      state.pan -= panStep;
      state.zoom -= zoomStep;
      if (panStep) moveByPixels(panStep);
      if (zoomStep) zoomBy(Math.exp(zoomStep));
      state.frame = state.pan || state.zoom ? requestAnimationFrame(step) : 0;
    };
    state.last = performance.now();
    state.frame = requestAnimationFrame(step);
  }, [moveByPixels, zoomBy]);
  useEffect(() => stopGlide, [stopGlide]);

  // Wheel and two-finger swipes scroll; a trackpad pinch (sent as ctrl + wheel) or Ctrl/⌘ + wheel zooms.
  // React registers wheel listeners as passive, so preventDefault there is ignored: attach native ones instead.
  useEffect(() => {
    if (!track) return;
    // A gesture keeps what it started as: fingers never move quite straight, and a pinch ends in stray scrolling.
    let gesture: "zoom" | "x" | "y" = "y";
    let lastWheelAt = -Infinity;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? track.clientWidth : 1;
      const zooming = event.ctrlKey || event.metaKey;
      if (zooming) gesture = "zoom";
      else if (event.timeStamp - lastWheelAt > GESTURE_GAP_MS) gesture = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? "x" : "y";
      lastWheelAt = event.timeStamp;
      if (zooming) {
        const delta = (event.deltaY || event.deltaX) * unit;
        glideBy(0, Math.min(Math.max(delta, -40), 40) * ZOOM_PER_PX);
      } else if (gesture !== "zoom") glideBy((gesture === "x" ? event.deltaX : event.deltaY) * unit, 0);
    };
    // Safari sends a pinch as its own gesture events.
    let lastPinch = 1;
    const handleGestureStart = (event: Event) => { event.preventDefault(); lastPinch = 1; };
    const handleGestureChange = (event: Event) => {
      event.preventDefault();
      const pinch = (event as Event & { scale?: number }).scale;
      if (!pinch) return;
      glideBy(0, Math.log(lastPinch / pinch));
      lastPinch = pinch;
    };
    track.addEventListener("wheel", handleWheel, { passive: false });
    track.addEventListener("gesturestart", handleGestureStart);
    track.addEventListener("gesturechange", handleGestureChange);
    return () => {
      track.removeEventListener("wheel", handleWheel);
      track.removeEventListener("gesturestart", handleGestureStart);
      track.removeEventListener("gesturechange", handleGestureChange);
    };
  }, [track, glideBy]);

  // "Now" on the track. The offset to live is only recomputed when the timeline moves, so while paused it drifts here.
  const offsetAt = useRef({ offset: timelineOffsetMs, at: Date.now() });
  if (offsetAt.current.offset !== timelineOffsetMs) offsetAt.current = { offset: timelineOffsetMs, at: Date.now() };
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [trackWidth, setTrackWidth] = useState(0);
  useEffect(() => {
    if (!track) return;
    const observer = new ResizeObserver(() => setTrackWidth(track.clientWidth));
    observer.observe(track);
    return () => observer.disconnect();
  }, [track]);

  const [storedScale, setStoredScale] = useState(() => window.localStorage.getItem("globeTimelineScale"));
  const scale: TimelineScale = isTimelineScale(storedScale) ? storedScale : events.total ? "hours" : "minutes";
  const { tick, major, origin } = TIMELINE_SCALES[scale];
  const isRange = freeZoom !== null && "spanMs" in freeZoom;
  const msPerPx = freeZoom === null ? tick / TICK_SPACING
    : "msPerPx" in freeZoom ? freeZoom.msPerPx
    : freeZoom.spanMs / Math.max(trackWidth - RANGE_MARGIN * 2, 1);
  const showRange = () => {
    const range = rangeOf(events);
    if (!range) return;
    stopGlide();
    setFreeZoom({ spanMs: Math.max(range.end - range.start, MIN_RANGE_MS) });
    // The cursor stays at the centre of the track, so the range is centred on it.
    setJumpedTo(null);
    onSeek((range.start + range.end) / 2);
  };
  /** Spreads a group of events over most of the track, always closer than now. */
  const zoomTo = ({ start, end }: Period) => {
    // Nothing left to spread: the events are at the same time.
    if (msPerPx <= MIN_MS_PER_PX) { jumpTo(start); return; }
    stopGlide();
    msPerPxRef.current = Math.max(Math.min((end - start) / Math.max(trackWidth * 0.8, 1), msPerPx / 2), MIN_MS_PER_PX);
    setFreeZoom({ msPerPx: msPerPxRef.current });
    setJumpedTo(null);
    onSeek((start + end) / 2);
  };
  const jumpTo = (start: number) => {
    stopGlide();
    setJumpedTo(start);
    onSeek(start);
  };
  // A zoom gesture sets the ref itself, ahead of the renders: a late one must not bring back an older zoom.
  const isZoomed = freeZoom !== null && "msPerPx" in freeZoom;
  useEffect(() => { if (!isZoomed) msPerPxRef.current = msPerPx; }, [msPerPx, isZoomed]);
  const offsetToLiveMs = offsetAt.current.offset - Math.max(0, clock - offsetAt.current.at);
  /** Pixels from the cursor (the time shown) to now: same scale as the ticks. */
  const nowPx = -offsetToLiveMs / msPerPx;
  const nowEdge = trackWidth > 0 && Math.abs(nowPx) > trackWidth / 2 - 8 ? (nowPx < 0 ? "left" : "right") : null;

  // Ticks on round local times (Clock) or counted from the start (T+), as many as the track is wide.
  const relative = timeDisplayMode === "seconds";
  const gridCursor = relative ? cursorMs - startMs : toWall(cursorMs) - origin;
  const tickMid = Math.ceil(trackWidth / 2 / TICK_SPACING) + 1;
  const halfMs = (trackWidth / 2) * msPerPx;
  const ticks = freeZoom || scale === "months" ? rangeTicks(cursorMs - halfMs, cursorMs + halfMs, msPerPx, relative ? startMs : undefined).map(({ time, isMajor, unit }) => {
    const date = new Date(time);
    const label = !isMajor ? ""
      : relative ? formatSeconds(Math.round((time - startMs) / 1000))
      : unit === "year" ? String(date.getFullYear())
      : unit === "month" ? date.toLocaleDateString([], { month: "short", year: "numeric" })
      : unit === "day" || (date.getHours() === 0 && date.getMinutes() === 0) ? date.toLocaleDateString([], { day: "numeric", month: "short" })
      : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return { number: time, isMajor, label, x: (time - cursorMs) / msPerPx };
  }) : Array.from({ length: tickMid * 2 + 1 }, (_, index) => {
    const number = Math.floor(gridCursor / tick) + index - tickMid;
    const time = relative ? startMs + number * tick : fromWall(number * tick + origin);
    const isMajor = ((number % major) + major) % major === 0;
    let label = "";
    if (isMajor && relative) label = formatSeconds(Math.round((number * tick) / 1000));
    else if (isMajor) {
      const date = new Date(time);
      label = scale === "days" || scale === "weeks" || (date.getHours() === 0 && date.getMinutes() === 0)
        ? date.toLocaleDateString([], { day: "numeric", month: "short" })
        : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }
    return { number, isMajor, label, x: (time - cursorMs) / msPerPx };
  });
  const jumpFrom = jumpReference(events, cursorMs, jumpedTo);
  const previousStart = neighbourStart(events, jumpFrom, -1);
  const nextStart = neighbourStart(events, jumpFrom, 1);
  const hasEvents = events.total > 0;

  const shownPeriod = hasEvents && filterByTime ? period : null;
  const timeAt = (clientX: number) => {
    const box = track?.getBoundingClientRect();
    return box ? cursorMs + (clientX - box.left - box.width / 2) * msPerPx : cursorMs;
  };
  const endDrag = () => { dragState.current = null; setIsPicking(false); };
  /** Range starts as the middle third of what is in view, around the cursor. */
  const pickAroundCursor = () => {
    const sixth = Math.max((trackWidth * msPerPx) / 6, MIN_PERIOD_PX * msPerPx);
    setPeriod(periodBetween(cursorMs - sixth, cursorMs + sixth, 1));
  };

  // Shorter ticks when event bars take place below them.
  const trackHeight = hasEvents ? "h-6" : "h-10";
  const filterHint = filterByTime
    ? `Showing only events ${period ? "in the selected range" : "at the cursor"}. Click to show all events.`
    : `Showing all events. Click to show only those ${period ? "in the selected range" : "at the cursor"}.`;
  const fitHint = hasEvents ? "Zoom the timeline so that every event is in view." : "No dated events: show a location source with a Start date, or a layer.";
  // The zoom of the timeline, at its far right.
  const scaleControls = (
    <div className="col-start-3 row-start-1 flex min-w-0 flex-wrap items-center justify-end gap-2 max-sm:justify-center">
      {hasEvents && filterByTime && <SegmentedControl<"cursor" | "range">
        label="Filter locations by"
        hideLabel
        value={period ? "range" : "cursor"}
        options={[
          { value: "cursor", label: "Cursor", icon: <TbMinusVertical className="h-4 w-4" aria-hidden="true" />, tooltip: "Show the events taking place at the time under the cursor." },
          { value: "range", label: "Range", icon: <TbBrackets className="h-4 w-4" aria-hidden="true" />, tooltip: "Show the events within a period. Drag its handles, or Shift + drag on the timeline, to set it." },
        ]}
        onChange={(value) => { if (value === "range") pickAroundCursor(); else setPeriod(null); }}
      />}
      {hasEvents && <Tooltip title="Filter by time" content={filterHint} className="inline-flex shrink-0"><button type="button" onClick={() => setFilterByTime((prev) => !prev)} aria-pressed={filterByTime} aria-label="Filter locations by time"
        aria-description={filterHint}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${filterByTime ? "border-white bg-white text-black" : "border-white/10 bg-white/5 text-white/75 hover:bg-white/10"}`}>
        {filterByTime ? <TbFilter className="h-4 w-4" aria-hidden="true" /> : <TbFilterOff className="h-4 w-4" aria-hidden="true" />}
      </button></Tooltip>}
      <Tooltip title="Fit all events" content={fitHint} className="inline-flex shrink-0"><button type="button" onClick={showRange} disabled={!hasEvents} aria-pressed={isRange} aria-label="Fit all events"
        aria-description={fitHint}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:cursor-not-allowed disabled:opacity-40 ${isRange ? "border-white bg-white text-black" : "border-white/10 bg-white/5 text-white/75 hover:bg-white/10"}`}>
        <TbArrowAutofitWidth className="h-4 w-4" aria-hidden="true" />
      </button></Tooltip>
      <SegmentedControl<TimelineScale | "">
        label="Timeline scale"
        hideLabel
        className="min-w-0"
        value={freeZoom ? "" : scale}
        options={(Object.keys(TIMELINE_SCALES) as TimelineScale[]).map((value) => ({ value, label: TIMELINE_SCALES[value].label }))}
        onChange={(value) => { stopGlide(); setFreeZoom(null); setStoredScale(value); window.localStorage.setItem("globeTimelineScale", value); }}
      />
    </div>
  );

  return (
    <div className="pointer-events-auto border-t border-white/10 bg-black/80 px-4 pb-2 pt-1.5 text-xs backdrop-blur max-sm:px-2">
      {/* Controls gathered around the time, which stays centred: playback and speed on its left, zoom on its right. */}
      {/* Phones: the time on its own line, the rest below (side by side when it fits). */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-4 max-[1500px]:[&_label>span]:px-2 max-sm:flex max-sm:flex-wrap max-sm:justify-center max-sm:gap-x-3 max-sm:gap-y-1.5">
        {/* With a date, two lines as tall as the time alone, so the bar keeps its height. */}
        <div className="col-start-2 row-start-1 flex items-center justify-center gap-2.5 whitespace-nowrap text-center font-medium tabular-nums text-white/90 max-sm:order-first max-sm:basis-full">
          {hasEvents && <button type="button" disabled={previousStart === undefined} onClick={() => previousStart !== undefined && jumpTo(previousStart)}
            aria-label="Previous event" title="Previous event" className="rounded p-2 text-white/80 hover:bg-white/10 disabled:opacity-30"><FaStepBackward className="h-3.5 w-3.5" /></button>}
          <div>
          {dateLabel && <div className="text-[11px] leading-3 text-gray-400">{dateLabel}</div>}
          <div className={dateLabel ? "text-xl leading-6" : "text-[28px] leading-9 max-sm:text-xl max-sm:leading-7"}>{timeLabel}</div>
          </div>
          {hasEvents && <button type="button" disabled={nextStart === undefined} onClick={() => nextStart !== undefined && jumpTo(nextStart)}
            aria-label="Next event" title="Next event" className="rounded p-2 text-white/80 hover:bg-white/10 disabled:opacity-30"><FaStepForward className="h-3.5 w-3.5" /></button>}
        </div>
        <div className="col-start-1 row-start-1 flex min-w-0 flex-wrap items-center gap-2 max-sm:justify-center">
          {!isLive && (
            <button
              className="inline-flex h-8 items-center gap-2 rounded-md border border-white/10 bg-white/5 px-3 text-xs text-white/75 transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
              type="button"
              onClick={() => { setJumpedTo(null); onGoLive(); }}
            >
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-red-500" />
              Go Live
            </button>
          )}
          <IconButton
            icon={isPlaying ? <FaPause /> : <FaPlay />}
            iconClassName="h-3 w-3"
            baseClassName="inline-flex items-center justify-center rounded-md border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
            inactiveClassName="border-white/10 bg-white/5 text-white/80 hover:bg-white/10"
            onClick={() => setIsPlaying((prev) => !prev)}
            aria-label={isPlaying ? "Pause" : "Play"}
            title={isPlaying ? "Pause" : "Play"}
          />
          <SegmentedControl<TimeDisplayMode>
            label="Time display"
            hideLabel
            value={timeDisplayMode}
            options={[
              { value: "seconds", label: "T+" },
              { value: "clock", label: "Clock" },
            ]}
            onChange={setTimeDisplayMode}
          />
          <SegmentedControl
            label="Playback speed"
            hideLabel
            className="min-w-0"
            value={String(timeWarp)}
            options={[...[1, 2, 5, 10, 20].map((speed) => ({ value: String(speed), label: `${speed}x` })), ...(fastPlayback ? [{ value: String(FAST_WARP), label: "1h/s" }] : [])]}
            onChange={(speed) => setTimeWarp(Number(speed))}
          />
        </div>
        {scaleControls}
      </div>
      {/* The ticks and the events move as one: dragged, scrolled and zoomed from anywhere on them. */}
      <div
        ref={setTrack}
        className={`relative mt-2 touch-none select-none ${isPicking ? "cursor-ew-resize" : "cursor-grab active:cursor-grabbing"}`}
        onPointerDown={(event) => {
          draggedRef.current = false;
          stopGlide();
          if (event.button !== 0) return;
          const side = event.target instanceof Element ? event.target.closest("[data-period-side]")?.getAttribute("data-period-side") : null;
          let pick = null;
          if (shownPeriod && (side === "start" || side === "end")) {
            pick = { anchor: shownPeriod[side === "start" ? "end" : "start"], offsetPx: (shownPeriod[side] - timeAt(event.clientX)) / msPerPx };
          } else if (hasEvents && (event.ctrlKey || event.metaKey || event.shiftKey)) pick = { anchor: timeAt(event.clientX), offsetPx: 0 };
          dragState.current = { startX: event.clientX, lastX: event.clientX, moved: false, pick };
        }}
        // On a Mac, Ctrl + press opens the context menu, over the period being picked.
        onContextMenu={(event) => { if (event.ctrlKey) event.preventDefault(); }}
        onPointerMove={(event) => {
          const drag = dragState.current;
          if (!drag) return;
          // Released outside before the drag began.
          if (!event.buttons) { endDrag(); return; }
          if (!drag.moved) {
            if (Math.abs(event.clientX - drag.startX) < DRAG_THRESHOLD) return;
            // Captured only now: captured on press, a click would never reach the event under it.
            drag.moved = true;
            draggedRef.current = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            if (drag.pick) { setIsPicking(true); setFilterByTime(true); }
          }
          if (drag.pick) {
            setPeriod(periodBetween(drag.pick.anchor, timeAt(event.clientX + drag.pick.offsetPx), MIN_PERIOD_PX * msPerPx));
            return;
          }
          moveByPixels(drag.lastX - event.clientX);
          drag.lastX = event.clientX;
        }}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(event) => {
          if (!draggedRef.current) return;
          draggedRef.current = false;
          event.stopPropagation();
        }}
      >
        <div className={`relative ${trackHeight}`} title={`Drag or scroll to move, pinch or Ctrl/⌘ + scroll to zoom${hasEvents ? ", Shift or Ctrl/⌘ + drag to select a period" : ""}`}>
          <div className={`absolute inset-x-0 h-px bg-white/10 ${hasEvents ? "top-1" : "top-2"}`} />
          {/* Ticks on a fixed grid of the timeline (every tickStepOrbits), placed from the cursor at the centre: the
              labels, the cursor and Now share one scale, and the grid never runs out however far the timeline goes. */}
          <div className="absolute inset-0 overflow-hidden">
            {ticks.map(({ number, isMajor, label, x }) => (
              <div key={number} className="absolute inset-y-0 flex -translate-x-1/2 flex-col items-center"
                style={{ left: `calc(50% + ${x}px)` }}>
                <div className={`w-px ${isMajor ? `${hasEvents ? "h-2" : "h-5"} bg-white/70` : `${hasEvents ? "h-1.5" : "h-4"} bg-gray-200/40`}`} />
                {isMajor ? <span className={`whitespace-nowrap text-[9px] text-gray-500 ${hasEvents ? "mt-0.5 leading-3" : "mt-1"}`}>{label}</span> : null}
              </div>
            ))}
          </div>
          {/* Now: a red mark at the live time, pinned to an edge with an arrow when out of view. */}
          <div className="pointer-events-none absolute inset-y-0 z-10 flex -translate-x-1/2 flex-col items-center"
            style={{ left: `clamp(1.5rem, calc(50% + ${nowPx}px), calc(100% - 1.5rem))` }} title="Now">
            {nowEdge ? <span className="mt-1 whitespace-nowrap rounded bg-red-500/80 px-1 text-[9px] font-semibold text-white">
              {nowEdge === "left" ? "◀ Now" : "Now ▶"}
            </span> : <>
              <div className={`w-0.5 rounded bg-red-500 ${hasEvents ? "h-2.5" : "h-6"}`} />
              <span className="relative z-10 rounded bg-black px-0.5 text-[9px] font-semibold uppercase leading-3 text-red-400">Now</span>
            </>}
          </div>
        </div>
        {/* The cursor: one line through the ticks and the events, so its two halves cannot be a pixel apart. */}
        <div className={`pointer-events-none absolute left-1/2 top-0 z-10 w-px -translate-x-1/2 ${shownPeriod ? "bg-white/40" : "bg-white/90"} ${hasEvents ? "bottom-0" : "h-8"}`} />
        {hasEvents
          ? <TimelineEvents timeline={events} cursorMs={cursorMs} period={shownPeriod} msPerPx={msPerPx} width={trackWidth} onSeek={jumpTo} onZoomTo={zoomTo} />
          : <p className="text-center text-[11px] leading-4 text-gray-400">No events to display</p>}
        {shownPeriod && trackWidth > 0 && <TimelinePeriod period={shownPeriod} cursorMs={cursorMs} msPerPx={msPerPx} width={trackWidth} picking={isPicking}
          onMoveSide={(side, pixels) => {
            const anchor = shownPeriod[side === "start" ? "end" : "start"];
            const moved = shownPeriod[side] + pixels * msPerPx;
            // Keys stop at the other handle rather than crossing it.
            if (Math.abs(moved - anchor) >= MIN_PERIOD_PX * msPerPx && moved < anchor === (side === "start")) setPeriod(periodBetween(anchor, moved, 1));
          }}
          onShow={() => { stopGlide(); setJumpedTo(null); onSeek((shownPeriod.start + shownPeriod.end) / 2); }} />}
      </div>
    </div>
  );
};

export default TimelineControls;
