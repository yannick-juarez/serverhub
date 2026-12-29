import type { DesktopIconSize, DesktopItem, DesktopLayout } from "../../api/desktop";

/** Geometry of the desktop: every size is in CSS pixels, cells are laid out from the top-left padding. */
export const PADDING = 16;
export const CELL: Record<DesktopIconSize, { width: number; height: number; icon: number }> = {
  sm: { width: 84, height: 84, icon: 36 },
  md: { width: 104, height: 104, icon: 48 },
  lg: { width: 128, height: 128, icon: 64 },
};
const MAX_CELL = 999;

type Cell = { col: number; row: number };
type Point = { x: number; y: number };

const key = (cell: Cell): string => `${cell.col}:${cell.row}`;
const clampCell = (value: number): number => Math.min(MAX_CELL, Math.max(0, Math.round(value)));

export function cellToPoint(cell: Cell, size: DesktopIconSize): Point {
  return { x: PADDING + cell.col * CELL[size].width, y: PADDING + cell.row * CELL[size].height };
}
export function pointToCell(point: Point, size: DesktopIconSize): Cell {
  return { col: clampCell((point.x - PADDING) / CELL[size].width), row: clampCell((point.y - PADDING) / CELL[size].height) };
}
/** Where an item is drawn in the given layout. */
export function positionOf(item: DesktopItem, layout: DesktopLayout, size: DesktopIconSize): Point {
  return layout === "grid" ? cellToPoint(item.grid, size) : item.free;
}
/** Columns that fit in `width` (at least one). */
export function columnsFor(width: number, size: DesktopIconSize): number {
  return Math.max(1, Math.floor((width - PADDING * 2) / CELL[size].width));
}

/** First cell not in `taken`, filling rows of `columns` cells, or from `near` outwards when given. */
export function firstFreeCell(taken: Iterable<Cell>, columns: number, near?: Cell): Cell {
  const used = new Set([...taken].map(key));
  if (near && !used.has(key(near))) return near;
  for (let index = 0; ; index += 1) {
    const cell = { col: index % columns, row: Math.floor(index / columns) };
    if (!used.has(key(cell))) return cell;
  }
}

/**
 * Moves `ids` by a pointer offset. In grid mode the moved items snap to cells and the shortcuts they land on are
 * pushed to the nearest free cell; in free mode they keep their exact position, kept on the positive side.
 */
export function moveItems(items: DesktopItem[], ids: Set<string>, delta: Point, layout: DesktopLayout, size: DesktopIconSize, columns: number): DesktopItem[] {
  if (layout === "free") {
    return items.map((item) => ids.has(item.id)
      ? { ...item, free: { x: Math.max(0, Math.round(item.free.x + delta.x)), y: Math.max(0, Math.round(item.free.y + delta.y)) } }
      : item);
  }
  const moved = items.filter((item) => ids.has(item.id));
  if (!moved.length) return items;
  // The whole selection moves by the same number of cells, without going past the top-left corner.
  let dCol = Math.round(delta.x / CELL[size].width);
  let dRow = Math.round(delta.y / CELL[size].height);
  dCol = Math.max(dCol, -Math.min(...moved.map((item) => item.grid.col)));
  dRow = Math.max(dRow, -Math.min(...moved.map((item) => item.grid.row)));
  if (!dCol && !dRow) return items;
  const targets = new Map(moved.map((item) => [item.id, { col: clampCell(item.grid.col + dCol), row: clampCell(item.grid.row + dRow) }]));
  const targetKeys = new Set([...targets.values()].map(key));
  const displaced = new Set(items.filter((item) => !targets.has(item.id) && targetKeys.has(key(item.grid))).map((item) => item.id));
  const taken: Cell[] = [...targets.values(), ...items.filter((item) => !targets.has(item.id) && !displaced.has(item.id)).map((item) => item.grid)];
  // Displaced shortcuts go to the free cells nearest to where they were (often the cells the selection left).
  const relocated = new Map<string, Cell>();
  for (const item of items) {
    if (!displaced.has(item.id)) continue;
    const cell = nearestFreeCell(taken, item.grid, columns);
    taken.push(cell);
    relocated.set(item.id, cell);
  }
  return items.map((item) => {
    const cell = targets.get(item.id) ?? relocated.get(item.id);
    return cell ? { ...item, grid: cell } : item;
  });
}

function nearestFreeCell(taken: Cell[], from: Cell, columns: number): Cell {
  const used = new Set(taken.map(key));
  for (let radius = 1; radius <= MAX_CELL; radius += 1) {
    const candidates: Cell[] = [];
    for (let col = from.col - radius; col <= from.col + radius; col += 1) {
      for (let row = from.row - radius; row <= from.row + radius; row += 1) {
        if (col < 0 || row < 0 || col >= Math.max(columns, from.col + 1)) continue;
        if (Math.max(Math.abs(col - from.col), Math.abs(row - from.row)) !== radius) continue;
        if (!used.has(key({ col, row }))) candidates.push({ col, row });
      }
    }
    if (candidates.length) {
      return candidates.sort((a, b) => Math.hypot(a.col - from.col, a.row - from.row) - Math.hypot(b.col - from.col, b.row - from.row)
        || a.row - b.row || a.col - b.col)[0];
    }
  }
  return firstFreeCell(taken, columns);
}

/** Lays every shortcut out again, row by row, in the given order (and its free position on the same spot). */
export function arrange(items: DesktopItem[], size: DesktopIconSize, columns: number, compare?: (a: DesktopItem, b: DesktopItem) => number): DesktopItem[] {
  const ordered = compare ? [...items].sort(compare)
    : [...items].sort((a, b) => a.grid.row - b.grid.row || a.grid.col - b.grid.col);
  return ordered.map((item, index) => {
    const grid = { col: index % columns, row: Math.floor(index / columns) };
    return { ...item, grid, free: cellToPoint(grid, size) };
  });
}

/** Position of a new shortcut: the free cell under `at` (or the first one), and the matching free position. */
export function placeNew(items: DesktopItem[], layout: DesktopLayout, size: DesktopIconSize, columns: number, at?: Point): Pick<DesktopItem, "grid" | "free"> {
  const near = at ? pointToCell(at, size) : undefined;
  const grid = firstFreeCell(items.map((item) => item.grid), columns, near);
  const free = layout === "free" && at ? { x: Math.max(0, Math.round(at.x)), y: Math.max(0, Math.round(at.y)) } : cellToPoint(grid, size);
  return { grid, free };
}

/** Size of the area the shortcuts need, so the desktop scrolls when they go past the viewport. */
export function extent(items: DesktopItem[], layout: DesktopLayout, size: DesktopIconSize): { width: number; height: number } {
  let width = 0;
  let height = 0;
  for (const item of items) {
    const point = positionOf(item, layout, size);
    width = Math.max(width, point.x + CELL[size].width + PADDING);
    height = Math.max(height, point.y + CELL[size].height + PADDING);
  }
  return { width, height };
}

export function newItemId(): string {
  const alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let id = "";
  for (let index = 0; index < 12; index += 1) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}
