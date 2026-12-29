/**
 * Dates and ranges for DatePicker and DateRangePicker.
 *
 * Values are plain local strings, `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm`, so they survive JSON, URLs and storage.
 * A range is either relative ("Last 7 days", kept relative: it moves with time), a calendar preset ("This month"),
 * or absolute (from / to, each optional). `null` means all time.
 */

export type RelativeUnit = 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year';
export type CalendarPreset = 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth' | 'thisYear' | 'lastYear';
export type DateRange =
  | { type: 'relative'; amount: number; unit: RelativeUnit }
  | { type: 'preset'; preset: CalendarPreset }
  | { type: 'absolute'; from: string; to: string };
export type RangePreset = { label: string; value: DateRange | null };

const pad = (value: number, size = 2): string => String(value).padStart(size, '0');

/** `YYYY-MM-DD` of a date, in local time. */
export const isoDate = (date: Date): string => `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
/** `YYYY-MM-DDTHH:mm` of a date, in local time. */
export const isoDateTime = (date: Date): string => `${isoDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
export const hasTime = (value: string): boolean => value.includes('T');
export const datePart = (value: string): string => value.slice(0, 10);
export const timePart = (value: string): string => (hasTime(value) ? value.slice(11, 16) : '');

/** A local date string read as a local Date (midnight for a date alone); null when unreadable. */
export function parseLocal(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0));
  return Number.isNaN(date.getTime()) ? null : date;
}

export const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
export const endOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
export const addDays = (date: Date, days: number): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes());
/** Clamped to the month's last day: Jan 31 + 1 month is Feb 28/29. */
export function addMonths(date: Date, months: number): Date {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1, date.getHours(), date.getMinutes());
  target.setDate(Math.min(date.getDate(), new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()));
  return target;
}
/** Weeks start on Monday. */
export const startOfWeek = (date: Date): Date => addDays(startOfDay(date), -((date.getDay() + 6) % 7));

const unitWords: Record<RelativeUnit, string> = { minute: 'minute', hour: 'hour', day: 'day', week: 'week', month: 'month', year: 'year' };
export const RELATIVE_UNITS: RelativeUnit[] = ['minute', 'hour', 'day', 'week', 'month', 'year'];
export const unitLabel = (unit: RelativeUnit, amount: number): string => `${unitWords[unit]}${amount === 1 ? '' : 's'}`;

const presetLabels: Record<CalendarPreset, string> = {
  today: 'Today', yesterday: 'Yesterday', thisWeek: 'This week', lastWeek: 'Last week',
  thisMonth: 'This month', lastMonth: 'Last month', thisYear: 'This year', lastYear: 'Last year',
};

export const DEFAULT_RANGE_PRESETS: RangePreset[] = [
  { label: 'Today', value: { type: 'preset', preset: 'today' } },
  { label: 'Yesterday', value: { type: 'preset', preset: 'yesterday' } },
  { label: 'Last 24 hours', value: { type: 'relative', amount: 24, unit: 'hour' } },
  { label: 'Last 7 days', value: { type: 'relative', amount: 7, unit: 'day' } },
  { label: 'Last 30 days', value: { type: 'relative', amount: 30, unit: 'day' } },
  { label: 'Last 90 days', value: { type: 'relative', amount: 90, unit: 'day' } },
  { label: 'Last 12 months', value: { type: 'relative', amount: 12, unit: 'month' } },
  { label: 'This week', value: { type: 'preset', preset: 'thisWeek' } },
  { label: 'Last week', value: { type: 'preset', preset: 'lastWeek' } },
  { label: 'This month', value: { type: 'preset', preset: 'thisMonth' } },
  { label: 'This year', value: { type: 'preset', preset: 'thisYear' } },
  { label: 'All time', value: null },
];

export const sameRange = (a: DateRange | null, b: DateRange | null): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The instants a range covers; null ends are open.
 * Relative day-based ranges are whole calendar days ending today ("Last 7 days" is today and the 6 days before),
 * so the result stays the same all day long; minutes and hours count back from now.
 */
export function resolveDateRange(range: DateRange | null, now = new Date()): { from: Date | null; to: Date | null } {
  if (!range) return { from: null, to: null };
  const today = startOfDay(now);
  if (range.type === 'relative') {
    const amount = Math.max(1, Math.floor(range.amount));
    switch (range.unit) {
      case 'minute': return { from: new Date(now.getTime() - amount * 60_000), to: null };
      case 'hour': return { from: new Date(now.getTime() - amount * 3_600_000), to: null };
      case 'day': return { from: addDays(today, 1 - amount), to: null };
      case 'week': return { from: addDays(today, 1 - amount * 7), to: null };
      case 'month': return { from: addDays(addMonths(today, -amount), 1), to: null };
      case 'year': return { from: addDays(addMonths(today, -12 * amount), 1), to: null };
    }
  }
  if (range.type === 'preset') {
    const week = startOfWeek(now);
    const month = new Date(now.getFullYear(), now.getMonth(), 1);
    const year = new Date(now.getFullYear(), 0, 1);
    const before = (date: Date) => new Date(date.getTime() - 1);
    switch (range.preset) {
      case 'today': return { from: today, to: endOfDay(today) };
      case 'yesterday': return { from: addDays(today, -1), to: before(today) };
      case 'thisWeek': return { from: week, to: before(addDays(week, 7)) };
      case 'lastWeek': return { from: addDays(week, -7), to: before(week) };
      case 'thisMonth': return { from: month, to: before(addMonths(month, 1)) };
      case 'lastMonth': return { from: addMonths(month, -1), to: before(month) };
      case 'thisYear': return { from: year, to: before(new Date(now.getFullYear() + 1, 0, 1)) };
      case 'lastYear': return { from: new Date(now.getFullYear() - 1, 0, 1), to: before(year) };
    }
  }
  const from = range.from ? parseLocal(range.from) : null;
  const toStart = range.to ? parseLocal(range.to) : null;
  // A date alone ends with its day; a time ends with its minute.
  const to = toStart ? (hasTime(range.to) ? new Date(toStart.getTime() + 59_999) : endOfDay(toStart)) : null;
  return { from, to };
}

/** The range as ISO instants for an API (`from` / `to` left out when open). */
export function rangeToISO(range: DateRange | null, now = new Date()): { from?: string; to?: string } {
  const { from, to } = resolveDateRange(range, now);
  return { ...(from ? { from: from.toISOString() } : {}), ...(to ? { to: to.toISOString() } : {}) };
}

const sameYear = (a: Date, b: Date) => a.getFullYear() === b.getFullYear();
/** "Dec 21, 2026", the year left out when `short` and it is the current one; "Dec 21, 2026, 14:30" with a time. */
export function formatLocal(value: string, short = false): string {
  const date = parseLocal(value);
  if (!date) return value;
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(short && sameYear(date, new Date()) ? {} : { year: 'numeric' }) });
  return hasTime(value) ? `${day}, ${timePart(value)}` : day;
}

/** A short label for a range: "Last 7 days", "This month", "Dec 1 – Dec 21", "Since Dec 1, 2026". */
export function describeDateRange(range: DateRange | null, allTimeLabel = 'All time'): string {
  if (!range) return allTimeLabel;
  if (range.type === 'preset') return presetLabels[range.preset];
  if (range.type === 'relative') {
    if (range.amount === 1) return `Last ${unitWords[range.unit]}`;
    return `Last ${range.amount} ${unitLabel(range.unit, range.amount)}`;
  }
  if (range.from && range.to) {
    if (range.from === range.to) return formatLocal(range.from);
    const from = parseLocal(range.from);
    const to = parseLocal(range.to);
    const short = !!from && !!to && sameYear(from, to) && sameYear(from, new Date());
    if (!hasTime(range.from) && !hasTime(range.to) && from && to && sameYear(from, to) && !short) {
      return `${formatLocal(range.from, true).replace(/, \d{4}$/, '')} – ${formatLocal(range.to)}`;
    }
    return `${formatLocal(range.from, short)} – ${formatLocal(range.to, short)}`;
  }
  if (range.from) return `Since ${formatLocal(range.from)}`;
  if (range.to) return `Until ${formatLocal(range.to)}`;
  return allTimeLabel;
}
