import type { Row } from "../../api/graphs";

/** In degrees; `west` is greater than `east` across the antimeridian. */
export type Area = { west: number; south: number; east: number; north: number };
/** Points close to each other; a lone point keeps its row. */
export type LocationGroup = { count: number; longitude: number; latitude: number; altitude: number; color: unknown; row: Row; bounds: Area };

const WORLD_WIDTH = 360;
export const isWholeWorld = (area: Area) => area.west <= -180 && area.east >= 180;

const inLongitude = (area: Area, longitude: number) => area.west <= area.east
  ? longitude >= area.west && longitude <= area.east : longitude >= area.west || longitude <= area.east;
export const isInArea = (area: Area, longitude: number, latitude: number) =>
  latitude >= area.south && latitude <= area.north && inLongitude(area, longitude);

/** Whether `inner` lies within `outer`: what was drawn for `outer` still covers it. */
export function covers(outer: Area, inner: Area): boolean {
  if (inner.south < outer.south || inner.north > outer.north) return false;
  if (isWholeWorld(outer)) return true;
  if (isWholeWorld(inner)) return false;
  const span = (area: Area) => (area.east - area.west + WORLD_WIDTH) % WORLD_WIDTH;
  const from = (inner.west - outer.west + WORLD_WIDTH) % WORLD_WIDTH;
  return from + span(inner) <= span(outer);
}

/** Groups nearer than this share of a cell become one, or their bubbles would overlap across the edge of their cells. */
const MERGE_SHARE = 0.8;
type Cell = LocationGroup & { colors: Map<unknown, number> | null };

const colorsOf = (cell: Cell) => cell.colors ??= new Map([[cell.color, cell.count]]);

function absorb(target: Cell, other: Cell): void {
  if (target.colors || other.colors || target.color !== other.color) {
    const colors = colorsOf(target);
    for (const [color, count] of colorsOf(other)) colors.set(color, (colors.get(color) ?? 0) + count);
  }
  const share = other.count / (target.count + other.count);
  target.count += other.count;
  target.longitude += (other.longitude - target.longitude) * share;
  target.latitude += (other.latitude - target.latitude) * share;
  target.altitude += (other.altitude - target.altitude) * share;
  const { bounds } = target;
  target.bounds = {
    west: Math.min(bounds.west, other.bounds.west), east: Math.max(bounds.east, other.bounds.east),
    south: Math.min(bounds.south, other.bounds.south), north: Math.max(bounds.north, other.bounds.north),
  };
}

/** The largest groups take in the smaller ones beside them. */
function mergeNear(cells: Cell[], cellDegrees: number): Cell[] {
  const reach = cellDegrees * MERGE_SHARE;
  const kept: Cell[] = [];
  /** Kept groups by band of latitude, as high as the reach: only the bands around a group need a look. */
  const bands = new Map<number, Cell[]>();
  for (const cell of cells.sort((a, b) => b.count - a.count)) {
    const band = Math.floor(cell.latitude / reach);
    const narrowing = Math.max(Math.cos(cell.latitude * Math.PI / 180), 0.02);
    let near: Cell | undefined;
    for (let index = band - 1; index <= band + 1 && !near; index++) {
      near = bands.get(index)?.find((other) => Math.hypot((other.longitude - cell.longitude) * narrowing, other.latitude - cell.latitude) < reach);
    }
    if (near) { absorb(near, cell); continue; }
    kept.push(cell);
    const list = bands.get(band);
    if (list) list.push(cell); else bands.set(band, [cell]);
  }
  return kept;
}

/**
 * Gathers the points of an area on a grid of `cellDegrees` of latitude, and about the same distance in longitude.
 * The grid is fixed to the ground, so groups do not change while the camera moves without zooming.
 */
export function groupLocations(rows: Row[], area: Area, cellDegrees: number): LocationGroup[] {
  const cells = new Map<number, Cell>();
  const everywhere = isWholeWorld(area);
  // Past any column number, so a cell has a single key.
  const stride = Math.ceil(WORLD_WIDTH / cellDegrees) + 2;
  for (const row of rows) {
    const longitude = row.longitude as number;
    const latitude = row.latitude as number;
    if (latitude < area.south || latitude > area.north || (!everywhere && !inLongitude(area, longitude))) continue;
    const line = Math.floor((latitude + 90) / cellDegrees);
    const middle = Math.min((line + 0.5) * cellDegrees - 90, 89);
    const column = Math.floor((longitude + 180) / (cellDegrees / Math.max(Math.cos(middle * Math.PI / 180), 0.02)));
    const key = line * stride + column;
    const altitude = typeof row.altitude === "number" ? row.altitude : 0;
    const cell = cells.get(key);
    if (!cell) {
      cells.set(key, { count: 1, longitude, latitude, altitude, color: row.color, row, bounds: { west: longitude, east: longitude, south: latitude, north: latitude }, colors: null });
      continue;
    }
    cell.count++;
    // Running means: the bubble sits amid its points.
    cell.longitude += (longitude - cell.longitude) / cell.count;
    cell.latitude += (latitude - cell.latitude) / cell.count;
    cell.altitude += (altitude - cell.altitude) / cell.count;
    const { bounds } = cell;
    if (longitude < bounds.west) bounds.west = longitude; else if (longitude > bounds.east) bounds.east = longitude;
    if (latitude < bounds.south) bounds.south = latitude; else if (latitude > bounds.north) bounds.north = latitude;
    if (!cell.colors && row.color !== cell.color) cell.colors = new Map([[cell.color, cell.count - 1]]);
    if (cell.colors) cell.colors.set(row.color, (cell.colors.get(row.color) ?? 0) + 1);
  }
  const groups = mergeNear([...cells.values()], cellDegrees);
  // The colour most points share, so a bubble reads as its source.
  for (const group of groups) if (group.colors) group.color = [...group.colors].reduce((best, vote) => vote[1] > best[1] ? vote : best)[0];
  return groups;
}
