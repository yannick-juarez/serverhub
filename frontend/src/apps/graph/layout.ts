import type { GraphAnnotation, GraphDocument, ZoneDirection } from "../../api/graphs";
import { ZONE_HEADER, textLook, withZoneContents, zoneParents, type Box, type Selection } from "./annotations";
import { HEADER_HEIGHT, NODE_WIDTH, PIN_ROW, PIN_TOP, nodeAction, pinOffset, type Definitions } from "./model";

/** Real sizes read from the screen; what is missing (a node not drawn yet) is estimated. */
export type Sizes = Map<string, { width: number; height: number }>;
/** Sizes of nodes and annotations as drawn, before zoom. */
export function measureCanvas(): Sizes {
  const sizes: Sizes = new Map();
  for (const element of window.document.querySelectorAll<HTMLElement>("[data-graph-canvas] [data-node]:not([data-graph-pin]), [data-graph-canvas] [data-annotation]")) {
    sizes.set((element.dataset.annotation ?? element.dataset.node)!, { width: element.offsetWidth, height: element.offsetHeight });
  }
  return sizes;
}

type Point = { x: number; y: number };

const COLUMN_GAP = 88;
/** Between the rows of a vertical zone: room for the wires to turn back to the left. */
const FLOW_GAP = 48;
const ROW_GAP = 32;
const TEXT_GAP = 16;
const ZONE_PADDING = 24;
/** A text this close to a block is its caption. Texts of the whole graph are kept further (twice TEXT_GAP). */
const CAPTION_REACH = 24;

const distance = (a: Box, b: Box) => Math.hypot(Math.max(0, b.x - a.x - a.width, a.x - b.x - b.width), Math.max(0, b.y - a.y - a.height, a.y - b.y - b.height));

const lineCount = (text: string, perLine: number) => text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / Math.max(1, perLine))), 0);

/** Height of a zone's title bar and of the description under it. */
export const zoneHeaderHeight = (zone: { text: string }, width: number) =>
  ZONE_HEADER + (zone.text.trim() ? lineCount(zone.text, (width - 24) / 6.2) * 18 + 8 : 0);

function annotationHeight(item: GraphAnnotation): number {
  if (item.type === "zone" || item.type === "line") return item.height;
  const look = textLook(item);
  if (item.type === "note") return Math.max(item.height, lineCount(item.text, (item.width - 24) / (look.font * 0.52)) * look.line + 20);
  return lineCount(item.text, item.width / (look.font * 0.55)) * look.line;
}

/** Where everything is, with its size. `expanded` gives nodes their full height even when only headers show. */
export function boxesOf(document: GraphDocument, definitions: Definitions, sizes: Sizes = new Map(), expanded = false): Map<string, Box> {
  const boxes = new Map<string, Box>();
  for (const node of document.nodes) {
    const definition = definitions.get(node.kind);
    const rows = Math.max(definition?.inputs.length ?? 1, definition?.outputs.length ?? 1);
    const full = HEADER_HEIGHT + PIN_TOP + rows * PIN_ROW + (definition && nodeAction(node, definition) ? 44 : 4) + 2;
    const measured = sizes.get(node.id)?.height;
    boxes.set(node.id, { x: node.x, y: node.y, width: NODE_WIDTH, height: expanded ? Math.max(full, measured ?? 0) : measured ?? full });
  }
  for (const item of document.annotations ?? []) {
    boxes.set(item.id, { x: item.x, y: item.y, width: item.width, height: item.type === "zone" || item.type === "line" ? item.height : sizes.get(item.id)?.height ?? annotationHeight(item) });
  }
  return boxes;
}

export function boundsOf(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y };
}

// ── Align and distribute ────────────────────────────────────────────────────────

export type Arrangement = "left" | "center" | "right" | "top" | "middle" | "bottom" | "spread-x" | "spread-y";

/** The selected items that move on their own: one inside a selected zone follows that zone. */
export function selectedRoots(document: GraphDocument, selection: Selection): string[] {
  const parents = zoneParents(document);
  const picked = new Set([...selection.nodes, ...selection.annotations]);
  return [...picked].filter((id) => {
    for (let zone = parents.get(id); zone; zone = parents.get(zone)) if (picked.has(zone)) return false;
    return true;
  });
}

/** Moves items by an offset each; a zone takes what it holds along. */
function moveRoots(document: GraphDocument, offsets: Map<string, Point>): GraphDocument {
  const parents = zoneParents(document);
  const offsetOf = (id: string): Point | undefined => {
    for (let current: string | undefined = id; current; current = parents.get(current)) if (offsets.has(current)) return offsets.get(current);
    return undefined;
  };
  const move = <T extends { id: string; x: number; y: number }>(item: T): T => {
    const offset = offsetOf(item.id);
    return offset && (offset.x || offset.y) ? { ...item, x: item.x + offset.x, y: item.y + offset.y } : item;
  };
  return { ...document, nodes: document.nodes.map(move), ...(document.annotations ? { annotations: document.annotations.map(move) } : {}) };
}

export function arrange(document: GraphDocument, selection: Selection, boxes: Map<string, Box>, how: Arrangement): GraphDocument {
  const items = selectedRoots(document, selection).flatMap((id) => { const box = boxes.get(id); return box ? [{ id, box }] : []; });
  const bounds = boundsOf(items.map((item) => item.box));
  if (!bounds || items.length < (how.startsWith("spread") ? 3 : 2)) return document;
  const offsets = new Map<string, Point>();
  if (how === "spread-x" || how === "spread-y") {
    const [axis, side] = how === "spread-x" ? ["x", "width"] as const : ["y", "height"] as const;
    const sorted = [...items].sort((a, b) => a.box[axis] + a.box[side] / 2 - b.box[axis] - b.box[side] / 2);
    const first = sorted[0].box;
    const last = sorted[sorted.length - 1].box;
    // Both ends stay; the gaps between the others become equal.
    const gap = (last[axis] - first[axis] - first[side] - sorted.slice(1, -1).reduce((sum, item) => sum + item.box[side], 0)) / (sorted.length - 1);
    let at = first[axis] + first[side] + gap;
    for (const item of sorted.slice(1, -1)) {
      const delta = Math.round(at) - item.box[axis];
      offsets.set(item.id, axis === "x" ? { x: delta, y: 0 } : { x: 0, y: delta });
      at += item.box[side] + gap;
    }
  } else for (const { id, box } of items) {
    offsets.set(id, {
      x: how === "left" ? bounds.x - box.x : how === "right" ? bounds.x + bounds.width - box.x - box.width : how === "center" ? Math.round(bounds.x + (bounds.width - box.width) / 2) - box.x : 0,
      y: how === "top" ? bounds.y - box.y : how === "bottom" ? bounds.y + bounds.height - box.y - box.height : how === "middle" ? Math.round(bounds.y + (bounds.height - box.height) / 2) - box.y : 0,
    });
  }
  return moveRoots(document, offsets);
}

export function nudge(document: GraphDocument, selection: Selection, x: number, y: number): GraphDocument {
  return moveRoots(document, new Map(selectedRoots(document, selection).map((id) => [id, { x, y }])));
}

/** The rectangle of a new zone around the selection, or null when nothing is selected. */
export function zoneAround(document: GraphDocument, selection: Selection, boxes: Map<string, Box>): Box | null {
  const all = withZoneContents(document, selection);
  const bounds = boundsOf([...all.nodes, ...all.annotations].flatMap((id) => boxes.get(id) ?? []));
  return bounds && { x: bounds.x - ZONE_PADDING, y: bounds.y - ZONE_PADDING - ZONE_HEADER, width: bounds.width + ZONE_PADDING * 2, height: bounds.height + ZONE_PADDING * 2 + ZONE_HEADER };
}

// ── Automatic layout ────────────────────────────────────────────────────────────

/** Something placed as a whole: a node, or a zone with all it holds. Positions inside it are relative to its corner. */
type Block = { id: string; width: number; height: number; places: Map<string, Point>; zones: Map<string, { width: number; height: number }>; from: Point };
/** A wire between two blocks of the same level, with the height of its ends inside them. */
type Link = { from: string; to: string; fromY: number; toY: number };

/** Positions that stay as close as possible to `wanted`, in order and without overlap (pool adjacent violators). */
function settle(wanted: number[], heights: number[], gaps: number[]): number[] {
  const offsets: number[] = [];
  let total = 0;
  for (let index = 0; index < wanted.length; index++) { offsets.push(total); total += heights[index] + (gaps[index] ?? 0); }
  const pools: { sum: number; count: number }[] = [];
  wanted.forEach((value, index) => {
    pools.push({ sum: value - offsets[index], count: 1 });
    while (pools.length > 1) {
      const [a, b] = [pools[pools.length - 2], pools[pools.length - 1]];
      if (a.sum / a.count <= b.sum / b.count) break;
      pools.splice(-2, 2, { sum: a.sum + b.sum, count: a.count + b.count });
    }
  });
  return pools.flatMap((pool) => Array<number>(pool.count).fill(pool.sum / pool.count)).map((value, index) => value + offsets[index]);
}

/** Places connected blocks in columns that follow the wires, crossing as few of them as possible. */
function layered(blocks: Pick<Block, "id" | "width" | "height">[], allLinks: Link[], columnGap = COLUMN_GAP): Map<string, Point> {
  // Zones can send wires both ways: the wires that close a loop are left out of the order.
  const next = new Map<string, Link[]>();
  for (const link of allLinks) next.set(link.from, [...(next.get(link.from) ?? []), link]);
  const state = new Map<string, "open" | "done">();
  const links: Link[] = [];
  const order: string[] = [];
  const visit = (id: string) => {
    state.set(id, "open");
    for (const link of next.get(id) ?? []) {
      if (state.get(link.to) === "open") continue;
      links.push(link);
      if (!state.has(link.to)) visit(link.to);
    }
    state.set(id, "done");
    order.unshift(id);
  };
  const entered = new Set(allLinks.map((link) => link.to));
  for (const block of [...blocks.filter((item) => !entered.has(item.id)), ...blocks]) if (!state.has(block.id)) visit(block.id);

  const layer = new Map(blocks.map((block) => [block.id, 0]));
  for (const id of order) for (const link of links) if (link.from === id) layer.set(link.to, Math.max(layer.get(link.to)!, layer.get(id)! + 1));
  // A source sits right before what it feeds rather than far on the left.
  for (const block of blocks) {
    if (links.some((link) => link.to === block.id)) continue;
    const targets = links.filter((link) => link.from === block.id).map((link) => layer.get(link.to)!);
    if (targets.length) layer.set(block.id, Math.min(...targets) - 1);
  }

  // A wire that jumps over columns holds a lane in each of them, so blocks leave it room.
  type Item = { id: string; height: number; lane: boolean };
  const columns: Item[][] = Array.from({ length: Math.max(...layer.values()) + 1 }, () => []);
  for (const block of blocks) columns[layer.get(block.id)!].push({ id: block.id, height: block.height, lane: false });
  const segments: Link[] = [];
  links.forEach((link, index) => {
    let previous = { id: link.from, y: link.fromY };
    for (let column = layer.get(link.from)! + 1; column < layer.get(link.to)!; column++) {
      const id = `lane:${index}:${column}`;
      columns[column].push({ id, height: 8, lane: true });
      segments.push({ from: previous.id, to: id, fromY: previous.y, toY: 4 });
      previous = { id, y: 4 };
    }
    segments.push({ from: previous.id, to: link.to, fromY: previous.y, toY: link.toY });
  });
  const before = new Map<string, Link[]>();
  const after = new Map<string, Link[]>();
  for (const segment of segments) {
    before.set(segment.to, [...(before.get(segment.to) ?? []), segment]);
    after.set(segment.from, [...(after.get(segment.from) ?? []), segment]);
  }

  // Order in each column: the average place of the neighbours, keeping the best of several passes.
  const rank = new Map<string, number>();
  const rerank = (column: Item[]) => column.forEach((item, index) => rank.set(item.id, index));
  columns.forEach(rerank);
  const crossings = () => {
    let count = 0;
    for (let index = 0; index + 1 < columns.length; index++) {
      const wires = columns[index].flatMap((item) => after.get(item.id) ?? []);
      for (let a = 0; a < wires.length; a++) for (let b = a + 1; b < wires.length; b++) {
        const start = rank.get(wires[a].from)! - rank.get(wires[b].from)! || wires[a].fromY - wires[b].fromY;
        const end = rank.get(wires[a].to)! - rank.get(wires[b].to)! || wires[a].toY - wires[b].toY;
        if (start * end < 0) count++;
      }
    }
    return count;
  };
  let best = { count: crossings(), columns: columns.map((column) => [...column]) };
  for (let pass = 0; pass < 12 && best.count > 0; pass++) {
    const down = pass % 2 === 0;
    for (const column of down ? columns : [...columns].reverse()) {
      const place = new Map(column.map((item) => {
        const near = (down ? before : after).get(item.id) ?? [];
        // The pin counts too: two wires into one block leave it in the order of its pins.
        const ends = near.map((link) => down ? rank.get(link.from)! + link.fromY / 10_000 : rank.get(link.to)! + link.toY / 10_000);
        return [item.id, ends.length ? ends.reduce((sum, value) => sum + value, 0) / ends.length : rank.get(item.id)!];
      }));
      column.sort((a, b) => place.get(a.id)! - place.get(b.id)!);
      rerank(column);
    }
    const count = crossings();
    if (count < best.count) best = { count, columns: columns.map((column) => [...column]) };
  }
  best.columns.forEach((column, index) => { columns[index] = column; });

  // Heights: line each block up with the pins it is wired to, back and forth until wires are as straight as they get.
  const y = new Map<string, number>();
  const gaps = columns.map((column) => column.slice(0, -1).map((item, index) => item.lane && column[index + 1].lane ? 8 : ROW_GAP));
  for (const column of columns) { let at = 0; column.forEach((item) => { y.set(item.id, at); at += item.height + ROW_GAP; }); }
  for (let pass = 0; pass < 16; pass++) {
    const down = pass % 2 === 1;
    for (const index of columns.map((_, position) => down ? position : columns.length - 1 - position)) {
      const column = columns[index];
      const wanted = column.map((item) => {
        const near = [
          ...(before.get(item.id) ?? []).map((link) => ({ at: y.get(link.from)! + link.fromY - link.toY, first: down })),
          ...(after.get(item.id) ?? []).map((link) => ({ at: y.get(link.to)! + link.toY - link.fromY, first: !down })),
        ];
        const used = near.some((end) => end.first) ? near.filter((end) => end.first) : near;
        return used.length ? used.reduce((sum, end) => sum + end.at, 0) / used.length : y.get(item.id)!;
      });
      settle(wanted, column.map((item) => item.height), gaps[index]).forEach((value, position) => y.set(column[position].id, value));
    }
  }

  const widths = columns.map((column) => Math.max(0, ...column.filter((item) => !item.lane).map((item) => blocks.find((block) => block.id === item.id)!.width)));
  const places = new Map<string, Point>();
  let x = 0;
  columns.forEach((column, index) => {
    for (const item of column) if (!item.lane) places.set(item.id, { x, y: Math.round(y.get(item.id)!) });
    x += widths[index] + columnGap;
  });
  return places;
}

/** The same in rows that follow the wires downwards: columns, with both axes swapped. */
function layeredDown(blocks: Block[], links: Link[]): Map<string, Point> {
  const middle = new Map(blocks.map((block) => [block.id, block.width / 2]));
  // Rows are read from left to right: a caption that pushes a block down does not change its place. The order of the pins
  // decides between the sources of a block, by an offset too small to move anything.
  const inRow = [...blocks].sort((a, b) => a.from.x - b.from.x || a.from.y - b.from.y);
  const turned = layered(inRow.map(({ id, width, height }) => ({ id, width: height, height: width })),
    links.map((link) => ({ ...link, fromY: middle.get(link.from)! + link.fromY / 10_000, toY: middle.get(link.to)! + link.toY / 10_000 })), FLOW_GAP);
  return new Map([...turned].map(([id, point]) => [id, { x: point.y, y: point.x }]));
}

/** Which way boxes are laid out now, from the wired pairs when there are some: one above the other, or side by side. */
function directionOf(boxes: Map<string, Box>, links: { from: string; to: string }[]): ZoneDirection {
  const ids = [...boxes.keys()];
  const pairs = links.length ? links.map((link) => [link.from, link.to]) : ids.flatMap((a, index) => ids.slice(index + 1).map((b) => [a, b]));
  let [across, down] = [0, 0];
  for (const [a, b] of pairs.map(([from, to]) => [boxes.get(from)!, boxes.get(to)!])) {
    const sameColumn = a.x < b.x + b.width && b.x < a.x + a.width;
    const sameRow = a.y < b.y + b.height && b.y < a.y + a.height;
    if (sameColumn && !sameRow) down++;
    if (sameRow && !sameColumn) across++;
  }
  // Without wires, a grid also has items above each other: only a real column counts as one.
  return down > (links.length ? across : across * 4) ? "vertical" : "horizontal";
}

/** The direction a zone's contents follow now, or null when it holds fewer than two items to arrange. */
export function detectDirection(document: GraphDocument, zoneId: string, boxes: Map<string, Box>): ZoneDirection | null {
  const parents = zoneParents(document);
  const members = [...document.nodes, ...(document.annotations ?? []).filter((item) => item.type === "zone")].filter((item) => parents.get(item.id) === zoneId);
  if (members.length < 2) return null;
  const inside = new Map(members.map((item) => [item.id, boxes.get(item.id)!]));
  const memberOf = (id: string) => { let current: string | undefined = id; while (current && !inside.has(current)) current = parents.get(current); return current; };
  return directionOf(inside, document.edges.flatMap((edge) => {
    const [from, to] = [memberOf(edge.from), memberOf(edge.to)];
    return from && to && from !== to ? [{ from, to }] : [];
  }));
}

/** Puts blocks and texts together from (0, 0): wired groups one under the other, then what is alone in rows
 * (`vertical`: wired groups side by side, then what is alone in a column). */
function pack(blocks: Block[], links: Link[], texts: { id: string; box: Box }[], vertical: boolean): { width: number; height: number; places: Map<string, Point> } {
  const places = new Map<string, Point>();
  const byPosition = (a: { from: Point }, b: { from: Point }) => a.from.y - b.from.y || a.from.x - b.from.x;
  const sorted = [...blocks].sort(byPosition);

  // A text right against a block (or against its caption) is its caption. Others above or below everything stay there,
  // and those in between follow the block closest to them.
  const readingOrder = [...texts].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const top = Math.min(...sorted.map((block) => block.from.y));
  const bottom = Math.max(...sorted.map((block) => block.from.y + block.height));
  const nearest = (box: Box) => sorted.map((block) => ({ block, distance: distance(box, { ...block.from, width: block.width, height: block.height }) }))
    .reduce((best, item) => item.distance < best.distance ? item : best);
  const owners = new Map<string, Block>();
  if (sorted.length) for (const { id, box } of readingOrder) {
    const { block, distance: away } = nearest(box);
    if (away <= CAPTION_REACH || (box.y + box.height > top && box.y < bottom)) owners.set(id, block);
  }
  for (let found = owners.size > 0; found;) {
    found = false;
    for (const text of readingOrder) {
      if (owners.has(text.id)) continue;
      const neighbour = readingOrder.find((other) => owners.has(other.id) && distance(text.box, other.box) <= CAPTION_REACH);
      if (neighbour) { owners.set(text.id, owners.get(neighbour.id)!); found = true; }
    }
  }
  const free = readingOrder.filter((text) => !owners.has(text.id));
  const header = free.filter((text) => !sorted.length || text.box.y + text.box.height <= top);
  const footer = free.filter((text) => !header.includes(text));
  const captions = new Map<string, { above: typeof texts; below: typeof texts }>();
  for (const text of readingOrder) {
    const block = owners.get(text.id);
    if (!block) continue;
    const caption = captions.get(block.id) ?? { above: [], below: [] };
    caption[text.box.y + text.box.height / 2 < block.from.y + block.height / 2 ? "above" : "below"].push(text);
    captions.set(block.id, caption);
  }
  const captioned = sorted.map((block): Block & { inset: number } => {
    const caption = captions.get(block.id);
    const stack = (items: typeof texts) => items.reduce((sum, text) => sum + text.box.height + TEXT_GAP, 0);
    if (!caption) return { ...block, inset: 0 };
    const inset = stack(caption.above);
    return { ...block, inset, height: inset + block.height + stack(caption.below), width: Math.max(block.width, ...[...caption.above, ...caption.below].map((text) => text.box.width)) };
  });
  const insetOf = new Map(captioned.map((block) => [block.id, block.inset]));
  const shifted = links.map((link) => ({ ...link, fromY: link.fromY + insetOf.get(link.from)!, toY: link.toY + insetOf.get(link.to)! }));

  let y = 0;
  let width = 0;
  const stackTexts = (items: typeof texts) => { for (const text of items) { places.set(text.id, { x: 0, y }); y += text.box.height + TEXT_GAP; width = Math.max(width, text.box.width); } };
  stackTexts(header);
  if (header.length && blocks.length) y += TEXT_GAP;

  const group = new Map(captioned.map((block) => [block.id, block.id]));
  for (const link of shifted) {
    const [a, b] = [group.get(link.from)!, group.get(link.to)!];
    if (a !== b) for (const [id, value] of group) if (value === b) group.set(id, a);
  }
  const groups = [...new Set(captioned.map((block) => group.get(block.id)))].map((id) => captioned.filter((block) => group.get(block.id) === id));
  const placed = new Map<string, Point>();
  const wired = groups.filter((item) => item.length > 1);
  const left = (members: Block[]) => Math.min(...members.map((block) => block.from.x));
  if (vertical) wired.sort((a, b) => left(a) - left(b));
  let across = 0;
  let tallest = 0;
  for (const members of wired) {
    const inside = (vertical ? layeredDown : layered)(members, shifted.filter((link) => members.some((block) => block.id === link.from)));
    const bounds = boundsOf(members.map((block) => ({ ...inside.get(block.id)!, width: block.width, height: block.height })))!;
    for (const [id, point] of inside) placed.set(id, { x: across + point.x - bounds.x, y: y + point.y - bounds.y });
    if (vertical) {
      width = Math.max(width, across + bounds.width);
      across += bounds.width + ROW_GAP * 2;
      tallest = Math.max(tallest, bounds.height);
      continue;
    }
    y += bounds.height + ROW_GAP * 2;
    width = Math.max(width, bounds.width);
  }
  if (vertical && wired.length) y += tallest + ROW_GAP * 2;
  const limit = vertical ? 0 : Math.max(width, (NODE_WIDTH + COLUMN_GAP) * 4);
  let row = { x: 0, height: 0 };
  for (const [block] of groups.filter((item) => item.length === 1)) {
    if (row.x && row.x + block.width > limit) { y += row.height + ROW_GAP; row = { x: 0, height: 0 }; }
    placed.set(block.id, { x: row.x, y });
    width = Math.max(width, row.x + block.width);
    row = { x: row.x + block.width + COLUMN_GAP, height: Math.max(row.height, block.height) };
  }
  if (row.x) y += row.height; else if (placed.size) y -= ROW_GAP * 2;

  for (const block of captioned) {
    const at = placed.get(block.id)!;
    const caption = captions.get(block.id);
    let textY = at.y;
    for (const text of caption?.above ?? []) { places.set(text.id, { x: at.x, y: textY }); textY += text.box.height + TEXT_GAP; }
    places.set(block.id, { x: at.x, y: textY });
    for (const [id, inner] of block.places) places.set(id, { x: at.x + inner.x, y: textY + inner.y });
    textY += blocks.find((item) => item.id === block.id)!.height + TEXT_GAP;
    for (const text of caption?.below ?? []) { places.set(text.id, { x: at.x, y: textY }); textY += text.box.height + TEXT_GAP; }
  }
  if (footer.length) { y += TEXT_GAP * 2; stackTexts(footer); y -= TEXT_GAP; }
  else if (!blocks.length && header.length) y -= TEXT_GAP;
  return { width, height: y, places };
}

/**
 * Arranges the graph (or only the selection) in columns that follow the wires. Zones keep what they hold and take its size;
 * texts stay above, below or next to what they were beside. The top left corner does not move.
 */
export function tidy(document: GraphDocument, definitions: Definitions, sizes: Sizes = new Map(), selection?: Selection): GraphDocument {
  const boxes = boxesOf(document, definitions, sizes, true);
  const parents = zoneParents(document);
  const all = selection ? withZoneContents(document, selection) : undefined;
  const scope = new Set(all ? [...all.nodes, ...all.annotations] : boxes.keys());
  const annotations = document.annotations ?? [];
  // A zone outside the selection is not a level of its own: what is selected inside it is arranged together.
  const levelOf = (id: string) => { const zone = parents.get(id); return zone && scope.has(zone) ? zone : ""; };
  const pathTo = (id: string) => { const path = [id]; for (let zone = levelOf(id); zone; zone = levelOf(zone)) path.unshift(zone); return path; };
  const nodeById = new Map(document.nodes.map((node) => [node.id, node]));
  const pinY = (id: string, pin: string, side: "inputs" | "outputs") => {
    const pins = definitions.get(nodeById.get(id)!.kind)?.[side] ?? [];
    return pinOffset(Math.max(0, pins.findIndex((item) => item.id === pin)), pins.length, false);
  };

  const build = (level: string, direction?: ZoneDirection) => {
    const lines: { id: string; box: Box }[] = [];
    const blocks = document.nodes.filter((node) => scope.has(node.id) && levelOf(node.id) === level).map((node): Block => {
      const box = boxes.get(node.id)!;
      return { id: node.id, width: box.width, height: box.height, places: new Map(), zones: new Map(), from: box };
    });
    const texts: { id: string; box: Box }[] = [];
    for (const item of annotations) {
      if (!scope.has(item.id) || levelOf(item.id) !== level) continue;
      if (item.type === "line") { lines.push({ id: item.id, box: boxes.get(item.id)! }); continue; }
      if (item.type !== "zone") { texts.push({ id: item.id, box: boxes.get(item.id)! }); continue; }
      const inner = build(item.id, item.direction);
      const size = { width: item.width, height: item.height };
      const places = new Map<string, Point>();
      if (inner.places.size) {
        size.width = Math.max(240, inner.width + ZONE_PADDING * 2);
        const head = zoneHeaderHeight(item, size.width);
        size.height = head + inner.height + ZONE_PADDING * 2;
        for (const [id, point] of inner.places) places.set(id, { x: point.x + ZONE_PADDING, y: point.y + head + ZONE_PADDING });
      } else for (const line of inner.lines) places.set(line.id, { x: line.box.x - item.x, y: line.box.y - item.y });
      blocks.push({ id: item.id, ...size, places, zones: new Map([...inner.zones, [item.id, size]]), from: boxes.get(item.id)! });
    }
    const blockIds = new Map(blocks.map((block) => [block.id, block]));
    const links = document.edges.flatMap((edge): Link[] => {
      if (!scope.has(edge.from) || !scope.has(edge.to)) return [];
      const from = pathTo(edge.from).find((id) => blockIds.has(id));
      const to = pathTo(edge.to).find((id) => blockIds.has(id));
      if (!from || !to || from === to) return [];
      return [{ from, to, fromY: pinY(edge.from, edge.fromPin, "outputs") + (blockIds.get(from)!.places.get(edge.from)?.y ?? 0),
        toY: pinY(edge.to, edge.toPin, "inputs") + (blockIds.get(to)!.places.get(edge.to)?.y ?? 0) }];
    });
    const current = new Map(blocks.map((block): [string, Box] => [block.id, { x: block.from.x, y: block.from.y, width: boxes.get(block.id)!.width, height: boxes.get(block.id)!.height }]));
    // Only zones choose: the graph itself, or a selection, follows its wires to the right.
    const packed = pack(blocks, links, texts, level !== "" && (direction ?? directionOf(current, links)) === "vertical");
    // A line keeps its place beside what it is closest to; inside a zone, it stays in it.
    const anchors = [...current, ...texts.map((text): [string, Box] => [text.id, text.box])];
    if (anchors.length) for (const line of lines) {
      const [id, box] = anchors.reduce((best, anchor) => distance(line.box, anchor[1]) < distance(line.box, best[1]) ? anchor : best);
      const point = { x: packed.places.get(id)!.x + line.box.x - box.x, y: packed.places.get(id)!.y + line.box.y - box.y };
      if (level) {
        point.x = Math.max(0, point.x); point.y = Math.max(0, point.y);
        packed.width = Math.max(packed.width, point.x + line.box.width); packed.height = Math.max(packed.height, point.y + line.box.height);
      }
      packed.places.set(line.id, point);
    }
    return { ...packed, lines, zones: new Map(blocks.flatMap((block) => [...block.zones])) };
  };

  const { places, zones } = build("");
  // Lines follow the rest: they do not hold the corner.
  const lineIds = new Set(annotations.filter((item) => item.type === "line").map((item) => item.id));
  const origin = boundsOf([...scope].filter((id) => !levelOf(id) && !lineIds.has(id)).map((id) => boxes.get(id)!));
  if (!origin) return document;
  const at = (id: string) => { const point = places.get(id); return point && { x: Math.round(origin.x + point.x), y: Math.round(origin.y + point.y) }; };
  const arranged: GraphDocument = {
    ...document,
    nodes: document.nodes.map((node) => ({ ...node, ...at(node.id) })),
    ...(document.annotations ? { annotations: annotations.map((item) => {
      const size = zones.get(item.id);
      return { ...item, ...at(item.id), ...(size ? { width: Math.round(size.width), height: Math.round(size.height) } : {}) };
    }) } : {}),
  };
  if (!selection) return arranged;
  // Zones left in place grow around the members that moved inside them, innermost first.
  const after = boxesOf(arranged, definitions, sizes, true);
  for (const zone of annotations.filter((item) => item.type === "zone" && !scope.has(item.id)).sort((a, b) => a.width * a.height - b.width * b.height)) {
    const members = [...parents].filter(([, parent]) => parent === zone.id).map(([id]) => after.get(id)!);
    const content = boundsOf(members);
    if (!content || ![...scope].some((id) => { for (let parent = parents.get(id); parent; parent = parents.get(parent)) if (parent === zone.id) return true; return false; })) continue;
    const box = after.get(zone.id)!;
    const right = Math.max(box.x + box.width, content.x + content.width + ZONE_PADDING);
    after.set(zone.id, { ...box, width: right - box.x, height: Math.max(box.y + box.height, content.y + content.height + ZONE_PADDING) - box.y });
  }
  return { ...arranged, annotations: arranged.annotations?.map((item) => item.type === "zone" && !scope.has(item.id) ? { ...item, ...after.get(item.id)! } : item) };
}

/** What automatic layout depends on: it runs again when this changes, not while settings are typed. */
export const layoutSignature = (document: GraphDocument) => JSON.stringify([
  document.nodes.map((node) => [node.id, node.x, node.y]),
  document.edges.map((edge) => [edge.from, edge.fromPin, edge.to, edge.toPin]),
  document.annotations?.map((item) => [item.id, item.x, item.y, item.width, item.height, ...(item.type === "zone" ? [item.text, item.direction] : [])]),
]);
