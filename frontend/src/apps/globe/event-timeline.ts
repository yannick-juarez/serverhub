import type { Row } from "../../api/graphs";

/** A dated location: on the globe from `start` until `end` (excluded). */
export type TimelineEvent = { id: string; label: string; color?: string; start: number; end: number };
export type EventTimeline = {
  total: number;
  /** Sorted starts, to jump to the previous or next event. */
  starts: number[];
  ends: number[];
  /** Every start and end, sorted: what is shown only changes when the cursor crosses one. */
  boundaries: number[];
  /** Sorted by start; the timeline groups them for its zoom (layoutEvents). */
  events: TimelineEvent[];
};

/** Dates already read, as rows are filtered again each time the cursor crosses an event. Rows are never modified. */
const periods = new WeakMap<Row, { start: number; end: number } | null>();

/** When a location takes place, or null when it is not dated (always shown). */
export function periodOfRow(row: Row): { start: number; end: number } | null {
  let period = periods.get(row);
  if (period === undefined) periods.set(row, period = readPeriod(row));
  return period;
}

function readPeriod(row: Row): { start: number; end: number } | null {
  if (typeof row.start !== "string" || !row.start) return null;
  const start = Date.parse(row.start);
  const end = typeof row.end === "string" ? Date.parse(row.end) : NaN;
  if (!Number.isFinite(start)) return null;
  return { start, end: Number.isFinite(end) ? end : start + 3_600_000 };
}

/** How many of the sorted `values` are at or before `time`. */
export function countUntil(values: number[], time: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] <= time) low = middle + 1; else high = middle;
  }
  return low;
}

/** The dated locations of the visible sources, with `others` (the periods covered by layers). */
export function buildEventTimeline(locations: Record<string, Row[]>, visibleSources: string[], others: TimelineEvent[] = []): EventTimeline {
  const events: TimelineEvent[] = [...others];
  for (const source of visibleSources) {
    (locations[source] ?? []).forEach((row, index) => {
      const period = periodOfRow(row);
      if (period) events.push({ id: `${source}|${index}`, label: String(row.label ?? ""), color: typeof row.color === "string" && row.color ? row.color : undefined, ...period });
    });
  }
  events.sort((a, b) => a.start - b.start || a.end - b.end);
  const starts = events.map((event) => event.start);
  // Typed arrays sort numbers several times faster, which counts with tens of thousands of events.
  const ends = Array.from(Float64Array.from(events, (event) => event.end).sort());
  return { total: events.length, starts, ends, events, boundaries: mergeSorted(starts, ends) };
}

/** Two sorted lists as one, each value once. */
function mergeSorted(first: number[], second: number[]): number[] {
  const merged: number[] = [];
  for (let i = 0, j = 0; i < first.length || j < second.length;) {
    const value = j >= second.length || first[i] <= second[j] ? first[i++] : second[j++];
    if (value !== merged[merged.length - 1]) merged.push(value);
  }
  return merged;
}

/** A time standing for the whole stretch around `time` where the same events take place: stable, so it can be a memo key. */
export function stretchOf(timeline: EventTimeline, time: number): number {
  const count = countUntil(timeline.boundaries, time);
  return count ? timeline.boundaries[count - 1] : -Infinity;
}

/** The locations to draw at `time`: the undated ones, and the events taking place. */
export function locationsAt(locations: Record<string, Row[]>, time: number): Record<string, Row[]> {
  return Object.fromEntries(Object.entries(locations).map(([key, rows]) => [key, rows.filter((row) => {
    const period = periodOfRow(row);
    return !period || (period.start <= time && time < period.end);
  })]));
}

/** A part of the timeline picked by hand: from `start` until `end` (excluded). */
export type Period = { start: number; end: number };

/** The period between a fixed side and the side being moved, in either order, never narrower than `minMs`. */
export function periodBetween(anchor: number, moved: number, minMs: number): Period {
  const side = Math.abs(moved - anchor) >= minMs ? moved : anchor + (moved < anchor ? -minMs : minMs);
  return { start: Math.round(Math.min(anchor, side)), end: Math.round(Math.max(anchor, side)) };
}

/** The widest period with the same events as `period`: stable while a side moves between two boundaries, like stretchOf. */
export function stretchOfPeriod(timeline: EventTimeline, { start, end }: Period): Period {
  return { start: stretchOf(timeline, start), end: timeline.boundaries[countUntil(timeline.boundaries, end - 1)] ?? Infinity };
}

/** The locations to draw for a period: the undated ones, and the events taking place at some point of it. */
export function locationsDuring(locations: Record<string, Row[]>, start: number, end: number): Record<string, Row[]> {
  return Object.fromEntries(Object.entries(locations).map(([key, rows]) => [key, rows.filter((row) => {
    const period = periodOfRow(row);
    return !period || (period.start < end && period.end > start);
  })]));
}

const DAY_FORMAT = { day: "numeric", month: "short", year: "numeric" } as const;
const TIME_FORMAT = { hour: "2-digit", minute: "2-digit" } as const;
export function describePeriod({ start, end }: Period): string {
  const from = new Date(start);
  const to = new Date(end);
  const sameDay = from.toDateString() === to.toDateString();
  return `${from.toLocaleString([], { ...DAY_FORMAT, ...TIME_FORMAT })} – ${sameDay ? to.toLocaleTimeString([], TIME_FORMAT) : to.toLocaleString([], { ...DAY_FORMAT, ...TIME_FORMAT })}`;
}

/** Start of the previous or next event from `time`, if any. */
export function neighbourStart(timeline: EventTimeline, time: number, direction: -1 | 1): number | undefined {
  if (direction === 1) return timeline.starts[countUntil(timeline.starts, time)];
  return timeline.starts[countUntil(timeline.starts, time - 1) - 1];
}

/**
 * Where the previous and next events are looked for from: the event last jumped to while the cursor is still on it.
 * Playback moves the cursor past its start at once, and "previous" would only go back to that same start.
 */
export function jumpReference(timeline: EventTimeline, cursor: number, jumpedTo: number | null): number {
  if (jumpedTo === null || cursor < jumpedTo - 1) return cursor;
  const next = neighbourStart(timeline, jumpedTo, 1);
  return next !== undefined && next <= cursor ? cursor : jumpedTo;
}

// ── Scales ──────────────────────────────────────────────────────────────────────
export type TimelineScale = "minutes" | "hours" | "days" | "weeks" | "months";
const MINUTE = 60_000;
const DAY = 86_400_000;
/** One tick every `tick` ms, labelled every `major` ticks. Weeks start on Monday (1970-01-05). */
export const TIMELINE_SCALES: Record<TimelineScale, { label: string; tick: number; major: number; origin: number }> = {
  minutes: { label: "Min", tick: 2 * MINUTE, major: 5, origin: 0 },
  hours: { label: "Hour", tick: 12 * MINUTE, major: 5, origin: 0 },
  days: { label: "Day", tick: 4 * 60 * MINUTE, major: 6, origin: 0 },
  weeks: { label: "Week", tick: DAY, major: 7, origin: 4 * DAY },
  /** Only its zoom counts: months are irregular, so rangeTicks draws them. */
  months: { label: "Month", tick: 6 * DAY, major: 5, origin: 0 },
};
export const isTimelineScale = (value: unknown): value is TimelineScale => typeof value === "string" && value in TIMELINE_SCALES;

/** Local wall-clock time, counted like UTC milliseconds, and back: ticks fall on round local hours and midnights. */
export const toWall = (ms: number) => ms - new Date(ms).getTimezoneOffset() * MINUTE;
export const fromWall = (wall: number) => {
  const guess = wall + new Date(wall).getTimezoneOffset() * MINUTE;
  return wall + new Date(guess).getTimezoneOffset() * MINUTE;
};

// ── Range of the events ─────────────────────────────────────────────────────────
/** From the first start to the last end, or null without events. */
export function rangeOf(timeline: EventTimeline): { start: number; end: number } | null {
  if (!timeline.total) return null;
  return { start: timeline.starts[0], end: Math.max(timeline.ends[timeline.ends.length - 1], timeline.starts[timeline.total - 1]) };
}

export type RangeTick = { time: number; isMajor: boolean; unit: "time" | "day" | "month" | "year" };
/** Labels need this much room. */
const LABEL_SPACING = 70;
const RANGE_STEPS: { tick: number; major: number; origin: number }[] = [
  { tick: MINUTE, major: 5, origin: 0 }, { tick: 5 * MINUTE, major: 6, origin: 0 }, { tick: 12 * MINUTE, major: 5, origin: 0 },
  { tick: 30 * MINUTE, major: 6, origin: 0 }, { tick: 4 * 60 * MINUTE, major: 6, origin: 0 }, { tick: DAY, major: 7, origin: 4 * DAY },
];
/** Months between labels, and between ticks (0: weekly within the month). */
const MONTH_STEPS = [[1, 0], [3, 1], [6, 1], [12, 3], [60, 12], [120, 12], [1200, 120]];

/** Ticks from `from` to `to` for any zoom: round local times, then calendar months and years; counted from `startMs` when given (T+). */
export function rangeTicks(from: number, to: number, msPerPx: number, startMs?: number): RangeTick[] {
  const fits = (ms: number) => ms / msPerPx >= LABEL_SPACING;
  let step = RANGE_STEPS.find(({ tick, major }) => fits(tick * major));
  if (!step && startMs !== undefined) {
    step = { tick: 7 * DAY, major: 4, origin: 0 };
    while (!fits(step.tick * step.major)) step.tick *= 2;
  }
  const ticks: RangeTick[] = [];
  if (step) {
    const { tick, major, origin } = step;
    const toGrid = (ms: number) => startMs !== undefined ? ms - startMs : toWall(ms) - origin;
    const last = Math.ceil(toGrid(to) / tick);
    for (let number = Math.floor(toGrid(from) / tick); number <= last; number++) {
      ticks.push({
        time: startMs !== undefined ? startMs + number * tick : fromWall(number * tick + origin),
        isMajor: number % major === 0, unit: tick * major >= DAY ? "day" : "time",
      });
    }
    return ticks;
  }
  const [major, minor] = MONTH_STEPS.find(([months]) => fits(months * 30 * DAY)) ?? MONTH_STEPS[MONTH_STEPS.length - 1];
  const unit = major >= 12 ? "year" : "month";
  const monthStep = minor || 1;
  const first = new Date(from);
  // Months counted from year 0, so the grid does not depend on where the view starts.
  for (let month = Math.floor((first.getFullYear() * 12 + first.getMonth()) / monthStep) * monthStep; ; month += monthStep) {
    const time = new Date(0, month - 1900 * 12, 1).getTime();
    if (!(time <= to)) return ticks;
    ticks.push({ time, isMajor: month % major === 0, unit });
    if (!minor) for (const day of [8, 15, 22]) ticks.push({ time: new Date(0, month - 1900 * 12, day).getTime(), isMajor: false, unit });
  }
}

/** Go Live shows past this gap with the wall clock, and hides again only once well within it, so it never blinks. */
export const LIVE_LEAVE_MS = 2000;
export const LIVE_RETURN_MS = 1000;
export const isNearLive = (offsetMs: number, wasLive: boolean) => Math.abs(offsetMs) <= (wasLive ? LIVE_LEAVE_MS : LIVE_RETURN_MS);
