import { eciToEcf, gstime, json2satrec, propagate, sgp4, twoline2satrec, type SatRec } from "satellite.js";
import type { OrbitClass, OrbitRow } from "../../api/graphs";

/** Objects in orbit from Graph Orbits outputs: filters (as CelesTrak's SATCAT search offers them), propagation, colours. */

export const ORBIT_CLASSES: OrbitClass[] = ["LEO", "MEO", "GEO", "HEO"];
export const ORBIT_CLASS_LABELS: Record<OrbitClass, string> = {
  LEO: "Low Earth orbit (apogee under 2,000 km)",
  MEO: "Medium Earth orbit (between LEO and GEO)",
  GEO: "Geosynchronous (one sidereal day, near circular)",
  HEO: "Highly elliptical, or beyond GEO",
};
export const ORBIT_CLASS_COLORS: Record<OrbitClass, string> = { LEO: "#22d3ee", MEO: "#facc15", GEO: "#e879f9", HEO: "#fb923c" };

export const orbitSourceKey = (source: { graphId: string; nodeId: string }) => `${source.graphId}:${source.nodeId}`;
/** Unique within a source; across sources the source key is prefixed. */
export const orbitRowKey = (row: OrbitRow) => String(row.key || row.noradId || row.name);

/** The year in a COSPAR id (1998-067A → 1998). */
export function launchYear(cosparId: string): number | null {
  const match = /^(\d{4})-/.exec(cosparId ?? "");
  return match ? Number(match[1]) : null;
}

/** Days between the elements' epoch and `now`: old elements propagate badly. */
export const epochAgeDays = (row: OrbitRow, now: number) => (now - Date.parse(row.epoch)) / 86_400_000;

// ── Filters ──

type Range = { min: number | null; max: number | null };
export type OrbitFilters = {
  /** Name, NORAD id or COSPAR id (several separated by commas: any of them). */
  search: string;
  /** Empty: every class. */
  classes: OrbitClass[];
  /** Empty: every category (the Category binding of the graph, e.g. a SATCAT object type). */
  categories: string[];
  period: Range;
  inclination: Range;
  apogee: Range;
  perigee: Range;
  launch: Range;
  /** Elements older than this many days are left out. */
  maxAgeDays: number | null;
};

const anyRange = (): Range => ({ min: null, max: null });
export const emptyOrbitFilters = (): OrbitFilters => ({
  search: "", classes: [], categories: [],
  period: anyRange(), inclination: anyRange(), apogee: anyRange(), perigee: anyRange(), launch: anyRange(), maxAgeDays: null,
});

const inRange = (value: number | null, range: Range) =>
  (range.min === null || (value !== null && value >= range.min)) && (range.max === null || (value !== null && value <= range.max));

/** How many filters narrow the list (for a badge). */
export function activeFilterCount(filters: OrbitFilters): number {
  const ranges = [filters.period, filters.inclination, filters.apogee, filters.perigee, filters.launch];
  return (filters.search.trim() ? 1 : 0) + (filters.classes.length ? 1 : 0) + (filters.categories.length ? 1 : 0)
    + ranges.filter((range) => range.min !== null || range.max !== null).length + (filters.maxAgeDays !== null ? 1 : 0);
}

/** A predicate built once per filter change, then run over every object. */
export function orbitMatcher(filters: OrbitFilters, now = Date.now()): (row: OrbitRow) => boolean {
  const terms = filters.search.split(",").map((term) => term.trim().toLocaleLowerCase()).filter(Boolean);
  const classes = new Set(filters.classes);
  const categories = new Set(filters.categories);
  return (row) => {
    if (classes.size && !classes.has(row.orbitClass)) return false;
    if (categories.size && !categories.has(row.category || "")) return false;
    if (!inRange(row.periodMinutes, filters.period) || !inRange(row.inclination, filters.inclination)
      || !inRange(row.apogeeKm, filters.apogee) || !inRange(row.perigeeKm, filters.perigee)
      || !inRange(launchYear(row.cosparId), filters.launch)) return false;
    if (filters.maxAgeDays !== null && !(epochAgeDays(row, now) <= filters.maxAgeDays)) return false;
    if (terms.length) {
      const name = row.name.toLocaleLowerCase();
      const cospar = (row.cosparId ?? "").toLocaleLowerCase();
      if (!terms.some((term) => name.includes(term) || cospar.startsWith(term) || row.noradId === term.replace(/^0+(?=\d)/, ""))) return false;
    }
    return true;
  };
}

export type OrbitSort = "name" | "norad" | "launch" | "period" | "inclination" | "apogee" | "perigee";
export const ORBIT_SORTS: { value: OrbitSort; label: string }[] = [
  { value: "name", label: "Name" }, { value: "norad", label: "NORAD id" }, { value: "launch", label: "Launch (newest)" },
  { value: "period", label: "Period" }, { value: "inclination", label: "Inclination" },
  { value: "apogee", label: "Apogee" }, { value: "perigee", label: "Perigee" },
];
export function compareOrbits(sort: OrbitSort): (a: OrbitRow, b: OrbitRow) => number {
  switch (sort) {
    case "norad": return (a, b) => Number(a.noradId) - Number(b.noradId);
    case "launch": return (a, b) => (b.cosparId ?? "").localeCompare(a.cosparId ?? "");
    case "period": return (a, b) => a.periodMinutes - b.periodMinutes;
    case "inclination": return (a, b) => a.inclination - b.inclination;
    case "apogee": return (a, b) => a.apogeeKm - b.apogeeKm;
    case "perigee": return (a, b) => a.perigeeKm - b.perigeeKm;
    default: return (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  }
}

// ── Propagation ──

/** An orbit row under OMM's field names, as satellite.js `json2satrec` reads them to propagate (SGP4). */
export const orbitToOmm = (row: OrbitRow) => ({
  OBJECT_NAME: row.name, OBJECT_ID: row.cosparId, NORAD_CAT_ID: Number(row.noradId) || 0, EPOCH: row.epoch.replace(/Z$/, ""),
  MEAN_MOTION: row.meanMotion, ECCENTRICITY: row.eccentricity, INCLINATION: row.inclination, RA_OF_ASC_NODE: row.raan,
  ARG_OF_PERICENTER: row.argOfPericenter, MEAN_ANOMALY: row.meanAnomaly, BSTAR: row.bstar,
  MEAN_MOTION_DOT: row.meanMotionDot, MEAN_MOTION_DDOT: row.meanMotionDdot,
  EPHEMERIS_TYPE: 0 as const, CLASSIFICATION_TYPE: "U" as const, ELEMENT_SET_NO: 999, REV_AT_EPOCH: 0,
});

const satrecs = new WeakMap<OrbitRow, SatRec | null>();

/** SGP4 state of an object, built once per row: from its TLE when it has one, else from its mean elements. */
export function satrecOf(row: OrbitRow): SatRec | null {
  const cached = satrecs.get(row);
  if (cached !== undefined) return cached;
  let satrec: SatRec | null = null;
  try {
    satrec = row.tleLine1 && row.tleLine2 ? twoline2satrec(row.tleLine1, row.tleLine2) : json2satrec(orbitToOmm(row));
    if (satrec.error) satrec = null;
  } catch { satrec = null; }
  satrecs.set(row, satrec);
  return satrec;
}

export type EarthFixed = { x: number; y: number; z: number };

/**
 * Position at `date`, in metres, Earth-fixed (what Cesium's Cartesian3 expects), or null when SGP4 fails
 * (decayed object, elements too old). `gmst` can be shared by every object propagated at the same date.
 */
export function positionAt(row: OrbitRow, date: Date, gmst = gstime(date)): EarthFixed | null {
  const satrec = satrecOf(row);
  if (!satrec) return null;
  const state = propagate(satrec, date);
  const eci = state?.position;
  if (!eci || typeof eci === "boolean" || !Number.isFinite(eci.x)) return null;
  const ecf = eciToEcf(eci, gmst);
  return { x: ecf.x * 1000, y: ecf.y * 1000, z: ecf.z * 1000 };
}

const DAY_MS = 86_400_000;
const UNIX_EPOCH_JD = 2_440_587.5;

/**
 * As positionAt, at a time in ms that may have decimals. A Date stops at 1 ms and a Julian day at about 40 µs, while
 * Cesium's tracking camera derives the speed from two positions 1 ms apart: rounded times make its axes flip.
 */
export function positionAtMs(row: OrbitRow, ms: number): EarthFixed | null {
  const satrec = satrecOf(row);
  if (!satrec) return null;
  const eci = sgp4(satrec, (ms - (satrec.jdsatepoch - UNIX_EPOCH_JD) * DAY_MS) / 60_000)?.position;
  if (!eci || typeof eci === "boolean" || !Number.isFinite(eci.x)) return null;
  const ecf = eciToEcf(eci, gstime(ms / DAY_MS + UNIX_EPOCH_JD));
  return { x: ecf.x * 1000, y: ecf.y * 1000, z: ecf.z * 1000 };
}

/** Where an object is in the inertial frame (ECI, metres): the frame in which an orbit is a closed ellipse. */
export function inertialAt(row: OrbitRow, date: Date): EarthFixed | null {
  const satrec = satrecOf(row);
  if (!satrec) return null;
  const eci = propagate(satrec, date)?.position;
  if (!eci || typeof eci === "boolean" || !Number.isFinite(eci.x)) return null;
  return { x: eci.x * 1000, y: eci.y * 1000, z: eci.z * 1000 };
}

/** One revolution from `date` in the inertial frame: turned with the Earth (`gmst`) it is the "absolute" orbit. */
export function inertialPath(row: OrbitRow, date: Date, steps = 180): EarthFixed[] {
  const periodMs = (row.periodMinutes > 0 ? row.periodMinutes : 90) * 60_000;
  const points: EarthFixed[] = [];
  for (let step = 0; step <= steps; step++) {
    const point = inertialAt(row, new Date(date.getTime() + (periodMs * step) / steps));
    if (point) points.push(point);
  }
  return points;
}

/** One revolution from `date`, as Earth-fixed points (the track drifts westward as the Earth turns). */
export function orbitPath(row: OrbitRow, date: Date, steps = 180): EarthFixed[] {
  const periodMs = (row.periodMinutes > 0 ? row.periodMinutes : 90) * 60_000;
  const points: EarthFixed[] = [];
  for (let step = 0; step <= steps; step++) {
    const at = new Date(date.getTime() + (periodMs * step) / steps);
    const point = positionAt(row, at);
    if (point) points.push(point);
  }
  return points;
}

/** Colour of an object: its own (Color binding) when valid, else its orbit class's. */
export function orbitColor(row: OrbitRow): string {
  const own = (row.color ?? "").trim();
  return own && (/^#[0-9a-f]{3,8}$/i.test(own) || /^[a-z]+$/i.test(own) || /^(rgb|hsl)a?\(/i.test(own)) ? own : ORBIT_CLASS_COLORS[row.orbitClass] ?? "#cbd5e1";
}

// ── Orbit paths ──

/** Which orbits are drawn: none, the active (selected) object's only, or every object the filters keep. */
export type OrbitPathMode = "none" | "active" | "all";
export const ORBIT_PATH_MODES: OrbitPathMode[] = ["none", "active", "all"];
/** "All" draws at most this many paths (chosen by the user): past it, those of the objects nearest to what is looked at. */
export const ORBIT_PATH_LIMITS = [300, 1000, 3000];
const PATH_LIMIT_KEY = "globeOrbitPathLimit";
export const readOrbitPathLimit = (storage: Pick<Storage, "getItem"> | undefined): number => {
  const stored = Number(storage?.getItem(PATH_LIMIT_KEY));
  return ORBIT_PATH_LIMITS.includes(stored) ? stored : ORBIT_PATH_LIMITS[0];
};
export const saveOrbitPathLimit = (storage: Pick<Storage, "setItem"> | undefined, limit: number) => storage?.setItem(PATH_LIMIT_KEY, String(limit));

/**
 * The `limit` closest objects (highest `closeness`). Those already drawn stay while they rank within 20 % past the
 * limit, so that orbits at the edge do not come and go as the objects move.
 */
export function pickNearest(candidates: { id: string; closeness: number }[], limit: number, drawn: ReadonlySet<string>): Set<string> {
  const near = [...candidates].sort((a, b) => b.closeness - a.closeness).slice(0, Math.round(limit * 1.2));
  const picked = new Set<string>();
  for (const { id } of near) if (picked.size < limit && drawn.has(id)) picked.add(id);
  for (const { id } of near) if (picked.size < limit) picked.add(id);
  return picked;
}
/** A little under the polar radius: an object right on the horizon counts as seen. */
const EARTH_BLOCKS_M = 6_350_000;
/** Whether the Earth stands between two Earth-fixed points (the camera and an object). */
export function behindEarth(eye: EarthFixed, point: EarthFixed): boolean {
  const x = point.x - eye.x, y = point.y - eye.y, z = point.z - eye.z;
  // Where the segment passes closest to the Earth's centre: 0 at the eye, 1 at the point.
  const along = -(eye.x * x + eye.y * y + eye.z * z) / (x * x + y * y + z * z);
  if (!(along > 0 && along < 1)) return false;
  return Math.hypot(eye.x + along * x, eye.y + along * y, eye.z + along * z) < EARTH_BLOCKS_M;
}
const PATH_MODE_KEY = "globeOrbitPaths";

export const readOrbitPathMode = (storage: Pick<Storage, "getItem"> | undefined): OrbitPathMode => {
  const stored = storage?.getItem(PATH_MODE_KEY);
  return ORBIT_PATH_MODES.includes(stored as OrbitPathMode) ? stored as OrbitPathMode : "active";
};
export const saveOrbitPathMode = (storage: Pick<Storage, "setItem"> | undefined, mode: OrbitPathMode) => storage?.setItem(PATH_MODE_KEY, mode);

/** Location rows a search keeps on the map: the same columns the server searches when browsing a source. */
export function locationMatcher(search: string): (row: Record<string, unknown>) => boolean {
  const query = search.trim().toLocaleLowerCase();
  return (row) => !query || ["label", "description", "category", "latitude", "longitude"]
    .some((key) => String(row[key] ?? "").toLocaleLowerCase().includes(query));
}

/** How orbits are drawn: relative to the turning Earth (a drifting, zigzag track) or absolute (a closed ellipse in space). */
export type OrbitFrame = "relative" | "absolute";
const FRAME_KEY = "globeOrbitFrame";
export const readOrbitFrame = (storage: Pick<Storage, "getItem"> | undefined): OrbitFrame =>
  storage?.getItem(FRAME_KEY) === "relative" ? "relative" : "absolute";
export const saveOrbitFrame = (storage: Pick<Storage, "setItem"> | undefined, frame: OrbitFrame) => storage?.setItem(FRAME_KEY, frame);
