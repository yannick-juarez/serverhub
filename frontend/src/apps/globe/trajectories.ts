import type { TrajectoryRow } from "../../api/graphs";
import type { TimelineEvent } from "./event-timeline";

/** Trajectories from Graph Trajectories outputs (a recorded drone flight…): where each is at a time of the timeline. */

/** `id`: sourceKey|rowKey. */
export type TrajectoryItem = { id: string; row: TrajectoryRow };
export const trajectorySourceKey = (source: { graphId: string; nodeId: string }) => `${source.graphId}:${source.nodeId}`;

export const TRAJECTORY_COLOR = "#f97316";
export const trajectoryColor = ({ color }: Pick<TrajectoryRow, "color">) =>
  /^#[0-9a-f]{3,8}$/i.test(color) || /^[a-z]+$/i.test(color) || /^(rgb|hsl)a?\(/i.test(color) ? color : TRAJECTORY_COLOR;

/** Longitudes across the antimeridian: `longitude` as close as possible to `reference`. */
const near = (longitude: number, reference: number) => longitude + Math.round((reference - longitude) / 360) * 360;

/**
 * Position at `ms`, or null outside the dates of a trajectory that does not repeat. The curve goes through every
 * recorded position and turns smoothly between them (cubic, with the slope of the neighbours), so the model does not jerk.
 */
export function trajectoryPositionAt(row: Pick<TrajectoryRow, "path" | "start" | "durationSeconds" | "loop">, ms: number): { latitude: number; longitude: number; altitude: number } | null {
  const { path, durationSeconds } = row;
  if (path.length < 2 || !(durationSeconds > 0)) return null;
  // Counted from its start, or from the epoch without one: every browser sees a repeated trajectory at the same place.
  let seconds = (ms - (row.start ? Date.parse(row.start) : 0)) / 1000;
  if (row.loop) seconds = ((seconds % durationSeconds) + durationSeconds) % durationSeconds;
  else if (seconds < 0 || seconds > durationSeconds) return null;
  let low = 0;
  let high = path.length - 1;
  while (high - low > 1) { const middle = (low + high) >> 1; if (path[middle][0] <= seconds) low = middle; else high = middle; }
  const from = path[low], to = path[high];
  const before = path[Math.max(0, low - 1)], after = path[Math.min(path.length - 1, high + 1)];
  const span = to[0] - from[0];
  const t = Math.min(1, (seconds - from[0]) / span);
  const curve = (a: number, b: number, c: number, d: number) => {
    const startSlope = (c - a) / (to[0] - before[0]) * span;
    const endSlope = (d - b) / (after[0] - from[0]) * span;
    return (2 * t ** 3 - 3 * t ** 2 + 1) * b + (t ** 3 - 2 * t ** 2 + t) * startSlope + (3 * t ** 2 - 2 * t ** 3) * c + (t ** 3 - t ** 2) * endSlope;
  };
  const longitude = curve(near(before[2], from[2]), from[2], near(to[2], from[2]), near(after[2], near(to[2], from[2])));
  return {
    latitude: Math.min(90, Math.max(-90, curve(before[1], from[1], to[1], after[1]))),
    longitude: ((longitude + 540) % 360 + 360) % 360 - 180,
    // Never above or below the two positions it joins: no dive under the ground at take-off.
    altitude: Math.min(Math.max(from[3], to[3]), Math.max(Math.min(from[3], to[3]), curve(before[3], from[3], to[3], after[3]))),
  };
}

/** The dated trajectories on the timeline; repeated ones are always moving, so they are no event. */
export const trajectoryEvents = (items: TrajectoryItem[]): TimelineEvent[] => items.flatMap(({ id, row }) => row.loop || !row.start || !row.end ? []
  : [{ id: `trajectory:${id}`, label: row.label, color: trajectoryColor(row), start: Date.parse(row.start), end: Date.parse(row.end) }]);

export function trajectorySummary(row: TrajectoryRow): string {
  const minutes = Math.round(row.durationSeconds / 60);
  const duration = row.durationSeconds < 60 ? `${Math.round(row.durationSeconds)} s` : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  return [row.category, duration, `${row.distanceKm.toLocaleString("en")} km`, row.loop && "repeated"].filter(Boolean).join(" · ");
}
