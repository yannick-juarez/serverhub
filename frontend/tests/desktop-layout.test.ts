import assert from "node:assert/strict";
import { test } from "node:test";
import type { DesktopItem } from "../src/api/desktop";
import { CELL, PADDING, arrange, firstFreeCell, moveItems, placeNew } from "../src/apps/desktop/layout";

const item = (id: string, col: number, row: number): DesktopItem => ({
  id, kind: "link", label: id, target: `https://${id}.test/`, color: null, parentId: null,
  grid: { col, row }, free: { x: PADDING + col * 104, y: PADDING + row * 104 },
});
const cells = (items: DesktopItem[]) => Object.fromEntries(items.map((entry) => [entry.id, `${entry.grid.col}:${entry.grid.row}`]));
const { width, height } = CELL.md;

test("grid drag snaps to a cell and pushes the shortcut there aside", () => {
  const items = [item("a", 0, 0), item("b", 1, 0), item("c", 2, 0)];
  // Drag "a" onto "b": b takes the nearest free cell, which is the one a left.
  const moved = moveItems(items, new Set(["a"]), { x: width * 1.2, y: 10 }, "grid", "md", 8);
  assert.deepEqual(cells(moved), { a: "1:0", b: "0:0", c: "2:0" });
  // A selection moves as one block and never past the top-left corner.
  const block = moveItems(items, new Set(["b", "c"]), { x: -width * 5, y: height }, "grid", "md", 8);
  assert.deepEqual(cells(block), { a: "0:0", b: "0:1", c: "1:1" });
  // Under half a cell, nothing moves.
  assert.equal(moveItems(items, new Set(["a"]), { x: width * 0.4, y: 0 }, "grid", "md", 8), items);
});

test("free drag keeps exact positions on the positive side, leaving the grid untouched", () => {
  const items = [item("a", 0, 0)];
  const [moved] = moveItems(items, new Set(["a"]), { x: 37.4, y: -500 }, "free", "md", 8);
  assert.deepEqual(moved.free, { x: PADDING + 37, y: 0 });
  assert.deepEqual(moved.grid, items[0].grid);
});

test("new shortcuts take a free cell, and arranging fills rows", () => {
  const items = [item("a", 0, 0), item("b", 1, 0)];
  assert.deepEqual(firstFreeCell(items.map((entry) => entry.grid), 2), { col: 0, row: 1 });
  assert.deepEqual(placeNew(items, "grid", "md", 8, { x: PADDING + width * 4, y: PADDING }).grid, { col: 4, row: 0 });
  assert.deepEqual(placeNew(items, "free", "md", 8, { x: 300, y: 200 }).free, { x: 300, y: 200 });
  const sorted = arrange([item("z", 5, 5), item("y", 3, 0), item("x", 0, 9)], "md", 2, (left, right) => left.label.localeCompare(right.label));
  assert.deepEqual(cells(sorted), { x: "0:0", y: "1:0", z: "0:1" });
});
