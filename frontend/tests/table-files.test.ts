import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { columnLetter, newRow, parseCsv, readCsv, setCells, toCsv } from "../src/apps/table/files/document";
import { createXlsx, readWorkbook, writeWorkbook } from "../src/apps/table/files/workbook";

const texts = (sheet: { rows: { cells: string[] }[] }) => sheet.rows.map((row) => row.cells);

test("CSV files come back byte for byte", () => {
  for (const text of ["a,b\n1,2\n", "a;b\r\n\"x;y\";\"say \"\"hi\"\"\"", "\uFEFFa\tb\r\n1\t2\r\n", "a,b\n\n1\n", "a|\"multi\nline\"\n", "one\ntwo", "a,b\n1,\n"]) {
    const document = parseCsv(text);
    assert.equal(toCsv(document.sheets[0], document.csv!), text);
  }
  assert.deepEqual(texts(parseCsv("").sheets[0]), []);
  assert.equal(parseCsv("a,\"b\nc").notices.length, 1);
});

test("Windows-1252 and UTF-16 files are decoded", async () => {
  const latin = await readCsv(new Uint8Array([0x6e, 0xe9, 0x3b, 0x62]).buffer, "x.csv");
  assert.deepEqual(texts(latin.sheets[0]), [["né", "b"]]);
  assert.equal(latin.csv!.bom, true);
  const utf16 = await readCsv(new Uint8Array([0xff, 0xfe, 0xe9, 0, 0x2c, 0, 0x62, 0]).buffer, "x.csv");
  assert.deepEqual(texts(utf16.sheets[0]), [["é", "b"]]);
});

test("a large CSV file reports its progress, reads the same and can be stopped", async () => {
  const text = `id,name\n${Array.from({ length: 400_000 }, (_, index) => `${index},"name, ${index}"`).join("\n")}\n`;
  const bytes = new TextEncoder().encode(text).buffer as ArrayBuffer;
  const shares: number[] = [];
  const document = await readCsv(bytes, "x.csv", { onProgress: (share) => shares.push(share) });
  assert.equal(toCsv(document.sheets[0], document.csv!), text);
  assert.ok(shares.length > 0 && shares.every((share, index) => share > (shares[index - 1] ?? 0) && share <= 1));
  const controller = new AbortController();
  await assert.rejects(readCsv(bytes, "x.csv", { signal: controller.signal, onProgress: () => controller.abort() }), { name: "AbortError" });
});

test("cells are edited without mutating the sheet", () => {
  assert.deepEqual([0, 25, 26, 701, 702].map(columnLetter), ["A", "Z", "AA", "ZZ", "AAA"]);
  const { sheets: [sheet] } = parseCsv("a,b\n1");
  const edited = setCells(sheet, [{ key: sheet.rows[1].key, column: 3, value: "x" }]).sheet;
  assert.deepEqual(edited.rows[1].cells, ["1", "", "", "x"]);
  assert.equal(edited.columns, 4);
  assert.deepEqual(sheet.rows[1].cells, ["1"]);
  assert.equal(setCells(sheet, [{ key: sheet.rows[0].key, column: 0, value: "a" }]).sheet, sheet);
});

async function sample(withFormula: boolean) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Data");
  sheet.addRow(["name", "code", "amount", "day"]);
  for (let index = 1; index <= 4; index++) sheet.addRow([`n${index}`, `00${index}`, index * 1.5, new Date(Date.UTC(2026, 0, index))]);
  sheet.getRow(1).font = { bold: true };
  sheet.getColumn(1).width = 33;
  for (let row = 2; row <= 5; row++) { sheet.getCell(`C${row}`).numFmt = "0.00"; sheet.getCell(`D${row}`).numFmt = "dd/mm/yyyy"; }
  const other = workbook.addWorksheet("Other");
  other.addRow([withFormula ? { formula: "SUM(Data!C2:C5)", result: 15 } : "plain"]);
  return await workbook.xlsx.writeBuffer() as ArrayBuffer;
}
const reload = async (bytes: ArrayBuffer) => { const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(bytes); return workbook; };

test("editing a workbook keeps types, formats and formulas", async () => {
  const bytes = await sample(true);
  const document = await readWorkbook(bytes);
  const [data, other] = document.sheets;
  assert.deepEqual(data.rows[1].cells, ["n1", "001", "1.5", "2026-01-01"]);
  assert.deepEqual(other.rows[0].cells, ["15"]);
  assert.match(data.keepRows ?? "", /formulas/);
  assert.equal(setCells(other, [{ key: other.rows[0].key, column: 0, value: "1" }]).skipped, 1);
  let edited = setCells(data, [
    { key: data.rows[1].key, column: 1, value: "007" }, { key: data.rows[1].key, column: 2, value: "9.25" }, { key: data.rows[1].key, column: 3, value: "2026-02-28" },
  ]).sheet;
  edited = { ...edited, rows: [...edited.rows, newRow(["new", "010", "3", "2026-03-01"])] };
  const saved = await writeWorkbook(bytes, document.sheets, [edited, other]);
  const sheet = (await reload(saved)).getWorksheet("Data")!;
  assert.equal(sheet.getCell("B2").value, "007");
  assert.equal(sheet.getCell("C2").value, 9.25);
  assert.equal(sheet.getCell("C2").numFmt, "0.00");
  assert.equal((sheet.getCell("D2").value as Date).toISOString(), "2026-02-28T00:00:00.000Z");
  assert.equal(sheet.getCell("A1").font.bold, true);
  assert.equal(sheet.getColumn(1).width, 33);
  assert.equal(sheet.getCell("B6").value, "010");
  assert.equal(sheet.getCell("D6").numFmt, "dd/mm/yyyy");
  assert.ok(sheet.getCell("D6").value instanceof Date);
  assert.equal((await reload(saved)).getWorksheet("Other")!.getCell("A1").formula, "SUM(Data!C2:C5)");
});

test("rows are deleted from the middle and the end", async () => {
  const bytes = await sample(false);
  const document = await readWorkbook(bytes);
  const [data, other] = document.sheets;
  assert.equal(data.keepRows, undefined);
  for (const [gone, left] of [[[2, 4], ["name", "n1", "n3"]], [[4], ["name", "n1", "n2", "n3"]], [[1, 2, 3, 4], ["name"]]] as const) {
    const rows = [...data.rows.filter((_, index) => !(gone as readonly number[]).includes(index)), newRow(["added"])];
    const again = await readWorkbook(await writeWorkbook(bytes, document.sheets, [{ ...data, rows }, other]));
    assert.deepEqual(again.sheets[0].rows.map((row) => row.cells[0]), [...left, "added"]);
  }
});

test("a workbook made from text recognises numbers but keeps codes", async () => {
  const bytes = await createXlsx([{ name: "a/b", rows: [newRow(["007", "12.5", "2026-05-04", "12345678901234567890"])] }]);
  const sheet = (await reload(bytes)).worksheets[0];
  assert.deepEqual([sheet.getCell("A1").value, sheet.getCell("B1").value, sheet.getCell("D1").value], ["007", 12.5, "12345678901234567890"]);
  assert.deepEqual((await readWorkbook(bytes)).sheets[0].rows[0].cells, ["007", "12.5", "2026-05-04", "12345678901234567890"]);
});
