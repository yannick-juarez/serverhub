import type { TimelineEvent } from "./event-timeline";

/** What one bar of the timeline stands for: an event, or a group of those too close to tell apart at this zoom. */
export type TimelineBar = {
  id: string;
  /** From the first start to the last end. */
  start: number;
  end: number;
  /** Where the bar stops: before `end` when the next group begins earlier, so bars of a row never overlap. */
  drawnEnd: number;
  /** How many events it stands for: 1 is an event of its own. */
  count: number;
  label: string;
  color?: string;
};
export type TimelineLayout = {
  /** Rows of bars: within one, bars are sorted and never overlap. */
  rows: TimelineBar[][];
  /** The largest group, to shade the others against. */
  largest: number;
};

/** Rows for events and groups; what overlaps too much to get a place there is counted in one more row. */
export const EVENT_ROWS = 3;

// In pixels at the zoom level, which is at most twice the real scale: on screen they measure once to twice as much.
/** Shorter than this, an event has no room for its title and can be grouped. */
const NARROW_PX = 16;
/** Short events closer than this read as one block. */
const GAP_PX = 4;
/** Groups stop at the edges of a fixed grid, so a long busy period still shows where it is busiest. */
const GROUP_PX = 96;
/** Fewer events than this stay on their own. */
const MIN_GROUP = 3;

/** The zoom rounded to a power of two: groups are only computed again when it changes, not at each step of a zoom. */
export const zoomLevel = (msPerPx: number) => 2 ** Math.ceil(Math.log2(msPerPx));

const barOf = (event: TimelineEvent): TimelineBar => ({ ...event, drawnEnd: event.end, count: 1 });

function groupOf(events: TimelineEvent[], end: number, drawnEnd: number, prefix: string): TimelineBar {
  const votes = new Map<string | undefined, number>();
  for (const { color } of events) votes.set(color, (votes.get(color) ?? 0) + 1);
  const color = [...votes].reduce((best, vote) => vote[1] > best[1] ? vote : best)[0];
  return { id: `${prefix}:${events[0].id}`, start: events[0].start, end, drawnEnd: Math.min(end, drawnEnd), count: events.length, label: "", color };
}

/** Gathers sorted events that touch, or nearly, within a cell of the grid. */
function gather(events: TimelineEvent[], level: number, minGroup: number, prefix: string): TimelineBar[] {
  const bars: TimelineBar[] = [];
  const cell = GROUP_PX * level;
  let run: TimelineEvent[] = [];
  let runEnd = -Infinity;
  const close = (nextStart: number) => {
    if (run.length >= minGroup) bars.push(groupOf(run, runEnd, nextStart, prefix));
    else for (const event of run) bars.push(barOf(event));
    run = [];
    runEnd = -Infinity;
  };
  for (const event of events) {
    if (run.length && (event.start > runEnd + GAP_PX * level || Math.floor(event.start / cell) !== Math.floor(run[0].start / cell))) close(event.start);
    run.push(event);
    runEnd = Math.max(runEnd, event.end);
  }
  close(Infinity);
  return bars;
}

/** The bars to draw at a zoom level, for events sorted by start: every event is in exactly one of them. */
export function layoutEvents(events: TimelineEvent[], level: number): TimelineLayout {
  const narrow: TimelineEvent[] = [];
  const bars: TimelineBar[] = [];
  for (const event of events) {
    if (event.end - event.start < NARROW_PX * level) narrow.push(event); else bars.push(barOf(event));
  }
  for (const bar of gather(narrow, level, MIN_GROUP, "group")) bars.push(bar);
  bars.sort((a, b) => a.start - b.start || a.drawnEnd - b.drawnEnd);

  const rows: TimelineBar[][] = [];
  const crowded: TimelineBar[] = [];
  for (const bar of bars) {
    const row = rows.find((items) => items[items.length - 1].drawnEnd <= bar.start);
    if (row) row.push(bar);
    else if (rows.length < EVENT_ROWS) rows.push([bar]);
    else crowded.push(bar);
  }
  if (crowded.length) rows.push(gatherCrowded(crowded, level));
  let largest = 1;
  for (const row of rows) for (const bar of row) largest = Math.max(largest, bar.count);
  return { rows, largest };
}

/** One group per cell of the grid for the bars left without a place. */
function gatherCrowded(bars: TimelineBar[], level: number): TimelineBar[] {
  const cell = GROUP_PX * level;
  const groups: TimelineBar[] = [];
  for (const bar of bars) {
    const group = groups[groups.length - 1];
    if (group && Math.floor(group.start / cell) === Math.floor(bar.start / cell)) {
      group.count += bar.count;
      group.end = group.drawnEnd = Math.max(group.end, bar.end);
      group.label = "";
    } else {
      if (group) group.drawnEnd = Math.min(group.end, bar.start);
      groups.push({ ...bar, id: `crowded:${bar.id}`, drawnEnd: bar.end });
    }
  }
  return groups;
}
