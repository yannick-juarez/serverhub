import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent } from "react";
import { columnLetter, lockOf, type Sheet, type SheetRow } from "./document";
import type { SortDirection } from "../components/types";

const ROW_HEIGHT = 28;
const HEADER_HEIGHT = 32;
const GUTTER = 56;
const OVERSCAN = 8;
const NUMERIC = /^-?(?:0|[1-9]\d*)(?:[.,]\d+)?$/;

/** Position in the grid: `row` indexes the visible rows, -1 is the header row. */
export type GridPosition = { row: number; column: number };

type SheetGridProps = {
  sheet: Sheet;
  /** Visible rows, filtered and sorted. */
  rows: SheetRow[];
  /** Number of each row in the file, by row key. */
  rowNumbers: Map<number, number>;
  /** The first row when it names the columns. */
  header: SheetRow | null;
  readOnly: boolean;
  selected: Set<number>;
  onSelect: (selected: Set<number>) => void;
  sort: { column: number; direction: SortDirection } | null;
  onSort: (column: number) => void;
  onCommit: (row: SheetRow, column: number, value: string) => void;
  /** Pastes a block of cells whose top left corner is `at`. */
  onPaste: (at: GridPosition, block: string) => void;
  onContextMenu: (event: MouseEvent, row: SheetRow | null, column: number) => void;
};

const columnWidth = (sheet: Sheet, column: number) => {
  let longest = 6;
  for (const row of sheet.rows.slice(0, 200)) longest = Math.max(longest, row.cells[column]?.length ?? 0);
  return Math.min(360, Math.max(80, Math.round(longest * 7.2) + 28));
};

/** An editable grid that only draws what is on screen, so files of 100,000 rows stay fluid. */
export default function SheetGrid({
  sheet, rows, rowNumbers, header, readOnly, selected, onSelect, sort, onSort, onCommit, onPaste, onContextMenu,
}: SheetGridProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastPicked = useRef<number | null>(null);
  const [viewport, setViewport] = useState({ top: 0, left: 0, width: 1200, height: 800 });
  const [active, setActive] = useState<GridPosition>({ row: 0, column: 0 });
  const [draft, setDraft] = useState<string | null>(null);

  // Widths follow the content a sheet is opened with, not every keystroke.
  const widthsRef = useRef<{ name: string; widths: number[] }>({ name: "", widths: [] });
  const offsets = useMemo(() => {
    if (widthsRef.current.name !== sheet.name) widthsRef.current = { name: sheet.name, widths: [] };
    const { widths } = widthsRef.current;
    while (widths.length < sheet.columns) widths.push(columnWidth(sheet, widths.length));
    const result = [GUTTER];
    for (let column = 0; column < sheet.columns; column++) result.push(result[column] + widths[column]);
    return result;
  }, [sheet]);
  const totalWidth = offsets[sheet.columns];

  useLayoutEffect(() => {
    const element = scrollRef.current!;
    const measure = () => setViewport({ top: element.scrollTop, left: element.scrollLeft, width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    element.addEventListener("scroll", measure, { passive: true });
    return () => { observer.disconnect(); element.removeEventListener("scroll", measure); };
  }, []);

  const firstRow = header ? -1 : 0;
  const clamp = (position: GridPosition): GridPosition => ({
    row: Math.max(firstRow, Math.min(rows.length - 1, position.row)),
    column: Math.max(0, Math.min(sheet.columns - 1, position.column)),
  });
  const current = clamp(active);
  const rowAt = (index: number) => (index < 0 ? header : rows[index]) ?? null;

  const move = (position: GridPosition) => {
    const next = clamp(position);
    setActive(next);
    const element = scrollRef.current;
    if (!element) return;
    if (next.row >= 0) {
      const top = next.row * ROW_HEIGHT;
      const visible = element.clientHeight - HEADER_HEIGHT;
      if (top < element.scrollTop) element.scrollTop = top;
      else if (top + ROW_HEIGHT > element.scrollTop + visible) element.scrollTop = top + ROW_HEIGHT - visible;
    }
    const left = offsets[next.column] - GUTTER;
    const right = offsets[next.column + 1];
    if (left < element.scrollLeft) element.scrollLeft = left;
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth;
  };

  // An added row is appended at the end of the file: show it.
  const previousLength = useRef(sheet.rows.length);
  const lastKey = sheet.rows[sheet.rows.length - 1]?.key;
  const previousLast = useRef(lastKey);
  useEffect(() => {
    if (sheet.rows.length === previousLength.current + 1 && lastKey !== previousLast.current && rows[rows.length - 1]?.key === lastKey) {
      move({ row: rows.length - 1, column: 0 });
      scrollRef.current?.focus();
    }
    previousLength.current = sheet.rows.length;
    previousLast.current = lastKey;
  });

  const edit = (position: GridPosition, initial?: string) => {
    const row = rowAt(position.row);
    if (readOnly || !row || lockOf(sheet, row, position.column)) return;
    setActive(position);
    setDraft(initial ?? row.cells[position.column] ?? "");
  };
  const commit = (next?: GridPosition) => {
    const row = rowAt(current.row);
    if (draft !== null && row) onCommit(row, current.column, draft);
    setDraft(null);
    if (next) { move(next); scrollRef.current?.focus({ preventScroll: true }); }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (draft !== null || event.target !== event.currentTarget || event.altKey) return;
    const { row, column } = current;
    const command = event.ctrlKey || event.metaKey;
    const page = Math.max(1, Math.floor(viewport.height / ROW_HEIGHT) - 2);
    const target: GridPosition | null = event.key === "ArrowDown" ? { row: command ? rows.length - 1 : row + 1, column }
      : event.key === "ArrowUp" ? { row: command ? firstRow : row - 1, column }
        : event.key === "ArrowRight" ? { row, column: command ? sheet.columns - 1 : column + 1 }
          : event.key === "ArrowLeft" ? { row, column: command ? 0 : column - 1 }
            : event.key === "PageDown" ? { row: row + page, column }
              : event.key === "PageUp" ? { row: row - page, column }
                : event.key === "Home" ? { row: command ? firstRow : row, column: 0 }
                  : event.key === "End" ? { row: command ? rows.length - 1 : row, column: sheet.columns - 1 } : null;
    if (target) { event.preventDefault(); move(target); return; }
    if (command) return;
    if (event.key === "Enter" || event.key === "F2") { event.preventDefault(); edit(current); }
    else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      const active = rowAt(row);
      if (!readOnly && active) onCommit(active, column, "");
    } else if (event.key.length === 1 && !readOnly) { event.preventDefault(); edit(current, event.key); }
  };
  const handleCopy = (event: ClipboardEvent) => {
    if (draft !== null) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", rowAt(current.row)?.cells[current.column] ?? "");
  };
  const handlePaste = (event: ClipboardEvent) => {
    if (draft !== null || readOnly) return;
    event.preventDefault();
    onPaste(current, event.clipboardData.getData("text/plain"));
  };
  const toggleRow = (index: number, range: boolean) => {
    const next = new Set(selected);
    const from = range && lastPicked.current !== null ? Math.min(lastPicked.current, rows.length - 1) : index;
    const add = !selected.has(rows[index].key);
    for (let position = Math.min(from, index); position <= Math.max(from, index); position++) {
      if (add) next.add(rows[position].key); else next.delete(rows[position].key);
    }
    lastPicked.current = index;
    onSelect(next);
  };

  const start = Math.max(0, Math.floor(viewport.top / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(rows.length, Math.ceil((viewport.top + viewport.height) / ROW_HEIGHT) + OVERSCAN);
  const columns: number[] = [];
  for (let column = 0; column < sheet.columns; column++) {
    if (offsets[column + 1] >= viewport.left - 200 && offsets[column] <= viewport.left + viewport.width + 200) columns.push(column);
  }

  const cellBox = (column: number) => ({ left: offsets[column], width: offsets[column + 1] - offsets[column] });
  const editor = (label: string) => (
    <input autoFocus aria-label={label} value={draft ?? ""}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") { event.preventDefault(); commit({ row: current.row + (event.shiftKey ? -1 : 1), column: current.column }); }
        else if (event.key === "Tab") { event.preventDefault(); commit({ row: current.row, column: current.column + (event.shiftKey ? -1 : 1) }); }
        else if (event.key === "Escape") { event.preventDefault(); setDraft(null); scrollRef.current?.focus({ preventScroll: true }); }
      }}
      onBlur={() => { if (draft !== null) commit(); }}
      className="h-full w-full bg-zinc-900 px-2 text-xs text-white outline-none ring-2 ring-inset ring-emerald-400" />
  );

  return (
    <div ref={scrollRef} role="grid" aria-label={sheet.name} aria-rowcount={rows.length + 1} aria-colcount={sheet.columns} aria-readonly={readOnly} tabIndex={0}
      onKeyDown={handleKeyDown} onCopy={handleCopy} onPaste={handlePaste}
      className="group/grid ui-scroll-area ui-scroll-area--native relative min-h-0 flex-1 overflow-auto bg-black text-xs outline-none">
      <div style={{ width: totalWidth, height: HEADER_HEIGHT + rows.length * ROW_HEIGHT }} className="relative">
        <div role="row" className="sticky top-0 z-20 border-b border-white/15 bg-zinc-950" style={{ height: HEADER_HEIGHT, width: totalWidth }}>
          <div className="sticky left-0 z-10 flex h-full items-center justify-center border-r border-white/10 bg-zinc-950" style={{ width: GUTTER }}>
            <input type="checkbox" aria-label="Select all rows" className="cursor-pointer accent-white"
              checked={rows.length > 0 && selected.size >= rows.length && rows.every((row) => selected.has(row.key))}
              onChange={(event) => onSelect(event.target.checked ? new Set(rows.map((row) => row.key)) : new Set())} />
          </div>
          {columns.map((column) => {
            const isActive = current.row === -1 && current.column === column;
            const letter = columnLetter(column);
            const name = header?.cells[column] || letter;
            const direction = sort?.column === column ? sort.direction : null;
            return (
              <div key={column} role="columnheader" aria-sort={direction ? (direction === "asc" ? "ascending" : "descending") : undefined}
                className={`absolute top-0 flex h-full items-center border-r border-white/5 ${isActive ? "group-focus/grid:ring-2 group-focus/grid:ring-inset group-focus/grid:ring-emerald-400/70" : ""}`} style={cellBox(column)}
                onContextMenu={(event) => { if (header) setActive({ row: -1, column }); onContextMenu(event, header, column); }}
                onDoubleClick={() => { if (header) edit({ row: -1, column }); }}>
                {isActive && draft !== null ? editor(`Edit column ${letter}`) : (
                  <button type="button" tabIndex={-1} onClick={() => onSort(column)}
                    title={`${name} (column ${letter}). Click to sort the view${header && !readOnly ? ", double-click to rename" : ""}`}
                    className="flex h-full w-full min-w-0 items-center gap-1.5 px-2 text-left font-semibold text-gray-200 hover:bg-white/5">
                    <span className="truncate">{name}</span>
                    {direction ? <span aria-hidden="true" className="text-[10px] text-white">{direction === "asc" ? "▲" : "▼"}</span> : null}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {rows.slice(start, end).map((row, position) => {
          const index = start + position;
          const isSelected = selected.has(row.key);
          const tone = isSelected ? "bg-zinc-800" : index % 2 ? "bg-black" : "bg-zinc-950";
          return (
            <div key={row.key} role="row" aria-rowindex={index + 2} aria-selected={isSelected}
              className={`absolute left-0 border-b border-white/5 ${tone} hover:bg-zinc-900`} style={{ top: HEADER_HEIGHT + index * ROW_HEIGHT, height: ROW_HEIGHT, width: totalWidth }}>
              <button type="button" tabIndex={-1} aria-label={`Select row ${rowNumbers.get(row.key)}`} onClick={(event) => toggleRow(index, event.shiftKey)}
                onContextMenu={(event) => onContextMenu(event, row, current.column)}
                className={`sticky left-0 z-10 h-full border-r border-white/10 text-center text-[11px] tabular-nums ${isSelected ? "bg-zinc-700 text-white" : "bg-zinc-950 text-gray-500 hover:text-white"}`} style={{ width: GUTTER }}>
                {rowNumbers.get(row.key)}
              </button>
              {columns.map((column) => {
                const value = row.cells[column] ?? "";
                const lock = lockOf(sheet, row, column);
                const isActive = current.row === index && current.column === column;
                return (
                  <div key={column} role="gridcell" aria-colindex={column + 1} title={lock ?? (value.length > 24 ? value.slice(0, 500) : undefined)}
                    className={`absolute top-0 flex h-full items-center border-r border-white/5 ${lock ? "italic text-violet-200" : "text-gray-200"} ${isActive ? "ring-1 ring-inset ring-white/25 group-focus/grid:ring-2 group-focus/grid:ring-emerald-400/70" : ""}`}
                    style={cellBox(column)}
                    onMouseDown={() => { if (!isActive) { if (draft !== null) commit(); setActive({ row: index, column }); } }}
                    onDoubleClick={() => edit({ row: index, column })}
                    onContextMenu={(event) => { setActive({ row: index, column }); onContextMenu(event, row, column); }}>
                    {isActive && draft !== null ? editor(`Edit ${columnLetter(column)}${rowNumbers.get(row.key)}`)
                      : <span className={`w-full truncate px-2 ${NUMERIC.test(value) ? "text-right tabular-nums" : ""}`}>{value}</span>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
