/**
 * Objects in orbit: mean orbital elements (OMM, as CelesTrak and Space-Track publish them) completed from a TLE when
 * given, checked, and extended with values a list can show and filter (period, apogee, perigee, orbit class). Globe
 * propagates them itself (SGP4, satellite.js `json2satrec` reads these fields once renamed to OMM's names).
 */

type Row = Record<string, unknown>;

const EARTH_RADIUS_KM = 6378.137;
const EARTH_MU = 398600.4418; // km³/s²

export const ORBIT_ELEMENTS = ['epoch', 'meanMotion', 'eccentricity', 'inclination', 'raan', 'argOfPericenter', 'meanAnomaly'] as const;
export const ORBIT_DERIVED = ['periodMinutes', 'semiMajorAxisKm', 'apogeeKm', 'perigeeKm', 'orbitClass'] as const;
export type OrbitClass = 'LEO' | 'MEO' | 'GEO' | 'HEO';

/** An ISO date-time; one without an offset (CelesTrak's EPOCH) counts as UTC, not as the server's time zone. */
export function parseUtc(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : value instanceof Date ? value.toISOString() : '';
  if (!text) return null;
  const zoned = /([zZ]|[+-]\d{2}:?\d{2})$/.test(text) || !/\d{2}:\d{2}/.test(text) ? text : `${text}Z`;
  const date = new Date(zoned.replace(' ', 'T'));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** TLE "assumed decimal point" fields: ` 12345-3` is 0.12345e-3. */
function impliedDecimal(field: string): number {
  const text = field.trim();
  if (!text) return 0;
  const match = /^([+-]?)(\d+)([+-]\d)$/.exec(text.replace(/\s+/g, ''));
  if (!match) return Number(text);
  return Number(`${match[1]}0.${match[2]}e${match[3]}`);
}

/** The elements of a two-line element set, or null when the lines are not a TLE. */
export function parseTle(line1: string, line2: string): Row | null {
  const one = line1.trimEnd();
  const two = line2.trimEnd();
  if (!one.startsWith('1 ') || !two.startsWith('2 ') || one.length < 64 || two.length < 63) return null;
  const yy = Number(one.slice(18, 20));
  const day = Number(one.slice(20, 32));
  if (!Number.isFinite(yy) || !Number.isFinite(day)) return null;
  const year = yy < 57 ? 2000 + yy : 1900 + yy;
  const epoch = new Date(Date.UTC(year, 0, 1) + (day - 1) * 86_400_000).toISOString();
  const designator = one.slice(9, 17).trim();
  const launchYear = Number(designator.slice(0, 2));
  const cosparId = /^\d{5}/.test(designator)
    ? `${launchYear < 57 ? 2000 + launchYear : 1900 + launchYear}-${designator.slice(2, 5)}${designator.slice(5).trim()}`
    : '';
  const elements: Row = {
    noradId: one.slice(2, 7).trim().replace(/^0+(?=\d)/, ''),
    cosparId,
    epoch,
    meanMotionDot: Number(one.slice(33, 43)),
    meanMotionDdot: impliedDecimal(one.slice(44, 52)),
    bstar: impliedDecimal(one.slice(53, 61)),
    inclination: Number(two.slice(8, 16)),
    raan: Number(two.slice(17, 25)),
    eccentricity: Number(`0.${two.slice(26, 33).trim()}`),
    argOfPericenter: Number(two.slice(34, 42)),
    meanAnomaly: Number(two.slice(43, 51)),
    meanMotion: Number(two.slice(52, 63)),
  };
  return ORBIT_ELEMENTS.every((key) => key === 'epoch' || Number.isFinite(elements[key])) ? elements : null;
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

export function orbitClass(eccentricity: number, periodMinutes: number, apogeeKm: number, perigeeKm: number): OrbitClass {
  if (eccentricity >= 0.25) return 'HEO';
  if (apogeeKm < 2000) return 'LEO';
  // Geosynchronous: one sidereal day (1436 min), nearly circular.
  if (Math.abs(periodMinutes - 1436.1) <= 30 && eccentricity < 0.05) return 'GEO';
  return perigeeKm >= 2000 && apogeeKm < 35_000 ? 'MEO' : 'HEO';
}

/**
 * Completes a bound record in place: elements missing are read from the TLE, then checked; adds the derived values.
 * Returns why the record cannot describe an orbit, or null.
 */
export function completeOrbit(record: Row): string | null {
  const line1 = typeof record.tleLine1 === 'string' ? record.tleLine1 : '';
  const line2 = typeof record.tleLine2 === 'string' ? record.tleLine2 : '';
  if (line1 || line2) {
    const tle = parseTle(line1, line2);
    if (!tle) return 'invalid TLE';
    for (const [key, value] of Object.entries(tle)) {
      if (record[key] === null || record[key] === undefined || record[key] === '') record[key] = value;
    }
  }
  // Catalog numbers are compared as numbers: 00900 (a CSV cell) and 900 (a TLE) are the same object.
  if (typeof record.noradId === 'string' && /^\d+$/.test(record.noradId)) record.noradId = String(Number(record.noradId));
  for (const key of ['bstar', 'meanMotionDot', 'meanMotionDdot']) {
    if (record[key] === null || record[key] === undefined) record[key] = 0;
  }
  const missing = ORBIT_ELEMENTS.filter((key) => key === 'epoch' ? !record.epoch : typeof record[key] !== 'number' || !Number.isFinite(record[key]));
  if (missing.length) return `missing ${missing.join(', ')}`;
  const n = record.meanMotion as number;
  const e = record.eccentricity as number;
  const i = record.inclination as number;
  if (n <= 0 || e < 0 || e >= 1 || i < 0 || i > 180) return 'elements out of range';

  const meanMotionRadS = (n * 2 * Math.PI) / 86_400;
  const semiMajorAxis = Math.cbrt(EARTH_MU / (meanMotionRadS * meanMotionRadS));
  const period = 1440 / n;
  const apogee = semiMajorAxis * (1 + e) - EARTH_RADIUS_KM;
  const perigee = semiMajorAxis * (1 - e) - EARTH_RADIUS_KM;
  record.periodMinutes = round(period, 2);
  record.semiMajorAxisKm = round(semiMajorAxis, 1);
  record.apogeeKm = round(apogee, 1);
  record.perigeeKm = round(perigee, 1);
  record.orbitClass = orbitClass(e, period, apogee, perigee);
  return null;
}

// ── Pages for Globe ──

export type OrbitPageOptions = { offset: number; limit: number; search?: string; classes?: OrbitClass[] };

const CLASSES: OrbitClass[] = ['LEO', 'MEO', 'GEO', 'HEO'];

export function orbitPageOptions(query: Record<string, unknown>, fail: (message: string) => Error): OrbitPageOptions {
  const integer = (key: string, fallback: number, max: number): number => {
    const raw = query[key];
    if (raw === undefined) return fallback;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw fail(`Invalid ${key}.`);
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value > max || (key === 'limit' && value === 0)) throw fail(`Invalid ${key}.`);
    return value;
  };
  if (query.search !== undefined && (typeof query.search !== 'string' || query.search.length > 200)) throw fail('Invalid orbit search.');
  let classes: OrbitClass[] | undefined;
  if (query.class !== undefined) {
    if (typeof query.class !== 'string') throw fail('Invalid orbit class.');
    classes = query.class.split(',').map((item) => item.trim().toUpperCase()).filter(Boolean) as OrbitClass[];
    if (!classes.length || classes.some((item) => !CLASSES.includes(item))) throw fail('Invalid orbit class: use LEO, MEO, GEO or HEO.');
  }
  return {
    offset: integer('offset', 0, 1_000_000), limit: integer('limit', 1000, 5000), classes,
    search: typeof query.search === 'string' && query.search.trim() ? query.search.trim().toLocaleLowerCase() : undefined,
  };
}

/** One page of an orbits output, filtered by orbit class and a search on name, ids, category and description. */
export function pageOrbits(data: { rows: Row[]; warnings: string[] }, options: OrbitPageOptions) {
  const classes = options.classes;
  const search = options.search;
  const matches = data.rows.filter((row) => (!classes || classes.includes(row.orbitClass as OrbitClass))
    && (!search || ['name', 'noradId', 'cosparId', 'category', 'description'].some((key) =>
      String(row[key] ?? '').toLocaleLowerCase().includes(search))));
  const page = matches.slice(options.offset, options.offset + options.limit);
  const counts = Object.fromEntries(CLASSES.map((item) => [item, 0])) as Record<OrbitClass, number>;
  for (const row of data.rows) if (CLASSES.includes(row.orbitClass as OrbitClass)) counts[row.orbitClass as OrbitClass]++;
  return {
    rows: page, total: matches.length, all: data.rows.length, classes: counts,
    nextOffset: options.offset + page.length < matches.length ? options.offset + page.length : null, warnings: data.warnings,
  };
}
