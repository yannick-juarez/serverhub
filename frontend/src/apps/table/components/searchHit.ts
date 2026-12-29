import type { SearchRowHit } from "../../../api/db";
import { rawText } from "./cellFormat";

export type Snippet = { column: string; before: string; match: string; after: string };

export type HitSummary = {
  /** Human label for the row: a name/title-like value, else the matched value, else its key. */
  title: string;
  /** Column the title comes from, when it is also where the text matched (highlight it there). */
  titleColumn: string | null;
  titleMatches: boolean;
  /** Matched values other than the title, cut around the match. */
  snippets: Snippet[];
  /** Compact row identity, e.g. "#42" or "user_id 3 · role 2". */
  keyText: string;
  /** A couple of extra columns for context. */
  details: Array<[string, string]>;
};

const LABEL_ORDER = ["name", "title", "display_name", "full_name", "label", "username", "email", "slug", "code", "reference", "first_name", "last_name"];
const WINDOW = 40;

export function snippet(column: string, text: string, needle: string): Snippet {
  const flat = text.replace(/\s+/g, " ").trim();
  const index = flat.toLowerCase().indexOf(needle.toLowerCase());
  if (index < 0) return { column, before: flat.length > WINDOW * 2 ? `${flat.slice(0, WINDOW * 2)}…` : flat, match: "", after: "" };
  const start = Math.max(0, index - WINDOW);
  const end = Math.min(flat.length, index + needle.length + WINDOW);
  return {
    column,
    before: `${start > 0 ? "…" : ""}${flat.slice(start, index)}`,
    match: flat.slice(index, index + needle.length),
    after: `${flat.slice(index + needle.length, end)}${end < flat.length ? "…" : ""}`,
  };
}

export function summarizeHit(hit: SearchRowHit, needle: string): HitSummary {
  const keyColumns = Object.keys(hit.key);
  const keyText = keyColumns.length === 1 && /^(id|uuid)$/i.test(keyColumns[0])
    ? `#${rawText(hit.key[keyColumns[0]])}`
    : keyColumns.map((column) => `${column} ${rawText(hit.key[column])}`).join(" · ");
  const present = (column: string) => hit.preview[column] !== null && hit.preview[column] !== undefined && rawText(hit.preview[column]) !== "";
  const labelColumn = LABEL_ORDER.map((name) => Object.keys(hit.preview).find((column) => column.toLowerCase() === name))
    .find((column): column is string => Boolean(column && present(column) && !keyColumns.includes(column)));
  const titleColumn = labelColumn ?? hit.matched.find(present) ?? null;
  const title = titleColumn ? rawText(hit.preview[titleColumn]).replace(/\s+/g, " ").trim() : keyText || hit.table;
  const titleMatches = Boolean(titleColumn && hit.matched.includes(titleColumn));
  const snippets = hit.matched
    .filter((column) => column !== titleColumn && present(column))
    .slice(0, 2)
    .map((column) => snippet(column, rawText(hit.preview[column]), needle));
  const details = Object.keys(hit.preview)
    .filter((column) => column !== titleColumn && !keyColumns.includes(column) && !hit.matched.includes(column) && present(column))
    .slice(0, 2)
    .map((column): [string, string] => [column, rawText(hit.preview[column]).slice(0, 60)]);
  return { title, titleColumn, titleMatches, snippets, keyText, details };
}
