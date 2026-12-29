/** Categorical slots validated against the black surface (dark steps of the reference palette). */
export const SERIES_COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
export const OTHER_COLOR = "#6b7280";

export type TreemapItem = {
  id: string;
  label: string;
  value: number;
  color: string;
  interactive: boolean;
};

type Rect = { x: number; y: number; w: number; h: number };

function worst(row: number[], side: number): number {
  const sum = row.reduce((a, b) => a + b, 0);
  const max = Math.max(...row);
  const min = Math.min(...row);
  return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
}

/** Squarified treemap (Bruls et al.) in a 100×100 space, so rectangles map directly to percentages. */
export function squarify(values: number[], width = 100, height = 100): Rect[] {
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return values.map(() => ({ x: 0, y: 0, w: 0, h: 0 }));
  const areas = values.map((v) => (v / total) * width * height);
  const rects: Rect[] = [];
  let box: Rect = { x: 0, y: 0, w: width, h: height };
  let row: number[] = [];

  const placeRow = (items: number[]) => {
    const sum = items.reduce((a, b) => a + b, 0);
    if (box.w >= box.h) {
      const columnWidth = sum / box.h;
      let y = box.y;
      for (const area of items) {
        const h = area / columnWidth;
        rects.push({ x: box.x, y, w: columnWidth, h });
        y += h;
      }
      box = { x: box.x + columnWidth, y: box.y, w: box.w - columnWidth, h: box.h };
    } else {
      const rowHeight = sum / box.w;
      let x = box.x;
      for (const area of items) {
        const w = area / rowHeight;
        rects.push({ x, y: box.y, w, h: rowHeight });
        x += w;
      }
      box = { x: box.x, y: box.y + rowHeight, w: box.w, h: box.h - rowHeight };
    }
  };

  for (const area of areas) {
    const side = Math.min(box.w, box.h);
    if (row.length === 0 || worst([...row, area], side) <= worst(row, side)) {
      row.push(area);
    } else {
      placeRow(row);
      row = [area];
    }
  }
  if (row.length) placeRow(row);
  return rects;
}

/** Spread of the exit chain, and the whole exit (chain plus one tile's 240ms leave animation in index.css). */
export const TREEMAP_LEAVE_CHAIN_MS = 200;
export const TREEMAP_LEAVE_MS = TREEMAP_LEAVE_CHAIN_MS + 240;
