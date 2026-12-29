import type { ColumnKind } from "../../../api/db";

export type DisplayMode = "formatted" | "raw";

export type CellView =
  | { kind: "null" }
  | { kind: "boolean"; value: boolean }
  | { kind: "number"; text: string }
  | { kind: "date"; text: string; detail: string }
  | { kind: "link"; href: string; text: string }
  | { kind: "email"; href: string; text: string }
  | { kind: "json"; preview: string; pretty: string }
  | { kind: "color"; color: string; text: string }
  | { kind: "binary"; text: string }
  | { kind: "mono"; text: string }
  | { kind: "text"; text: string; long: boolean };

const LONG_TEXT = 120;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/;
const URL_PATTERN = /^https?:\/\/[^\s]+$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const COLOR_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_STRING = /^-?\d+(\.\d+)?$/;
/** Integer columns whose name suggests a point in time may hold Unix timestamps. */
const TIME_LIKE_NAME = /(^|_)(at|on|date|time|timestamp|ts|epoch)$|^(created|updated|deleted|modified|expires?|last|started|ended|published)(_|$)/i;

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const dateTimeFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
const relativeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const decimalSeparator = (1.5).toLocaleString().charAt(1);

/** The value as stored: what Raw mode shows, what is copied and edited. */
export function rawText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** Groups digits without going through floating point, so bigint and numeric values stay exact. */
export function formatNumber(value: number | string): string {
  if (typeof value === "number") return Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 20 }) : String(value);
  if (!NUMERIC_STRING.test(value)) return value;
  const [integer, fraction] = value.split(".");
  const grouped = BigInt(integer).toLocaleString();
  return fraction !== undefined ? `${integer.startsWith("-0") ? "-" : ""}${grouped}${decimalSeparator}${fraction}` : grouped;
}

function relative(date: Date): string {
  const seconds = (date.getTime() - Date.now()) / 1000;
  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return relativeFormatter.format(Math.round(seconds / size), unit);
  }
  return relativeFormatter.format(Math.round(seconds), "second");
}

/** Formats an ISO-like date. Values without an offset are wall-clock times and are shown as written, not shifted. */
export function formatDateString(text: string): { text: string; detail: string } | null {
  const match = ISO_DATE.exec(text.trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s, ms, zone] = match;
  const hasTime = h !== undefined;
  const date = zone
    ? new Date(text.trim().replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2").replace(/([+-]\d{2})$/, "$1:00"))
    : new Date(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(mi ?? 0), Number(s ?? 0), Math.round(Number(ms ?? 0) * 1000));
  if (Number.isNaN(date.getTime())) return null;
  const formatted = hasTime ? dateTimeFormatter.format(date) : dateFormatter.format(date);
  return { text: formatted, detail: `${relative(date)} · ${text}${zone ? "" : hasTime ? " (no time zone)" : ""}` };
}

function unixTimestamp(value: number): Date | null {
  const abs = Math.abs(value);
  if (abs >= 1e9 && abs < 1e11) return new Date(value * 1000);
  if (abs >= 1e12 && abs < 1e14) return new Date(value);
  return null;
}

function jsonPreview(value: unknown): string {
  if (Array.isArray(value)) return `[${value.length} item${value.length === 1 ? "" : "s"}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    const shown = keys.slice(0, 3).join(", ");
    return `{ ${shown}${keys.length > 3 ? `, +${keys.length - 3}` : ""} }`;
  }
  return rawText(value);
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

/** Decides how a value is presented, from the column's type first and the value's shape second. */
export function describeCell(value: unknown, kind: ColumnKind | undefined, column: string, mode: DisplayMode): CellView {
  if (value === null || value === undefined) return { kind: "null" };
  const text = rawText(value);
  if (mode === "raw") return { kind: "mono", text };

  if (typeof value === "boolean" || kind === "boolean") {
    if (typeof value === "boolean") return { kind: "boolean", value };
    if (text === "1" || text === "0" || text === "t" || text === "f") return { kind: "boolean", value: text === "1" || text === "t" };
  }

  if (kind === "json" || kind === "array" || (typeof value === "object" && value !== null)) {
    const parsed = typeof value === "string" ? parseJson(value) : value;
    if (parsed !== undefined && typeof parsed === "object" && parsed !== null) {
      return { kind: "json", preview: jsonPreview(parsed), pretty: JSON.stringify(parsed, null, 2) };
    }
  }

  if (kind === "integer" || kind === "number" || typeof value === "number") {
    const numeric = typeof value === "number" ? value : Number(text);
    if (kind === "integer" && Number.isFinite(numeric) && TIME_LIKE_NAME.test(column)) {
      const date = unixTimestamp(numeric);
      if (date) return { kind: "date", text: dateTimeFormatter.format(date), detail: `${relative(date)} · Unix ${text}` };
    }
    if (typeof value === "number" || NUMERIC_STRING.test(text)) return { kind: "number", text: formatNumber(typeof value === "number" ? value : text) };
  }

  if (kind === "date" || kind === "datetime" || (kind === "text" || kind === undefined)) {
    const date = typeof value === "string" ? formatDateString(value) : null;
    if (date) return { kind: "date", ...date };
  }

  if (kind === "time" || kind === "interval" || kind === "uuid" || UUID_PATTERN.test(text)) return { kind: "mono", text };
  if (kind === "binary" || /^\\x[0-9a-f]*$/i.test(text)) {
    const bytes = text.startsWith("\\x") ? (text.length - 2) / 2 : text.length;
    return { kind: "binary", text: `binary · ${formatNumber(bytes)} byte${bytes === 1 ? "" : "s"}` };
  }
  if (URL_PATTERN.test(text)) return { kind: "link", href: text, text: text.replace(/^https?:\/\/(www\.)?/i, "") };
  if (EMAIL_PATTERN.test(text)) return { kind: "email", href: `mailto:${text}`, text };
  if (COLOR_PATTERN.test(text)) return { kind: "color", color: text, text };

  return { kind: "text", text, long: text.length > LONG_TEXT || text.includes("\n") };
}

/** Whether a cell is worth opening in the value inspector. */
export function isExpandable(view: CellView): boolean {
  return view.kind === "json" || (view.kind === "text" && view.long) || (view.kind === "mono" && view.text.length > 60);
}

export const isNumericKind = (kind: ColumnKind | undefined) => kind === "integer" || kind === "number";

export const KIND_LABEL: Record<ColumnKind, string> = {
  integer: "Integer", number: "Number", boolean: "Boolean", date: "Date", datetime: "Date & time", time: "Time",
  interval: "Interval", json: "JSON", uuid: "UUID", binary: "Binary", array: "Array", text: "Text",
};
