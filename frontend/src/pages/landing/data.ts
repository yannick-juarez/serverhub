/** Demo data of the landing page: fictional, and the same on every visit. */
import { isLand } from "./land";
import type { Lang, Text } from "./lang";

export type Kind = "delivery" | "maintenance" | "emergency";

export const KINDS: { id: Kind; label: string | Text; color: string }[] = [
  { id: "delivery", label: { en: "Delivery", fr: "Livraison" }, color: "#6F7DF2" },
  { id: "maintenance", label: "Maintenance", color: "#22A884" },
  { id: "emergency", label: { en: "Emergency", fr: "Urgence" }, color: "#E0662F" },
];

export const kindOf = (id: Kind) => KINDS.find((kind) => kind.id === id)!;

export const SITES: { name: string | Text; lat: number; lon: number }[] = [
  { name: "Paris", lat: 48.9, lon: 2.3 }, { name: { en: "Lisbon", fr: "Lisbonne" }, lat: 38.7, lon: -9.1 },
  { name: "Oslo", lat: 59.9, lon: 10.7 }, { name: { en: "Warsaw", fr: "Varsovie" }, lat: 52.2, lon: 21 },
  { name: { en: "Athens", fr: "Athènes" }, lat: 38, lon: 23.7 }, { name: "Casablanca", lat: 33.6, lon: -7.6 },
  { name: "Dakar", lat: 14.7, lon: -17.5 }, { name: "Abidjan", lat: 5.3, lon: -4 },
  { name: { en: "Cairo", fr: "Le Caire" }, lat: 30, lon: 31.2 }, { name: "Nairobi", lat: -1.3, lon: 36.8 },
  { name: "Johannesburg", lat: -26.2, lon: 28 }, { name: { en: "Dubai", fr: "Dubaï" }, lat: 25.2, lon: 55.3 },
  { name: "Mumbai", lat: 19.1, lon: 72.9 }, { name: "Bangkok", lat: 13.8, lon: 100.5 },
  { name: { en: "Singapore", fr: "Singapour" }, lat: 1.4, lon: 103.8 }, { name: "Tokyo", lat: 35.7, lon: 139.7 },
  { name: { en: "Seoul", fr: "Séoul" }, lat: 37.6, lon: 127 }, { name: "Sydney", lat: -33.9, lon: 151.2 },
  { name: { en: "Montreal", fr: "Montréal" }, lat: 45.5, lon: -73.6 }, { name: "New York", lat: 40.7, lon: -74 },
  { name: { en: "Mexico City", fr: "Mexico" }, lat: 19.4, lon: -99.1 }, { name: "Bogota", lat: 4.7, lon: -74.1 },
  { name: "São Paulo", lat: -23.6, lon: -46.6 }, { name: "Santiago", lat: -33.4, lon: -70.7 },
];

export const TEAMS = ["Finch", "Reese", "Shaw", "Carter", "Fusco", "Root", "Elias", "Ingram"];
/** Who leads each team. */
export const PEOPLE = ["H. Finch", "J. Reese", "S. Shaw", "J. Carter", "L. Fusco", "S. Groves", "C. Elias", "N. Ingram"];

/** Five full weeks, Monday 28 December 2026 to Sunday 31 January 2027. */
export const DAYS = 35;
const FIRST_DAY = Date.UTC(2026, 11, 28);

export type Job = {
  index: number;
  ref: string;
  site: number;
  /** Where exactly: on land, somewhere around the site. */
  lat: number;
  lon: number;
  kind: Kind;
  team: number;
  /** Hours since the first day, at midnight. */
  start: number;
  hours: number;
  /** Rank among the jobs of the same day. */
  dayRank: number;
  /** Row inside the band of its team, so that jobs never overlap. */
  track: number;
};

export function random(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const JOB_COUNT = 360;
/** The job followed from one view to the next. */
export const TRACKED = 4;

/** A point on land within about 1,700 km of a site; the site itself when there is only sea around. */
function scatter(site: number, next: () => number) {
  const { lat, lon } = SITES[site];
  for (let attempt = 0; attempt < 12; attempt++) {
    const angle = next() * Math.PI * 2, distance = 1 + 14 * next();
    const y = lat + Math.sin(angle) * distance, x = lon + Math.cos(angle) * distance / Math.cos(lat * Math.PI / 180);
    if (Math.abs(y) < 70 && Math.abs(x) < 180 && isLand(y, x)) return { lat: y, lon: x };
  }
  return { lat, lon };
}

function createJobs(): Job[] {
  const next = random(20270104);
  const drafts = Array.from({ length: JOB_COUNT }, () => {
    let day = Math.floor(next() * DAYS);
    if (day % 7 > 4 && next() < 0.7) day -= 2 + Math.floor(next() * 3);
    // Uneven on purpose: some sites are much busier than others.
    const site = Math.floor(Math.pow(next(), 1.35) * SITES.length);
    const roll = next();
    const kind: Kind = roll < 0.5 ? "delivery" : roll < 0.84 ? "maintenance" : "emergency";
    return {
      site, kind,
      team: Math.floor(next() * TEAMS.length),
      start: day * 24 + 6 + Math.floor(next() * 12),
      hours: kind === "delivery" ? 3 + Math.floor(next() * 14) : kind === "maintenance" ? 8 + Math.floor(next() * 46) : 2 + Math.floor(next() * 20),
    };
  }).sort((a, b) => a.start - b.start);
  Object.assign(drafts[TRACKED], { site: 0, kind: "maintenance", hours: 30 });

  const place = random(7);
  const dayCounts = Array.from({ length: DAYS }, () => 0);
  const tracks: number[][] = TEAMS.map(() => []);
  return drafts.map((draft, index) => {
    const ends = tracks[draft.team];
    let track = ends.findIndex((end) => end <= draft.start);
    if (track < 0) track = ends.length;
    ends[track] = draft.start + draft.hours + 3;
    return {
      ...draft, ...(index === TRACKED ? { lat: SITES[0].lat, lon: SITES[0].lon } : scatter(draft.site, place)), index, track,
      ref: `INT-${String(1040 + index)}`,
      dayRank: dayCounts[Math.floor(draft.start / 24)]++,
    };
  });
}

export const JOBS = createJobs();
export const MAX_PER_DAY = Math.max(...JOBS.map((job) => job.dayRank)) + 1;
export const TRACKS = TEAMS.map((_, team) => Math.max(...JOBS.filter((job) => job.team === team).map((job) => job.track)) + 1);

const LOCALES: Record<Lang, string> = { en: "en-GB", fr: "fr-FR" };
const dayFormat = (lang: Lang) => new Intl.DateTimeFormat(LOCALES[lang], { day: "numeric", month: "short", timeZone: "UTC" });
const numberFormat = (lang: Lang) => new Intl.NumberFormat(LOCALES[lang], { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Made once: the opening formats its table on every frame. */
const FORMATS = { en: { day: dayFormat("en"), number: numberFormat("en") }, fr: { day: dayFormat("fr"), number: numberFormat("fr") } };
export const dayLabel = (day: number, lang: Lang) => FORMATS[lang].day.format(FIRST_DAY + day * 86_400_000);
export const dayNumber = (day: number) => new Date(FIRST_DAY + day * 86_400_000).getUTCDate();
export const startDay = (job: Job, lang: Lang) => dayLabel(Math.floor(job.start / 24), lang);
export const startLabel = (job: Job, lang: Lang) => `${startDay(job, lang)}, ${job.start % 24}${lang === "fr" ? " h" : ":00"}`;
export const coordinate = (value: number, lang: Lang) => FORMATS[lang].number.format(value);
