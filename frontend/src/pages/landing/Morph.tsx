import { useEffect, useRef, useState } from "react";
import {
  DAYS, JOBS, KINDS, MAX_PER_DAY, SITES, TEAMS, TRACKED, TRACKS, coordinate, dayLabel, dayNumber, kindOf, startLabel,
  type Job, type Kind,
} from "./data";
import Cloud from "./Cloud";
import { isLand } from "./land";
import { translate, useLang, type Lang, type Text } from "./lang";

/** What each scroll step of the opening shows. The first one is the hero itself. */
const VIEWS = [
  { id: "table", label: { en: "Table", fr: "Tableau" }, question: { en: "What", fr: "Quoi" } },
  { id: "links", label: { en: "Links", fr: "Relations" }, question: { en: "With whom", fr: "Avec qui" } },
  { id: "globe", label: "Globe", question: { en: "Where", fr: "Où" } },
  { id: "calendar", label: { en: "Calendar", fr: "Calendrier" }, question: { en: "When", fr: "Quand" } },
  { id: "timeline", label: { en: "Timeline", fr: "Chronologie" }, question: { en: "Who", fr: "Qui" } },
];
const LAST = VIEWS.length - 1;
/** Positions in VIEWS. */
const TABLE = 0, LINKS = 1, GLOBE = 2, CALENDAR = 3, TIMELINE = 4;
const FONT = "'Mona Sans Landing', sans-serif";
const ROW = 31;
const RAD = Math.PI / 180;

type Box = { x: number; y: number; w: number; h: number; a: number };
type Region = { x: number; y: number; w: number; h: number; narrow: boolean };
type Rotation = { lon: number; lat: number };
type Vector = [number, number, number];

/** How the globe draws the jobs: the display modes of the Globe app. */
type Mode = "points" | "gathered" | "heat";
const MODES: { id: Mode; label: string | Text }[] = [
  { id: "points", label: "Points" }, { id: "gathered", label: { en: "Grouped", fr: "Regroupés" } }, { id: "heat", label: { en: "Heatmap", fr: "Carte de chaleur" } },
];
/** The scroll stops on the globe for this many extra steps, while its displays follow one another. */
const DWELL = 1.4;
/** Length of the scroll, in steps from one view to the next. The height of .lp-morph follows it. */
const TRACK = LAST + DWELL;
/** Where in the stop each display takes over: all three get the same share, counting the still moments around the stop. */
const MODE_FROM = [0, 0.28, 0.72];
/** The view at a position of the scroll, and the way back. */
const viewAt = (at: number) => at <= GLOBE ? at : Math.max(GLOBE, at - DWELL);
const positionOf = (index: number) => index <= GLOBE ? index : index + DWELL;
const modeAt = (at: number): Mode => {
  const within = (at - GLOBE) / DWELL;
  return MODES[within >= MODE_FROM[2] ? 2 : within >= MODE_FROM[1] ? 1 : 0].id;
};
/** Where to scroll for a display: the middle of its share of the stop, or its start for the first. */
const modePosition = (index: number) => GLOBE + DWELL * [0, 0.5, 1][index];

const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Evenly spaced dots over the land, as unit vectors. */
const LAND = (() => {
  const points: number[] = [];
  for (let lat = -57; lat <= 81; lat += 1.7) {
    const count = Math.round(360 / 1.7 * Math.cos(lat * RAD));
    for (let i = 0; i < count; i++) {
      const lon = i / count * 360 - 180;
      if (!isLand(lat, lon)) continue;
      points.push(Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD));
    }
  }
  return new Float32Array(points);
})();
const JOB_VECTORS = JOBS.map(({ lat, lon }): Vector => [
  Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD),
]);
/** Jobs close to one another, for the gathered display. */
const GROUPS = (() => {
  const near = Math.cos(13 * RAD);
  const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const groups: { centre: Vector; jobs: Job[] }[] = [];
  const closest = (vector: Vector) => groups.reduce((best, group, index) => {
    const value = dot(group.centre, vector);
    return value > best.value ? { index, value } : best;
  }, { index: -1, value: near });
  for (const vector of JOB_VECTORS) if (closest(vector).index < 0) groups.push({ centre: vector, jobs: [] });
  JOBS.forEach((job, index) => groups[closest(JOB_VECTORS[index]).index].jobs.push(job));
  for (const group of groups) {
    const sum = group.jobs.reduce<Vector>((total, job) => total.map((value, axis) => value + JOB_VECTORS[job.index][axis]) as Vector, [0, 0, 0]);
    const length = Math.hypot(...sum) || 1;
    if (group.jobs.length) group.centre = sum.map((value) => value / length) as Vector;
  }
  return groups.filter((group) => group.jobs.length);
})();
const GROUP_OF: number[] = [];
GROUPS.forEach((group, index) => group.jobs.forEach((job) => { GROUP_OF[job.index] = index; }));
/** The scale of the heat maps of the Globe app: position, then red, green, blue and opacity. */
const HEAT = [[0, 37, 99, 235, 0], [0.15, 37, 99, 235, 0.55], [0.35, 6, 182, 212, 0.75], [0.55, 132, 204, 22, 0.85], [0.75, 250, 204, 21, 0.92], [1, 239, 68, 68, 1]];
const HEAT_COLORS = (() => {
  const colors = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const at = i / 255, end = Math.max(1, HEAT.findIndex((stop) => stop[0] >= at)), a = HEAT[end - 1], b = HEAT[end];
    const t = (at - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 4; c++) colors[i * 4 + c] = (a[c + 1] + (b[c + 1] - a[c + 1]) * t) * (c === 3 ? 255 : 1);
  }
  return colors;
})();

function rotate(x: number, y: number, z: number, r: Rotation): [number, number, number] {
  const cl = Math.cos(-r.lon * RAD), sl = Math.sin(-r.lon * RAD);
  const x1 = x * cl + z * sl, z1 = z * cl - x * sl;
  const cp = Math.cos(r.lat * RAD), sp = Math.sin(r.lat * RAD);
  return [x1, y * cp - z1 * sp, z1 * cp + y * sp];
}

/** Smaller than the other views: the rows that fit above the steps, the last ones fading out. */
const tableOf = (r: Region) => {
  // Set back from the text on wide screens only: the columns need about 560px.
  const inset = r.narrow ? 0 : r.w * 0.12 * clamp((r.w - 600) / 150);
  const x = r.x + inset, y = r.narrow ? r.y : r.y + 30;
  const w = r.narrow ? r.w : r.w - inset - Math.min(64, r.x * 0.093);
  const rows = Math.min(JOBS.length, Math.max(6, Math.floor((r.y + r.h - y) / ROW) - 1));
  return { x, y, w, rows, fade: (index: number) => clamp((rows - index) / 4) };
};

const globeOf = (r: Region) => ({
  cx: r.x + r.w * 0.5,
  cy: r.y + r.h * 0.51,
  radius: Math.min(r.w, r.h) * (r.narrow ? 0.43 : 0.42),
});

const calendarOf = (r: Region) => {
  const right = r.narrow ? 0 : 40;
  return { top: r.y + 26, cw: (r.w - right) / 7, ch: (r.h - 26) / 5 };
};

const timelineOf = (r: Region) => {
  const left = r.narrow ? 62 : 84, right = r.narrow ? 0 : 40;
  return { x: r.x + left, w: r.w - left - right, top: r.y + 26, band: (r.h - 26) / TEAMS.length };
};

/** Relations: the teams line up on the left, where the timeline has them too, and the sites on the right. */
const linksOf = (r: Region) => {
  const { x, top, band } = timelineOf(r);
  return { x, w: r.x + r.w - (r.narrow ? 84 : 172) - x, top, band, row: (r.h - 26) / SITES.length };
};
type Focus = { side: "team" | "site"; index: number } | null;
const SITE_COUNTS = SITES.map((_, site) => JOBS.filter((job) => job.site === site).length);
/** Where each link leaves its team and reaches its site, from -0.5 to 0.5: side by side, in the order that crosses least. */
const ENDS = (() => {
  const ends = JOBS.map(() => ({ from: 0, to: 0 }));
  const spread = (jobs: Job[], end: "from" | "to") => jobs.forEach((job, index) => { ends[job.index][end] = (index + 0.5) / jobs.length - 0.5; });
  TEAMS.forEach((_, team) => spread(JOBS.filter((job) => job.team === team).sort((a, b) => a.site - b.site), "from"));
  SITES.forEach((_, site) => spread(JOBS.filter((job) => job.site === site).sort((a, b) => a.team - b.team), "to"));
  return ends;
})();

/** A point of the link of a job, from its team (0) to its site (1). */
function onLink(job: Job, links: ReturnType<typeof linksOf>, t: number): [number, number] {
  const { x, w, top, band, row } = links, { from, to } = ENDS[job.index];
  return [x + w * t, mix(top + (job.team + 0.5 + from * 0.7) * band, top + (job.site + 0.5 + to * 0.6) * row, ease(t))];
}

function boxAt(view: number, job: Job, r: Region, rotation: Rotation, viewportHeight: number, modes: Record<Mode, number>, flow: number): Box {
  if (view === TABLE) {
    const table = tableOf(r), y = table.y + ROW * (job.index + 1);
    // The other rows wait just under the screen, so that they all take part in the flight.
    if (job.index >= table.rows) return { x: r.x + (job.index * 37 % 100) / 100 * r.w * 0.9, y: viewportHeight + 20 + (job.index % 40) * 14, w: 40, h: 5, a: 0.6 };
    return { x: table.x, y, w: table.w, h: ROW - 1, a: 0.13 * table.fade(job.index) };
  }
  if (view === GLOBE) {
    const { cx, cy, radius } = globeOf(r);
    const [x, y, z] = rotate(...JOB_VECTORS[job.index], rotation);
    const size = r.narrow ? 3 : 4.5;
    const box = { x: cx + x * radius - size / 2, y: cy - y * radius - size / 2, w: size, h: size, a: clamp(z * 5 + 0.25) };
    if (job.index === TRACKED) return box;
    // Gathering: the points run to the middle of their group, whose circle then stands for them.
    if (modes.gathered) {
      const [gx, gy] = rotate(...GROUPS[GROUP_OF[job.index]].centre, rotation);
      box.x = mix(box.x, cx + gx * radius - size / 2, ease(modes.gathered));
      box.y = mix(box.y, cy - gy * radius - size / 2, ease(modes.gathered));
    }
    box.a *= (1 - clamp(modes.gathered * 4 - 3)) * (1 - modes.heat);
    return box;
  }
  const day = Math.floor(job.start / 24);
  if (view === CALENDAR) {
    const { top, cw, ch } = calendarOf(r);
    const head = r.narrow ? 15 : 26;
    const step = Math.min(9, (ch - head - 4) / MAX_PER_DAY);
    return {
      x: r.x + (day % 7) * cw + (r.narrow ? 3 : 8), y: top + Math.floor(day / 7) * ch + head + job.dayRank * step,
      w: cw - (r.narrow ? 6 : 16), h: Math.max(1.5, step - 2), a: 1,
    };
  }
  if (view === LINKS) {
    // Each job travels slowly along its link, over and over; the tracked one waits halfway.
    const along = job.index === TRACKED ? 0.5 : ((job.index * 61 % 100) / 100 + flow * 0.012) % 1;
    const [px, py] = onLink(job, linksOf(r), 0.04 + along * 0.92);
    const size = r.narrow ? 2.5 : 4;
    return { x: px - size / 2, y: py - size / 2, w: size, h: size, a: clamp(Math.min(along, 1 - along) * 14) };
  }
  const { x, w, top, band } = timelineOf(r);
  const step = (band - 10) / TRACKS[job.team];
  const from = x + job.start / (DAYS * 24) * w;
  return {
    x: from, y: top + job.team * band + 5 + job.track * step,
    w: Math.max(2, Math.min(job.hours / (DAYS * 24) * w, x + w - from)), h: Math.max(1.5, Math.min(12, step - 2)), a: 1,
  };
}

function columnsOf(r: Region, lang: Lang) {
  const all = [
    { label: { en: "Reference", fr: "Référence" }, at: 0.025, text: (job: Job) => job.ref },
    { label: "Latitude", at: 0.155, text: (job: Job) => coordinate(job.lat, lang) },
    { label: "Longitude", at: 0.275, text: (job: Job) => coordinate(job.lon, lang) },
    { label: "Type", at: 0.41, text: (job: Job) => translate(lang)(kindOf(job.kind).label) },
    { label: { en: "Team", fr: "Équipe" }, at: 0.58, text: (job: Job) => TEAMS[job.team] },
    { label: { en: "Start", fr: "Début" }, at: 0.71, text: (job: Job) => startLabel(job, lang) },
    { label: { en: "Duration", fr: "Durée" }, at: 0.89, text: (job: Job) => `${job.hours} h` },
  ];
  return r.narrow ? [{ ...all[0], at: 0.03 }, { ...all[1], at: 0.26 }, { ...all[2], at: 0.46 }, { ...all[3], at: 0.69 }] : all;
}

function drawTable(ctx: CanvasRenderingContext2D, r: Region, alpha: number, lang: Lang) {
  const { x, y, w, rows, fade } = tableOf(r);
  ctx.textBaseline = "middle";
  const columns = columnsOf(r, lang);
  ctx.font = `400 12px ${FONT}`;
  ctx.fillStyle = `rgba(255,255,255,${0.55 * alpha})`;
  for (const column of columns) ctx.fillText(translate(lang)(column.label), x + column.at * w, y + ROW / 2);
  for (const job of JOBS.slice(0, rows)) {
    const tracked = job.index === TRACKED;
    ctx.font = `${tracked ? 600 : 400} 12px ${FONT}`;
    ctx.fillStyle = `rgba(255,255,255,${(tracked ? 1 : 0.78) * alpha * fade(job.index)})`;
    for (const column of columns) ctx.fillText(column.text(job), x + column.at * w, y + ROW * (job.index + 1.5));
  }
}

function drawGlobe(ctx: CanvasRenderingContext2D, r: Region, alpha: number, rotation: Rotation) {
  const { cx, cy, radius } = globeOf(r);
  ctx.strokeStyle = `rgba(255,255,255,${0.22 * alpha})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  // Hides the cloud behind it: its points would pass for data.
  ctx.fillStyle = `rgba(0,0,0,${alpha})`;
  ctx.fill();
  ctx.fillStyle = `rgba(255,255,255,${0.035 * alpha})`;
  ctx.fill();
  ctx.stroke();
  const size = r.narrow ? 1.4 : 2.2;
  for (let shade = 0; shade < 3; shade++) {
    ctx.fillStyle = `rgba(255,255,255,${(0.3 + shade * 0.17) * alpha})`;
    for (let i = 0; i < LAND.length; i += 3) {
      const [x, y, z] = rotate(LAND[i], LAND[i + 1], LAND[i + 2], rotation);
      if (z <= 0.02 || Math.min(2, Math.floor(z * 3)) !== shade) continue;
      ctx.fillRect(cx + x * radius, cy - y * radius, size, size);
    }
  }
}

/** One circle per group: how many jobs, and the share of each type around it. */
function drawGathered(ctx: CanvasRenderingContext2D, r: Region, alpha: number, rotation: Rotation, only: Kind | null) {
  const { cx, cy, radius } = globeOf(r);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const group of GROUPS) {
    const [x, y, z] = rotate(...group.centre, rotation);
    const jobs = only ? group.jobs.filter((job) => job.kind === only) : group.jobs;
    if (z < 0.05 || !jobs.length) continue;
    const size = (r.narrow ? 7 : 11) + Math.sqrt(jobs.length) * (r.narrow ? 1.2 : 2.3);
    const px = cx + x * radius, py = cy - y * radius;
    ctx.globalAlpha = alpha * clamp((z - 0.05) * 4);
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.arc(px, py, size, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = r.narrow ? 2.5 : 4;
    let from = -Math.PI / 2;
    for (const kind of KINDS) {
      const to = from + jobs.filter((job) => job.kind === kind.id).length / jobs.length * Math.PI * 2;
      if (to > from) {
        ctx.strokeStyle = kind.color;
        ctx.beginPath();
        ctx.arc(px, py, size, from, to);
        ctx.stroke();
      }
      from = to;
    }
    ctx.fillStyle = "#fff";
    ctx.font = `600 ${r.narrow ? 10 : 13}px ${FONT}`;
    ctx.fillText(String(jobs.length), px, py + 0.5);
  }
  ctx.textAlign = "start";
  ctx.globalAlpha = 1;
}

/** Density of the jobs: soft spots added up on a small canvas, then coloured by how much they overlap. */
function createHeat() {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return (target: CanvasRenderingContext2D, r: Region, alpha: number, rotation: Rotation, weights: Record<Kind, number>) => {
    if (!ctx) return;
    const { cx, cy, radius } = globeOf(r);
    const size = Math.max(2, Math.round(Math.min(260, radius)));
    if (canvas.width !== size) canvas.width = canvas.height = size;
    ctx.clearRect(0, 0, size, size);
    const half = size / 2, spot = half * 0.15;
    for (const job of JOBS) {
      const [x, y, z] = rotate(...JOB_VECTORS[job.index], rotation);
      if (z < 0) continue;
      const px = half + x * half, py = half - y * half;
      const paint = ctx.createRadialGradient(px, py, 0, px, py, spot);
      paint.addColorStop(0, `rgba(0,0,0,${0.17 * weights[job.kind] * clamp(z * 4)})`);
      paint.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = paint;
      ctx.fillRect(px - spot, py - spot, spot * 2, spot * 2);
    }
    const image = ctx.getImageData(0, 0, size, size);
    for (let i = 0; i < image.data.length; i += 4) {
      const level = image.data[i + 3] * 4;
      for (let c = 0; c < 4; c++) image.data[i + c] = HEAT_COLORS[level + c];
    }
    ctx.putImageData(image, 0, 0);
    target.save();
    target.beginPath();
    target.arc(cx, cy, radius, 0, Math.PI * 2);
    target.clip();
    target.globalAlpha = alpha;
    target.drawImage(canvas, cx - radius, cy - radius, radius * 2, radius * 2);
    target.restore();
  };
}

const WEEKDAYS: Record<Lang, string[]> = {
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  fr: ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."],
};
function drawCalendar(ctx: CanvasRenderingContext2D, r: Region, alpha: number, lang: Lang) {
  const { top, cw, ch } = calendarOf(r);
  ctx.textBaseline = "middle";
  ctx.font = `400 ${r.narrow ? 11 : 13}px ${FONT}`;
  ctx.strokeStyle = `rgba(255,255,255,${0.14 * alpha})`;
  ctx.lineWidth = 1;
  WEEKDAYS[lang].forEach((name, index) => {
    ctx.fillStyle = `rgba(255,255,255,${0.55 * alpha})`;
    ctx.fillText(name, r.x + index * cw + (r.narrow ? 3 : 8), r.y + 10);
  });
  for (let day = 0; day < DAYS; day++) {
    const x = r.x + (day % 7) * cw, y = top + Math.floor(day / 7) * ch;
    ctx.beginPath();
    ctx.moveTo(x, y + 0.5);
    ctx.lineTo(x + cw - (r.narrow ? 2 : 6), y + 0.5);
    ctx.stroke();
    ctx.fillStyle = `rgba(255,255,255,${(day < 4 ? 0.4 : 0.85) * alpha})`;
    ctx.fillText(String(dayNumber(day)), x + (r.narrow ? 3 : 8), y + (r.narrow ? 8 : 14));
  }
}

function drawTimeline(ctx: CanvasRenderingContext2D, r: Region, alpha: number, lang: Lang) {
  const { x, w, top, band } = timelineOf(r);
  ctx.textBaseline = "middle";
  ctx.lineWidth = 1;
  ctx.font = `400 ${r.narrow ? 11 : 13}px ${FONT}`;
  for (let week = 0; week < 5; week++) {
    const at = Math.round(x + week / 5 * w) + 0.5;
    ctx.strokeStyle = `rgba(255,255,255,${0.14 * alpha})`;
    ctx.beginPath();
    ctx.moveTo(at, r.y);
    ctx.lineTo(at, top + band * TEAMS.length);
    ctx.stroke();
    ctx.fillStyle = `rgba(255,255,255,${0.55 * alpha})`;
    ctx.fillText(dayLabel(week * 7, lang), at + 6, r.y + 10);
  }
  TEAMS.forEach((_, index) => {
    ctx.strokeStyle = `rgba(255,255,255,${0.1 * alpha})`;
    ctx.beginPath();
    ctx.moveTo(r.x, Math.round(top + index * band) + 0.5);
    ctx.lineTo(x + w, Math.round(top + index * band) + 0.5);
    ctx.stroke();
  });
}

/** The names of the teams, shared by the timeline and the relations. */
function drawTeams(ctx: CanvasRenderingContext2D, r: Region, alpha: number, focus: Focus, strength: number) {
  const { top, band } = timelineOf(r);
  ctx.textBaseline = "middle";
  ctx.font = `400 ${r.narrow ? 11 : 13}px ${FONT}`;
  TEAMS.forEach((team, index) => {
    const lit = !focus || focus.side === "site" || focus.index === index;
    ctx.fillStyle = `rgba(255,255,255,${(lit ? 0.85 : mix(0.85, 0.35, strength)) * alpha})`;
    ctx.fillText(team, r.x, top + (index + 0.5) * band);
  });
}

/** One link per job, growing from its team to its site. `strength`: how far the links of the pointed name stand out. */
function drawLinks(ctx: CanvasRenderingContext2D, r: Region, alpha: number, weights: Record<Kind, number>, focus: Focus, strength: number, lang: Lang) {
  const links = linksOf(r), reach = ease(alpha);
  const trace = (job: Job) => {
    ctx.moveTo(...onLink(job, links, 0));
    for (let i = 1; i <= 18; i++) ctx.lineTo(...onLink(job, links, i / 18 * reach));
  };
  const isLit = (job: Job) => !focus || (focus.side === "team" ? job.team : job.site) === focus.index;
  ctx.lineWidth = 1;
  for (const kind of KINDS) {
    for (const lit of [false, true]) {
      ctx.globalAlpha = alpha * weights[kind.id] * mix(0.26, lit ? 0.85 : 0.05, focus ? strength : 0);
      ctx.strokeStyle = kind.color;
      ctx.beginPath();
      for (const job of JOBS) if (job.kind === kind.id && job.index !== TRACKED && isLit(job) === lit) trace(job);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = alpha * (isLit(JOBS[TRACKED]) ? 0.9 : mix(0.9, 0.2, strength));
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  trace(JOBS[TRACKED]);
  ctx.stroke();
  ctx.globalAlpha = 1;

  ctx.textBaseline = "middle";
  const x = links.x + links.w + 10;
  SITES.forEach((site, index) => {
    const lit = !focus || focus.side === "team" || focus.index === index;
    const y = links.top + (index + 0.5) * links.row, shade = lit ? 1 : mix(1, 0.4, strength);
    ctx.font = `400 ${r.narrow ? 10 : 13}px ${FONT}`;
    ctx.fillStyle = `rgba(255,255,255,${0.85 * shade * alpha})`;
    ctx.fillText(translate(lang)(site.name), x, y);
    if (r.narrow) return;
    ctx.fillStyle = `rgba(255,255,255,${0.5 * shade * alpha})`;
    ctx.fillText(String(SITE_COUNTS[index]), x + 98, y);
  });
}

export default function Morph({ contact }: { contact: React.ReactNode }) {
  const { lang, t } = useLang();
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const [view, setView] = useState(0);
  const [only, setOnly] = useState<Kind | null>(null);
  const [tip, setTip] = useState<{ job: Job; x: number; y: number } | null>(null);
  const onlyRef = useRef(only);
  onlyRef.current = only;
  // Read on every frame: changing the language must not restart the drawing.
  const langRef = useRef(lang);
  langRef.current = lang;
  // The display of the globe follows the scroll.
  const [mode, setMode] = useState<Mode>("points");

  useEffect(() => {
    const section = sectionRef.current, canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!section || !canvas || !ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const boxes: Box[] = JOBS.map(() => ({ x: 0, y: 0, w: 0, h: 0, a: 0 }));
    const rotation: Rotation = { lon: 14, lat: 24 };
    const drag = { active: false, x: 0, y: 0, lon: 0, lat: 0 };
    let position = -1, shown = 0, frame = 0, width = 0, height = 0, swing = 0, last = 0;
    const dim = { delivery: 1, maintenance: 1, emergency: 1 };
    const modes: Record<Mode, number> = { points: 1, gathered: 0, heat: 0 };
    const drawHeat = createHeat();
    // The team or site being pointed at in the relations; kept while its links fade back.
    let pointed: Focus = null, focus: Focus = null, strength = 0;

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    };

    const regionOf = (): Region => width < 900
      ? { x: 20, y: height * 0.5, w: width - 40, h: height * 0.5 - 92, narrow: true }
      : { x: width * 0.43, y: 96, w: width * 0.57, h: height - 226, narrow: false };

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const elapsed = Math.min(50, now - last);
      last = now;
      const rect = section.getBoundingClientRect();
      const target = clamp(-rect.top / Math.max(1, rect.height - height)) * TRACK;
      // The picture catches up with the scroll position, which smooths mouse wheels.
      if (position < 0) position = target;
      position = reduced || Math.abs(target - position) < 0.0005 ? target : mix(position, target, 1 - Math.exp(-elapsed / 110));
      shown = reduced ? Math.round(viewAt(position)) : viewAt(position);
      setView(Math.round(shown));
      const display = modeAt(position);
      setMode(display);
      // Each step fills up while the page scrolls towards it, the globe until its last display.
      stepsRef.current?.querySelectorAll<HTMLElement>("b").forEach((bar, index) => {
        bar.style.transform = `scaleX(${index === GLOBE ? clamp((position - GLOBE + 1) / (1 + DWELL)) : clamp(shown - index + 1)})`;
      });

      const from = Math.min(LAST - 1, Math.floor(shown));
      // Each view holds still for a while before and after its change.
      const step = clamp((shown - from - 0.22) / 0.56);
      if (!reduced && !drag.active) swing += elapsed / 1000;
      const turned: Rotation = { lon: rotation.lon + Math.sin(swing * 0.16) * 26, lat: rotation.lat };
      const region = regionOf();
      ctx.clearRect(0, 0, width, height);

      const weight = (index: number) => index === from ? clamp(1 - step * 2.4) : index === from + 1 ? clamp(step * 2.4 - 1.4) : 0;
      for (const item of MODES) {
        const goal = display === item.id ? 1 : 0;
        // Straight to the end: a leftover would keep the points hidden.
        modes[item.id] = reduced || Math.abs(goal - modes[item.id]) < 0.002 ? goal : mix(modes[item.id], goal, 1 - Math.exp(-elapsed / 160));
      }
      if (weight(TABLE)) {
        // Same as behind the globe: no point of the cloud between the figures.
        const { x, y, w, rows } = tableOf(region);
        ctx.fillStyle = `rgba(0,0,0,${weight(TABLE)})`;
        ctx.fillRect(x, y, w, ROW * (rows + 1));
      }
      if (weight(GLOBE)) {
        drawGlobe(ctx, region, weight(GLOBE), turned);
        if (modes.heat) drawHeat(ctx, region, weight(GLOBE) * modes.heat, turned, dim);
      }
      if (weight(CALENDAR)) drawCalendar(ctx, region, weight(CALENDAR), langRef.current);
      if (weight(TIMELINE)) drawTimeline(ctx, region, weight(TIMELINE), langRef.current);
      if (pointed) focus = pointed;
      strength = reduced ? Number(Boolean(pointed)) : mix(strength, pointed ? 1 : 0, 1 - Math.exp(-elapsed / 90));
      const teams = weight(LINKS) + weight(TIMELINE);
      if (teams) drawTeams(ctx, region, teams, focus, strength);

      for (const kind of KINDS) {
        const goal = !onlyRef.current || onlyRef.current === kind.id ? 1 : 0.12;
        dim[kind.id] = reduced ? goal : mix(dim[kind.id], goal, 0.15);
      }
      if (weight(LINKS)) drawLinks(ctx, region, weight(LINKS), dim, focus, strength, langRef.current);
      for (const job of JOBS) {
        const delay = ((job.index * 61) % 100) / 100 * 0.45;
        const t = ease(clamp(step * 1.45 - delay));
        const a = boxAt(from, job, region, turned, height, modes, swing);
        const b = t > 0 ? boxAt(from + 1, job, region, turned, height, modes, swing) : a;
        const box = boxes[job.index];
        // Shrinks first, then travels: a row becomes a point before it leaves.
        const s = t > 0 ? ease(clamp(t * 1.6)) : 0;
        box.w = mix(a.w, b.w, s);
        box.h = mix(a.h, b.h, s);
        const arc = Math.sin(t * Math.PI) * ((job.index % 7) - 3) * 14;
        box.x = mix(a.x, b.x, t) + arc;
        box.y = mix(a.y, b.y, t) - Math.abs(arc);
        box.a = mix(a.a, b.a, t) * (job.index === TRACKED ? 1 : dim[job.kind]);
        if (focus && weight(LINKS) && (focus.side === "team" ? job.team : job.site) !== focus.index) box.a *= mix(1, 0.12, strength * weight(LINKS));
        if (box.y > height || box.a < 0.01 || job.index === TRACKED) continue;
        ctx.globalAlpha = box.a;
        ctx.fillStyle = kindOf(job.kind).color;
        ctx.fillRect(box.x, box.y, box.w, box.h);
      }
      ctx.globalAlpha = 1;
      const gathered = clamp(modes.gathered * 4 - 3) * weight(GLOBE);
      if (gathered) drawGathered(ctx, region, gathered, turned, onlyRef.current);
      if (weight(TABLE)) drawTable(ctx, region, weight(TABLE), langRef.current);

      // The tracked job: white in every view, named once it is no longer a row.
      const mark = boxes[TRACKED];
      const named = from === 0 ? clamp(step * 3 - 2) : 1;
      // Gathered, it is counted in the circle of its group.
      const alone = 1 - gathered;
      ctx.globalAlpha = (from === 0 ? mix(0.2, 1, step) : Math.max(0.25, mark.a)) * alone;
      ctx.fillStyle = "#fff";
      const grow = named * 1.5;
      ctx.fillRect(mark.x - grow, mark.y - grow, mark.w + grow * 2, mark.h + grow * 2);
      if (named) {
        const { team, site } = JOBS[TRACKED];
        const apart = focus && weight(LINKS) && (focus.side === "team" ? team : site) !== focus.index ? strength * weight(LINKS) : 0;
        ctx.globalAlpha = named * alone * mix(1, 0.3, apart);
        ctx.font = `600 13px ${FONT}`;
        ctx.textBaseline = "middle";
        const label = JOBS[TRACKED].ref;
        const labelWidth = ctx.measureText(label).width + 14;
        const lx = clamp(mark.x + mark.w + 10, 8, width - labelWidth - 8), ly = mark.y + mark.h / 2 - 12;
        ctx.fillRect(lx, ly, labelWidth, 24);
        ctx.fillStyle = "#000";
        ctx.fillText(label, lx + 7, ly + 12.5);
      }
      ctx.globalAlpha = 1;
    };

    const find = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left, y = event.clientY - rect.top;
      let best: Job | null = null, distance = 7;
      for (const job of JOBS) {
        const box = boxes[job.index];
        if (box.a < 0.1) continue;
        const d = Math.hypot(Math.max(box.x - x, 0, x - box.x - box.w), Math.max(box.y - y, 0, y - box.y - box.h));
        if (d < distance) { distance = d; best = job; }
      }
      return best && Math.round(shown) > 0 ? { job: best, x: Math.min(x, width - 240), y: Math.min(y, height - 130) } : null;
    };
    /** The team or the site whose name is under the pointer, in the relations. */
    const nameAt = (event: PointerEvent): Focus => {
      if (Math.round(shown) !== LINKS) return null;
      const rect = canvas.getBoundingClientRect(), region = regionOf(), { x, w, top, band, row } = linksOf(region);
      const px = event.clientX - rect.left, py = event.clientY - rect.top - top;
      if (py < 0 || py >= region.h - 26 || px < region.x - 8) return null;
      if (px < x) return { side: "team", index: Math.floor(py / band) };
      return px > x + w ? { side: "site", index: Math.floor(py / row) } : null;
    };
    const onMove = (event: PointerEvent) => {
      if (drag.active) {
        rotation.lon = drag.lon - (event.clientX - drag.x) * 0.3;
        rotation.lat = clamp(drag.lat + (event.clientY - drag.y) * 0.3, -60, 75);
        setTip(null);
        return;
      }
      pointed = nameAt(event);
      setTip(pointed ? null : find(event));
      canvas.style.cursor = Math.round(shown) === GLOBE ? "grab" : "";
    };
    const onDown = (event: PointerEvent) => {
      if (Math.round(shown) !== GLOBE) { pointed = nameAt(event); setTip(pointed ? null : find(event)); return; }
      Object.assign(drag, { active: true, x: event.clientX, y: event.clientY, lon: rotation.lon, lat: rotation.lat });
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = "grabbing";
    };
    const onUp = () => { drag.active = false; canvas.style.cursor = ""; };
    // A finger leaves as soon as it is lifted: what it touched stays lit.
    const onLeave = (event: PointerEvent) => { if (event.pointerType !== "touch") pointed = null; setTip(null); };

    resize();
    const resizer = new ResizeObserver(resize);
    resizer.observe(canvas);
    // Nothing is drawn once the opening has left the screen.
    const watcher = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(frame);
      if (entry.isIntersecting) { last = performance.now(); frame = requestAnimationFrame(draw); }
    });
    watcher.observe(section);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      resizer.disconnect();
      watcher.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  const scrollToPosition = (at: number) => {
    const section = sectionRef.current, scroller = section?.closest<HTMLElement>(".ui-scroll-area");
    if (!section || !scroller) return;
    scroller.scrollTo({ top: section.offsetTop + (section.offsetHeight - scroller.clientHeight) * at / TRACK });
  };
  const goTo = (index: number) => scrollToPosition(positionOf(index));

  const tracked = JOBS[TRACKED];
  return (
    <section ref={sectionRef} id="data" className="lp-morph" aria-label={t({ en: "The same data in five views", fr: "Les mêmes données dans cinq vues" })}>
      <div className="lp-stage">
        <Cloud />
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={t({ en: "Animation: 360 fictional jobs move from a table to the links between teams and sites, then to a globe, a calendar and a timeline.", fr: "Animation : 360 interventions fictives passent d’un tableau aux relations entre équipes et sites, puis à un globe, à un calendrier et à une chronologie." })}
        />
        <div className="lp-copy">
          <div className="lp-slide" data-on={view === TABLE} inert={view !== TABLE}>
            <h1>{t({ en: "Your spreadsheets know more than they show.", fr: "Vos tableaux en savent plus qu’ils n’en disent." })}</h1>
            <p>{t({ en: "Polarstar is an operational hub. It connects your databases, files and APIs, then shows the same data where it makes sense.", fr: "Polarstar est un hub opérationnel. Il relie vos bases, vos fichiers et vos API, puis montre les mêmes données là où elles prennent sens." })}</p>
            <div className="lp-actions">{contact}</div>
          </div>
          <div className="lp-slide" data-on={view === LINKS} inert={view !== LINKS}>
            <h2>{t({ en: "Follow the links, and you see what holds together.", fr: "En suivant les liens, on voit ce qui tient ensemble." })}</h2>
            <p>{t({ en: "Each job links a team to a site. Point at a name: its links light up, and you see who goes where, and who each site depends on.", fr: "Chaque intervention relie une équipe à un site. Pointez un nom\u00a0: ses liens s’allument, et l’on voit qui va où, et de qui chaque site dépend." })}</p>
          </div>
          <div className="lp-slide" data-on={view === GLOBE} inert={view !== GLOBE}>
            <h2>{t({ en: "On a globe, you see where.", fr: "Sur un globe, on voit où." })}</h2>
            <p>{t({ en: "Two columns, latitude and longitude, and every row finds its place. As points, then grouped, then as a heatmap: keep scrolling, or spin the Earth.", fr: "Deux colonnes, latitude et longitude, et chaque ligne trouve sa place. En points, puis regroupées, puis en carte de chaleur : continuez à scroller, ou faites tourner la Terre." })}</p>
          </div>
          <div className="lp-slide" data-on={view === CALENDAR} inert={view !== CALENDAR}>
            <h2>{t({ en: "In a calendar, you see when.", fr: "Dans un calendrier, on voit quand." })}</h2>
            <p>{t({ en: "The same rows line up by day. Busy weeks and quiet spells show up without a single formula.", fr: "Les mêmes lignes se rangent par jour. Les semaines chargées et les creux apparaissent sans une formule." })}</p>
          </div>
          <div className="lp-slide" data-on={view === TIMELINE} inert={view !== TIMELINE}>
            <h2>{t({ en: "On a timeline, you see who, and for how long.", fr: "Sur une chronologie, on voit qui, et combien de temps." })}</h2>
            <p>{t({ en: "One band per team, one bar per job. Overlaps and idle time have nowhere left to hide.", fr: "Une bande par équipe, une barre par intervention. Les chevauchements et les temps morts n’ont plus où se cacher." })}</p>
          </div>
        </div>
        <div className="lp-key" data-on={view > TABLE} inert={view === TABLE}>
          <div role="group" aria-label={t({ en: "Filter by type", fr: "Filtrer par type" })}>
            {KINDS.map((kind) => (
              <button key={kind.id} type="button" aria-pressed={only === kind.id} onClick={() => setOnly(only === kind.id ? null : kind.id)}>
                <span style={{ background: kind.color }} />{t(kind.label)}
              </button>
            ))}
          </div>
          <p>{t({ en: `In white, ${tracked.ref}: the same job from one view to the next. Fictional data.`, fr: `En blanc, ${tracked.ref} : la même intervention d’une vue à l’autre. Données fictives.` })}</p>
        </div>
        <div className="lp-modes" data-on={view === GLOBE} inert={view !== GLOBE} role="group" aria-label={t({ en: "Globe display", fr: "Affichage du globe" })}>
          {MODES.map((item, index) => (
            <button key={item.id} type="button" aria-pressed={mode === item.id} onClick={() => scrollToPosition(modePosition(index))}>{t(item.label)}</button>
          ))}
        </div>
        <button type="button" className="lp-cue" data-on={view === TABLE} inert={view !== TABLE} onClick={() => goTo(1)}>
          <i aria-hidden="true" />{t({ en: "Scroll to explore", fr: "Scrollez pour explorer" })}
        </button>
        <ol ref={stepsRef} className="lp-steps" aria-label={t({ en: "Steps", fr: "Étapes" })}>
          {VIEWS.map((item, index) => (
            <li key={item.id}>
              <button type="button" aria-current={view === index ? "step" : undefined} data-seen={index <= view} onClick={() => goTo(index)}>
                <i aria-hidden="true"><b /></i>
                <span>{index + 1}</span>
                <strong>{t(item.label)}</strong>
                <em>{t(item.question)}</em>
              </button>
            </li>
          ))}
        </ol>
        {tip && (
          <div className="lp-tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>
            <strong>{tip.job.ref}</strong>
            <span>{t(kindOf(tip.job.kind).label)}, {coordinate(tip.job.lat, lang)}{t({ en: ", ", fr: " ; " })}{coordinate(tip.job.lon, lang)}</span>
            <span>{startLabel(tip.job, lang)}, {t({ en: "for", fr: "pendant" })} {tip.job.hours} h</span>
            <span>{t({ en: "Team", fr: "Équipe" })} {TEAMS[tip.job.team]}</span>
          </div>
        )}
      </div>
    </section>
  );
}
