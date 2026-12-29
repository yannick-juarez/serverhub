import type { Cell, CellValue, Workbook, Worksheet } from "exceljs";
import { newRow, type Sheet, type TableDocument } from "./document";

/** Loaded with the first workbook only: it weighs about 1 MB. */
async function createWorkbook(): Promise<Workbook> {
  const module = await import("exceljs");
  return new (module.default ?? module).Workbook();
}

const MAX_CELLS = 2_000_000;

/** Parts of a workbook the library doesn't write back, by their path in the archive. */
const LOSSY_PARTS: [RegExp, string][] = [
  [/xl\/(charts|chartsheets)\//, "charts"],
  [/xl\/pivot(Tables|Cache)\//, "pivot tables"],
  [/xl\/(slicers|timelines)\//, "slicers"],
  [/xl\/(ctrlProps|activeX)\//, "form controls"],
  [/xl\/(diagrams|embeddings)\//, "embedded objects"],
  [/xl\/threadedComments\//, "comment threads"],
  [/xl\/externalLinks\//, "links to other workbooks"],
  [/xl\/vbaProject\.bin/, "macros"],
];

/** File names are stored uncompressed in a ZIP archive, so its directory can be searched as text. */
function lossyParts(bytes: ArrayBuffer): string[] {
  const text = new TextDecoder("latin1").decode(bytes);
  const directory = text.slice(Math.max(0, text.indexOf("PK\x01\x02")));
  return LOSSY_PARTS.filter(([pattern]) => pattern.test(directory)).map(([, label]) => label);
}

const pad = (value: number) => String(value).padStart(2, "0");

/** ISO text of a cell date: workbooks have no time zone, the library gives them as UTC. */
function dateText(value: Date): string {
  const date = new Date(Math.round(value.getTime() / 1000) * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const time = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
  if (date.getUTCFullYear() < 1900) return time;
  const day = date.toISOString().slice(0, 10);
  return time === "00:00:00" ? day : `${day} ${time}`;
}

function parseDate(text: string): Date | null {
  const match = /^(?:(\d{4})-(\d{2})-(\d{2}))?(?:(?:^|[ T])(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(text.trim());
  if (!match || (!match[1] && !match[4])) return null;
  const [year, month, day] = match[1] ? [Number(match[1]), Number(match[2]), Number(match[3])] : [1899, 12, 30];
  const [hours, minutes, seconds] = [Number(match[4] ?? 0), Number(match[5] ?? 0), Number(match[6] ?? 0)];
  const date = new Date(Date.UTC(year, month - 1, day, hours, minutes, seconds));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day && hours < 24 && minutes < 60 && seconds < 60 ? date : null;
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return dateText(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value !== "object") return String(value);
  if ("richText" in value) return (value.richText as { text: string }[]).map((part) => part.text).join("");
  if ("formula" in value || "sharedFormula" in value) return valueText((value as { result?: unknown }).result);
  if ("text" in value) return valueText(value.text);
  if ("error" in value) return String(value.error);
  return "";
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const isText = (value: CellValue) => typeof value === "string" || (typeof value === "object" && value !== null && "richText" in value);

/**
 * The typed value of an edited cell. `model` is what the cell held, or the cell above for a new row: text stays text
 * (codes such as 00123), dates stay dates; otherwise numbers, booleans and ISO dates are recognised.
 */
function typedValue(text: string, model: CellValue, numFmt?: string): CellValue {
  if (text === "") return null;
  if (typeof model === "object" && model !== null && "hyperlink" in model) return { ...model, text };
  if (isText(model) || numFmt === "@") return text;
  if (model instanceof Date) { const date = parseDate(text); if (date) return date; }
  if (NUMBER.test(text) && text.replace(/\D/g, "").length <= 15) return Number(text);
  if (text === "TRUE" || text === "FALSE") return text === "TRUE";
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return parseDate(text) ?? text;
  return text;
}

function writeCell(cell: Cell, text: string, model: CellValue): void {
  const value = typedValue(text, model, cell.numFmt);
  cell.value = value;
  // Without a date format the workbook would show the day as a number.
  if (value instanceof Date && (!cell.numFmt || cell.numFmt === "General")) {
    // A new style object: cells that look the same share theirs.
    cell.style = { ...cell.style, numFmt: "yyyy-mm-dd" };
  }
}

/** Why removing rows would damage the sheet: the library moves the cells but not what refers to them. */
function keepRowsReason(workbook: Workbook, sheet: Worksheet, hasFormulas: boolean): string | undefined {
  const extra = sheet as Worksheet & { conditionalFormattings?: unknown[]; dataValidations?: { model?: object } };
  const found = [
    hasFormulas && "formulas",
    sheet.hasMerges && "merged cells",
    sheet.getTables().length > 0 && "Excel tables",
    (extra.conditionalFormattings?.length ?? 0) > 0 && "conditional formatting",
    Object.keys(extra.dataValidations?.model ?? {}).length > 0 && "data validation",
    sheet.getImages().length > 0 && "images",
    Boolean(sheet.autoFilter) && "filters",
    (workbook.definedNames?.model?.length ?? 0) > 0 && "named ranges",
  ].filter(Boolean);
  return found.length ? `Rows can't be deleted here: this workbook uses ${found.join(", ")}, which would point to the wrong cells.` : undefined;
}

export async function readWorkbook(bytes: ArrayBuffer): Promise<TableDocument> {
  const workbook = await createWorkbook();
  await workbook.xlsx.load(bytes);
  let total = 0;
  let hasFormulas = false;
  const sheets = workbook.worksheets.map((worksheet): Sheet => {
    const found: { number: number; cells: string[] }[] = [];
    const locked: Record<string, string> = {};
    let columns = 1;
    worksheet.eachRow((row, number) => {
      const cells: string[] = [];
      row.eachCell((cell, column) => {
        const covered = cell.isMerged && cell.master.address !== cell.address;
        const text = covered ? "" : valueText(cell.value);
        if (covered) locked[`${number}:${column - 1}`] = `Merged with ${cell.master.address}`;
        else if (cell.formula) { locked[`${number}:${column - 1}`] = `=${cell.formula}`; hasFormulas = true; }
        if (text === "") return;
        while (cells.length < column - 1) cells.push("");
        cells[column - 1] = text;
      });
      columns = Math.max(columns, cells.length);
      total += cells.length;
      if (total > MAX_CELLS) throw new Error("This workbook is too large to open here (more than 2 million cells).");
      if (cells.length) found.push({ number, cells });
    });
    // Blank rows between two filled ones are kept, the formatted but empty ones at the end are not.
    const rows = [];
    for (const { number, cells } of found) {
      if (number - rows.length > 100_000) throw new Error("This sheet has too many empty rows to open here.");
      while (rows.length < number - 1) rows.push(newRow([], rows.length + 1));
      rows.push(newRow(cells, number));
    }
    return { name: worksheet.name, hidden: worksheet.state !== "visible", columns, rows, locked };
  });
  if (!sheets.length) throw new Error("This workbook has no sheet to show.");
  sheets.forEach((sheet, index) => { sheet.keepRows = keepRowsReason(workbook, workbook.worksheets[index], hasFormulas); });
  const lossy = lossyParts(bytes);
  return {
    kind: "xlsx",
    sheets,
    readOnly: lossy.length ? `Read-only: this workbook contains ${lossy.join(", ")}, which saving here would remove.` : undefined,
    notices: hasFormulas ? ["Formulas show their last computed result. Excel recalculates them when it opens the file."] : [],
  };
}

/**
 * Applies the edits to the workbook they started from, so formats, widths and formulas of everything else stay.
 * `before` is what was read from `bytes`.
 */
export async function writeWorkbook(bytes: ArrayBuffer, before: Sheet[], after: Sheet[]): Promise<ArrayBuffer> {
  const workbook = await createWorkbook();
  await workbook.xlsx.load(bytes);
  after.forEach((sheet, index) => {
    const original = before[index];
    if (sheet === original) return;
    const worksheet = workbook.worksheets[index];
    const originals = new Map(original.rows.map((row) => [row.origin, row]));
    const kept = new Set<number>();
    for (const row of sheet.rows) {
      if (row.origin === null) continue;
      kept.add(row.origin);
      const previous = originals.get(row.origin);
      if (!previous || previous.cells === row.cells) continue;
      for (let column = 0; column < Math.max(row.cells.length, previous.cells.length); column++) {
        const text = row.cells[column] ?? "";
        if (text === (previous.cells[column] ?? "")) continue;
        const cell = worksheet.getRow(row.origin).getCell(column + 1);
        writeCell(cell, text, cell.value);
      }
    }
    // New rows look like the last data row, unless that is the header.
    const lastOrigin = Math.max(0, ...[...kept].slice(-1));
    const model = lastOrigin > 1 ? worksheet.getRow(lastOrigin) : null;
    const styles = Array.from({ length: sheet.columns }, (_, column) => {
      const cell = model?.getCell(column + 1);
      return cell ? { value: cell.value, style: cell.style } : null;
    });
    const removed = original.rows.filter((row) => row.origin !== null && !kept.has(row.origin)).map((row) => row.origin!);
    for (const number of removed.reverse()) worksheet.spliceRows(number, 1);
    let next = original.rows.length - removed.length + 1;
    for (const row of sheet.rows) {
      if (row.origin !== null) continue;
      const target = worksheet.getRow(next++);
      styles.forEach((style, column) => {
        const text = row.cells[column] ?? "";
        if (!style && text === "") return;
        const cell = target.getCell(column + 1);
        if (style) cell.style = style.style;
        writeCell(cell, text, style?.value ?? null);
      });
    }
  });
  workbook.calcProperties = { ...workbook.calcProperties, fullCalcOnLoad: true };
  return await workbook.xlsx.writeBuffer() as ArrayBuffer;
}

/** A new workbook holding the text of these sheets, for exports and new files. */
export async function createXlsx(sheets: Pick<Sheet, "name" | "rows">[]): Promise<ArrayBuffer> {
  const workbook = await createWorkbook();
  for (const { name, rows } of sheets) {
    const worksheet = workbook.addWorksheet(name.replace(/[[\]*?:/\\]/g, " ").trim().slice(0, 31) || "Sheet1");
    rows.forEach((row, index) => row.cells.forEach((text, column) => {
      if (text !== "") writeCell(worksheet.getRow(index + 1).getCell(column + 1), text, null);
    }));
  }
  return await workbook.xlsx.writeBuffer() as ArrayBuffer;
}
