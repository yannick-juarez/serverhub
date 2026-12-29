/**
 * The content of an open CSV file or Excel workbook, as plain text cells. Edits never mutate it: each one returns new
 * sheets, so undo is a list of earlier values and "unsaved" is a comparison with the saved one.
 */
export type SheetRow = {
  key: number;
  /** Row number in the workbook the file was read from (1-based); null for rows added since. */
  origin: number | null;
  /** May be shorter than the sheet is wide: missing cells are empty. */
  cells: string[];
};
export type Sheet = {
  name: string;
  hidden?: boolean;
  columns: number;
  rows: SheetRow[];
  /** Cells that can't be edited, by `origin:column`: formulas and the covered part of merged cells. */
  locked: Record<string, string>;
  /** Why rows of this sheet can't be removed: formulas or ranges would point to the wrong cells. */
  keepRows?: string;
};
export type CsvFormat = { delimiter: string; eol: string; bom: boolean; finalNewline: boolean };
export type TableDocument = {
  kind: "csv" | "xlsx";
  sheets: Sheet[];
  csv?: CsvFormat;
  /** Set when saving would lose something: the file can be read and exported, not edited. */
  readOnly?: string;
  notices: string[];
};

let nextKey = 1;
export const newRow = (cells: string[], origin: number | null = null): SheetRow => ({ key: nextKey++, origin, cells });

/** A, B… Z, AA: the name of a column (0-based), as in a spreadsheet. */
export function columnLetter(index: number): string {
  let name = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) name = String.fromCharCode(65 + ((rest - 1) % 26)) + name;
  return name;
}

export const lockOf = (sheet: Sheet, row: SheetRow, column: number): string | undefined =>
  row.origin === null ? undefined : sheet.locked[`${row.origin}:${column}`];

export type CellEdit = { key: number; column: number; value: string };

/** Writes cells, widening the sheet when an edit falls outside; locked cells are left as they are. */
export function setCells(sheet: Sheet, edits: CellEdit[]): { sheet: Sheet; skipped: number } {
  const byRow = new Map<number, CellEdit[]>();
  for (const edit of edits) {
    const list = byRow.get(edit.key);
    if (list) list.push(edit); else byRow.set(edit.key, [edit]);
  }
  let skipped = 0;
  let changed = false;
  let columns = sheet.columns;
  const rows = sheet.rows.map((row) => {
    const wanted = byRow.get(row.key);
    if (!wanted) return row;
    let cells: string[] | null = null;
    for (const { column, value } of wanted) {
      if (((cells ?? row.cells)[column] ?? "") === value) continue;
      if (lockOf(sheet, row, column)) { skipped++; continue; }
      cells ??= [...row.cells];
      while (cells.length < column) cells.push("");
      cells[column] = value;
      columns = Math.max(columns, column + 1);
    }
    if (!cells) return row;
    changed = true;
    return { ...row, cells };
  });
  return { sheet: changed ? { ...sheet, rows, columns } : sheet, skipped };
}

// ── CSV ──────────────────────────────────────────────────────────────────────

const DELIMITERS = [",", ";", "\t", "|"];

/** The separator found most often in the first record, outside quotes. */
export function detectDelimiter(text: string, fallback = ","): string {
  const counts = new Map(DELIMITERS.map((delimiter) => [delimiter, 0]));
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && counts.has(char)) counts.set(char, counts.get(char)! + 1);
  }
  const [best, count] = [...counts].sort((a, b) => b[1] - a[1])[0];
  return count > 0 ? best : fallback;
}

type CsvOptions = { delimiter?: string; fallback?: string };
/** A CSV text being read, a block of records at a time. */
type CsvReading = { text: string; bom: boolean; delimiter: string; index: number; rows: SheetRow[]; columns: number; eol: string; finalNewline: boolean; unclosed: boolean };

function startCsv(input: string, options: CsvOptions): CsvReading {
  const bom = input.startsWith("\uFEFF");
  const text = bom ? input.slice(1) : input;
  const delimiter = options.delimiter ?? detectDelimiter(text, options.fallback);
  return { text, bom, delimiter, index: 0, rows: [], columns: 1, eol: "", finalNewline: false, unclosed: false };
}

/** Reads whole records until at least `size` characters are read, or the text ends. */
function readRecords(reading: CsvReading, size: number): void {
  const { text, delimiter, rows } = reading;
  const until = Math.min(text.length, reading.index + size);
  let { index, columns, eol } = reading;
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let start = index;
  // Unquoted stretches are copied in one slice rather than character by character: files reach hundreds of MB.
  while (index < text.length) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        field += text.slice(start, index);
        if (text[index + 1] === '"') { field += '"'; index += 2; } else { quoted = false; index++; }
        start = index;
      } else index++;
    } else if (char === '"' && field === "" && start === index) {
      quoted = true;
      start = ++index;
    } else if (char === delimiter || char === "\n" || char === "\r") {
      record.push(field + text.slice(start, index));
      field = "";
      if (char !== delimiter) {
        const newline = char === "\r" && text[index + 1] === "\n" ? "\r\n" : char;
        eol ||= newline;
        rows.push(newRow(record));
        columns = Math.max(columns, record.length);
        record = [];
        index += newline.length;
        start = index;
        if (index >= until) break;
      } else start = ++index;
    } else index++;
  }
  if (index >= text.length) {
    const last = field + text.slice(start);
    reading.finalNewline = record.length === 0 && last === "" && rows.length > 0;
    reading.unclosed = quoted;
    if (!reading.finalNewline && text !== "") {
      record.push(last);
      rows.push(newRow(record));
      columns = Math.max(columns, record.length);
    }
  }
  Object.assign(reading, { index, columns, eol });
}

function finishCsv({ rows, columns, delimiter, eol, bom, finalNewline, unclosed }: CsvReading): TableDocument {
  return {
    kind: "csv",
    csv: { delimiter, eol: eol || "\n", bom, finalNewline: finalNewline || rows.length === 0 },
    sheets: [{ name: "CSV", columns, rows, locked: {} }],
    notices: unclosed ? ["A quoted value is never closed: everything after it was read as one cell. Check the last rows before saving."] : [],
  };
}

export function parseCsv(input: string, options: CsvOptions = {}): TableDocument {
  const reading = startCsv(input, options);
  readRecords(reading, Infinity);
  return finishCsv(reading);
}

/** Lets the page draw and react. Not a timer: browsers slow those down to one per second in a background tab. */
const pause = () => new Promise<void>((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(null);
});
/** Characters read between two looks at the clock, and the longest work between two pauses. */
const BLOCK_SIZE = 256 * 1024;
const MAX_WORK_MS = 40;

export type ReadOptions = { signal?: AbortSignal; onProgress?: (share: number) => void };

/** Same as `parseCsv`, without freezing the page. `onProgress` receives the share read, from 0 to 1. */
async function parseCsvInBlocks(input: string, options: CsvOptions, { signal, onProgress }: ReadOptions): Promise<TableDocument> {
  const reading = startCsv(input, options);
  let pausedAt = performance.now();
  for (;;) {
    readRecords(reading, BLOCK_SIZE);
    if (reading.index >= reading.text.length) return finishCsv(reading);
    if (performance.now() - pausedAt < MAX_WORK_MS) continue;
    onProgress?.(reading.index / reading.text.length);
    await pause();
    signal?.throwIfAborted();
    pausedAt = performance.now();
  }
}

export function toCsv(sheet: Sheet, format: CsvFormat): string {
  const special = new RegExp(`["\\r\\n${format.delimiter === "|" ? "\\|" : format.delimiter}]`);
  const lines = sheet.rows.map((row) => row.cells
    .map((cell) => (special.test(cell) || cell.startsWith("\uFEFF") ? `"${cell.replace(/"/g, '""')}"` : cell)).join(format.delimiter));
  return `${format.bom ? "\uFEFF" : ""}${lines.join(format.eol)}${format.finalNewline && lines.length ? format.eol : ""}`;
}

/** Decodes UTF-8 and UTF-16 files, and the Windows-1252 ones older Excel versions write. Files are always saved as UTF-8. */
export async function readCsv(bytes: ArrayBuffer, name: string, options: ReadOptions = {}): Promise<TableDocument> {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  const utf16 = head[0] === 0xff && head[1] === 0xfe ? "utf-16le" : head[0] === 0xfe && head[1] === 0xff ? "utf-16be" : null;
  let text: string;
  let converted = utf16 ? "UTF-16" : "";
  if (utf16) text = `\uFEFF${new TextDecoder(utf16).decode(bytes)}`;
  else {
    try { text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch {
      // Marked as UTF-8 from now on, otherwise Excel would misread its accents.
      text = `\uFEFF${new TextDecoder("windows-1252").decode(bytes)}`;
      converted = "Windows-1252";
    }
  }
  const document = await parseCsvInBlocks(text, { fallback: /\.tsv$/i.test(name) ? "\t" : "," }, options);
  if (converted) document.notices.push(`Read as ${converted}. Saving converts the file to UTF-8.`);
  return document;
}
