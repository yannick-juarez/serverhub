/** Build date: one date column out of separate year, month, day (and hour, minute, second) columns. */
import { NodeError, asText, type Row, type RowSet } from './graphs.engine';

const PARTS = ['year', 'month', 'day', 'hour', 'minute', 'second'] as const;
type Part = typeof PARTS[number];

/** Column names recognised when none is chosen, lower case and without accents. */
const ALIASES: Record<Part, string[]> = {
  year: ['year', 'yyyy', 'annee', 'yr', 'yy'],
  month: ['month', 'mois', 'mm', 'mon'],
  day: ['day', 'jour', 'dd', 'day_of_month', 'dayofmonth', 'mday'],
  hour: ['hour', 'hours', 'heure', 'heures', 'hh'],
  minute: ['minute', 'minutes'],
  second: ['second', 'seconds', 'seconde', 'secondes', 'sec'],
};
const plain = (text: string) => text.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

const MONTHS = [
  ['january', 'janvier'], ['february', 'fevrier'], ['march', 'mars'], ['april', 'avril'], ['may', 'mai'], ['june', 'juin'],
  ['july', 'juillet'], ['august', 'aout'], ['september', 'septembre'], ['october', 'octobre'], ['november', 'novembre'], ['december', 'decembre'],
];

/** A whole number, also written `09` or `9.0`. */
const whole = (value: unknown): number | null => /^\d+(\.0*)?$/.test(asText(value).trim()) ? Number(asText(value)) : null;

/** 2026, or on two digits 00-69 → 2000s and 70-99 → 1900s. */
function yearOf(value: unknown): number | null {
  const year = whole(value);
  if (year === null || year > 9999) return null;
  return year < 70 ? 2000 + year : year < 100 ? 1900 + year : year;
}

/** 1 to 12, or an English or French name, whole or shortened to three letters or more (`Sept.`, `févr`). */
function monthOf(value: unknown): number | null {
  const number = whole(value);
  if (number !== null) return number;
  const name = plain(asText(value)).replace(/\.$/, '');
  if (name.length < 3) return null;
  const found = MONTHS.flatMap((names, index) => names.some((item) => item.startsWith(name)) ? [index + 1] : []);
  return found.length === 1 ? found[0] : null;
}

type Time = { hour: number; minute: number; second: number };
/** The hour column may hold the whole time (`14:30`, `2:30:15 PM`); the minute and second columns then do not count. */
function timeOf(hour: unknown, minute: unknown, second: unknown): Time | null {
  const match = /^(\d{1,2})(?:\.0*)?(?::(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?)?\s*([ap]m)?$/i.exec(asText(hour).trim());
  if (!match) return null;
  let hours = Number(match[1]);
  if (match[4]) {
    if (hours < 1 || hours > 12) return null;
    hours = hours % 12 + (match[4].toLowerCase() === 'pm' ? 12 : 0);
  }
  const inHour = match[2] !== undefined;
  const minutes = inHour ? Number(match[2]) : asText(minute).trim() ? whole(minute) : 0;
  const secondText = inHour ? match[3] ?? '' : asText(second).trim();
  const seconds = /^(\d+(\.\d*)?)?$/.test(secondText) ? Number(secondText) : NaN;
  if (minutes === null || hours > 23 || minutes > 59 || !(seconds < 60)) return null;
  return { hour: hours, minute: minutes, second: seconds };
}

/** `2026-03-09`, or an ISO time when there is one; null when the parts are not a real date (31 February). */
function dateOf(year: number | null, month: number | null, day: number | null, time: Time | null, utc: boolean): string | null {
  if (year === null || month === null || day === null) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  if (!time) return date.toISOString().slice(0, 10);
  const parts = [year, month - 1, day, time.hour, time.minute, Math.floor(time.second), Math.floor((time.second % 1) * 1000)] as const;
  return (utc ? new Date(Date.UTC(...parts)) : new Date(...parts)).toISOString();
}

export function buildDates(config: Record<string, unknown>, input: RowSet, warnings: string[]): RowSet {
  const target = asText(config.target).trim() || 'date';
  if (!input.rows.length && !input.columns.length) return input;

  const byName = new Map(input.columns.map((column) => [plain(column).replace(/[\s.-]+/g, '_'), column]));
  const columns: Partial<Record<Part, string>> = {};
  for (const part of config.time === false ? PARTS.slice(0, 3) : PARTS) {
    const chosen = asText(config[part]).trim();
    if (chosen && !input.columns.includes(chosen) && !input.rows.some((row) => chosen in row)) throw new NodeError(`The ${part} column "${chosen}" is not in the rows.`);
    const alias = ALIASES[part].find((name) => byName.has(name));
    const column = chosen || (alias && byName.get(alias));
    if (column) columns[part] = column;
  }
  for (const part of ['year', 'month'] as const) if (!columns[part]) throw new NodeError(`No ${part} column was recognised: choose it.`);
  if (!columns.day) warnings.push('No day column: the first of the month is used.');

  const cell = (row: Row, part: Part) => columns[part] === undefined ? undefined : row[columns[part]!];
  const used = new Set(Object.values(columns));
  if (input.columns.includes(target) && !used.has(target)) warnings.push(`The "${target}" column of the input was replaced: choose another name to keep both.`);
  const dropped = config.removeParts === true ? used : new Set<string>();

  let invalid = 0;
  const rows = input.rows.map((row) => {
    // An empty hour leaves a date without a time; an unreadable one makes the whole date unreadable.
    const timed = asText(cell(row, 'hour')).trim() !== '';
    const time = timed ? timeOf(cell(row, 'hour'), cell(row, 'minute'), cell(row, 'second')) : null;
    const date = timed && !time ? null
      : dateOf(yearOf(cell(row, 'year')), monthOf(cell(row, 'month')), columns.day ? whole(cell(row, 'day')) : 1, time, config.timezone === 'utc');
    if (date === null) invalid++;
    const kept = dropped.size ? Object.fromEntries(Object.entries(row).filter(([key]) => !dropped.has(key))) : row;
    return { ...kept, [target]: date };
  });
  if (invalid) warnings.push(`${invalid.toLocaleString('en')} row${invalid > 1 ? 's have' : ' has'} no valid date: "${target}" is left empty.`);
  return { ...input, rows, columns: [...input.columns.filter((column) => column !== target && !dropped.has(column)), target] };
}
