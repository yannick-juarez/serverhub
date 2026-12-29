import { distance } from "./annotations/geodesy";
import type { TrackPage, TrackRow, TrailPoint } from "../../api/graphs";

/** Moving objects from Graph Moving objects outputs (aircraft, ships…): where they are between two refreshes, trails, colours, lists. */

export type TrackSymbol = TrackPage["symbol"];
export type TrackItem = { id: string; row: TrackRow; symbol: TrackSymbol; /** Browser clock minus server clock (ms). */ clockOffset: number };
export const trackSourceKey = (source: { graphId: string; nodeId: string }) => `${source.graphId}:${source.nodeId}`;

const EARTH_M = 6_371_000;
/** An object not heard again stops there: past this it may have turned or landed. */
export const DEAD_RECKONING_MS = 90_000;

export type TrackPosition = { latitude: number; longitude: number; altitude: number };
/** Where an object is `now` (server clock), moved from its last position along its heading at its speed. */
export function trackPositionAt(row: TrackRow, now: number): TrackPosition | null {
  if (row.latitude === null || row.longitude === null) return null;
  const altitude = row.altitudeM ?? 0;
  const seconds = Math.min(DEAD_RECKONING_MS, Math.max(0, now - Date.parse(row.time))) / 1000;
  if (!row.speedMps || row.heading === null || !seconds) return { latitude: row.latitude, longitude: row.longitude, altitude };
  const angle = row.speedMps * seconds / EARTH_M;
  const bearing = row.heading * Math.PI / 180;
  const latitude = row.latitude * Math.PI / 180;
  const next = Math.asin(Math.sin(latitude) * Math.cos(angle) + Math.cos(latitude) * Math.sin(angle) * Math.cos(bearing));
  const turn = Math.atan2(Math.sin(bearing) * Math.sin(angle) * Math.cos(latitude), Math.cos(angle) - Math.sin(latitude) * Math.sin(next));
  return {
    latitude: next * 180 / Math.PI, longitude: ((row.longitude + turn * 180 / Math.PI + 540) % 360) - 180,
    altitude: Math.max(0, altitude + (row.verticalMps ?? 0) * seconds),
  };
}

/** The trails after a refresh: the server's when it sent them, extended with the new positions, without the points too old. */
export function extendTrails(previous: Record<string, TrailPoint[]>, page: Pick<TrackPage, "rows" | "trails" | "trailMinutes" | "now">): Record<string, TrailPoint[]> {
  if (!page.trailMinutes) return {};
  const oldest = page.now - page.trailMinutes * 60_000;
  const next: Record<string, TrailPoint[]> = {};
  for (const row of page.rows) {
    const known = page.trails[row.key] ?? previous[row.key] ?? [];
    const last = known[known.length - 1];
    const time = Date.parse(row.time);
    const moved = row.latitude !== null && row.longitude !== null && (!last || (time > last[0] && (last[1] !== row.latitude || last[2] !== row.longitude)));
    const points = moved ? [...known, [time, row.latitude!, row.longitude!, row.altitudeM ?? 0] as TrailPoint] : known;
    next[row.key] = points.length && points[0][0] < oldest ? points.filter((point) => point[0] >= oldest) : points;
  }
  return next;
}

const LONG_STEP_KM = 100;
/** At sea level a straight line of 100 km passes 200 m under the water; one of 5 km, 50 cm. */
const SEA_STEP_KM = 5;
/** Points added along the great circle of a long gap, whose straight line would pass under the ground. */
function curved(points: TrailPoint[], stepKm = LONG_STEP_KM): TrailPoint[] {
  const radians = Math.PI / 180;
  const vector = ([, latitude, longitude]: TrailPoint) => {
    const [a, b] = [latitude * radians, longitude * radians];
    return [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)];
  };
  return points.flatMap((point, index) => {
    const before = points[index - 1];
    if (!before) return [point];
    const [from, to] = [vector(before), vector(point)];
    const angle = Math.acos(Math.min(1, Math.max(-1, from[0] * to[0] + from[1] * to[1] + from[2] * to[2])));
    const steps = Math.min(stepKm === SEA_STEP_KM ? 2000 : 200, Math.ceil(angle * EARTH_M / 1000 / stepKm));
    if (steps < 2 || Math.PI - angle < 1e-6) return [point];
    const added = Array.from({ length: steps - 1 }, (_, step): TrailPoint => {
      const share = (step + 1) / steps;
      const [a, b] = [Math.sin((1 - share) * angle) / Math.sin(angle), Math.sin(share * angle) / Math.sin(angle)];
      const [x, y, z] = from.map((value, axis) => value * a + to[axis] * b);
      return [before[0] + (point[0] - before[0]) * share, Math.asin(z) / radians, Math.atan2(y, x) / radians, before[3] + (point[3] - before[3]) * share];
    });
    return [...added, point];
  });
}
/** A path found by the graph (the flight since its departure), continued by the positions seen here, which are closer together. */
export function joinTrail(path: TrailPoint[], seen: TrailPoint[] | undefined): TrailPoint[] {
  const first = seen?.[0]?.[0] ?? Infinity;
  return [...curved(path.filter((point) => point[0] < first)), ...(seen ?? [])];
}

/** An aircraft leaves its altitude about this far from its destination. */
const DESCENT_KM = 200;
/** The shortest way left to a destination: not a flight plan, which no open source gives. */
export function wayAhead(from: { latitude: number; longitude: number; altitude: number }, to: readonly [number, number]): TrailPoint[] {
  const km = distance([from.longitude, from.latitude], [to[1], to[0]]) / 1000;
  if (km < 5) return [];
  // Kilometres left stand for the time: they give the altitude of each point.
  return curved([[km, from.latitude, from.longitude, from.altitude], [0, to[0], to[1], from.altitude]], from.altitude < 100 ? SEA_STEP_KM : LONG_STEP_KM)
    .map(([left, latitude, longitude, altitude]) => [left, latitude, longitude, altitude * Math.min(1, left / Math.min(km, DESCENT_KM))]);
}

/** Its own colour, else by altitude: gray on the ground, then from orange (low) to violet (12 km and more). */
export function trackColor(row: Pick<TrackRow, "color" | "onGround" | "altitudeM">): string {
  const own = (row.color ?? "").trim();
  if (own && (/^#[0-9a-f]{3,8}$/i.test(own) || /^[a-z]+$/i.test(own) || /^(rgb|hsl)a?\(/i.test(own))) return own;
  if (row.onGround) return "#9ca3af";
  if (row.altitudeM === null) return "#5eead4";
  return `hsl(${Math.round(25 + Math.min(1, Math.max(0, row.altitudeM / 12_000)) * 250)}, 90%, 62%)`;
}

export type TrackSort = "label" | "altitude" | "speed" | "recent";
export const TRACK_SORTS: { value: TrackSort; label: string }[] = [
  { value: "label", label: "Name" }, { value: "altitude", label: "Altitude" }, { value: "speed", label: "Speed" }, { value: "recent", label: "Last seen" },
];
const byLabel = (a: TrackItem, b: TrackItem) => a.row.label.localeCompare(b.row.label, undefined, { numeric: true });
const descending = (value: (item: TrackItem) => number | null) => (a: TrackItem, b: TrackItem) => (value(b) ?? -Infinity) - (value(a) ?? -Infinity) || byLabel(a, b);
export const compareTracks = (sort: TrackSort) => sort === "altitude" ? descending((item) => item.row.altitudeM)
  : sort === "speed" ? descending((item) => item.row.speedMps)
  : sort === "recent" ? descending((item) => Date.parse(item.row.time)) : byLabel;

/** Every word must appear in the label, reference, key, category or description. */
export function trackMatcher(filter: string): (item: TrackItem) => boolean {
  const words = filter.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return ({ row }) => {
    const text = `${row.label} ${row.reference} ${row.key} ${row.category} ${row.description} ${row.status ?? ""}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  };
}

const round = (value: number) => Math.round(value).toLocaleString("en");
/** Ships give no altitude. */
export const atSea = (item: Pick<TrackItem, "row" | "symbol">) => item.symbol === "ship" && item.row.altitudeM === null;
/** Aviation and sea both read knots; altitudes in metres and feet. */
export const speedText = (row: TrackRow) => row.speedMps === null ? "—" : `${round(row.speedMps * 3.6)} km/h · ${round(row.speedMps / 0.514444)} kt`;
export const altitudeText = (row: TrackRow) => row.onGround ? "On the ground" : row.altitudeM === null ? "—" : `${round(row.altitudeM)} m · ${round(row.altitudeM / 0.3048)} ft`;
export function agoText(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  return seconds < 90 ? `${seconds} s ago` : seconds < 5400 ? `${Math.round(seconds / 60)} min ago` : `${Math.round(seconds / 3600)} h ago`;
}
