import { LuSlash, LuSquareDashed, LuStickyNote, LuType } from "react-icons/lu";
import type { AnnotationColor, GraphAnnotation, GraphDocument, GraphNode, ZoneDirection } from "../../api/graphs";
import { HEADER_HEIGHT, NODE_WIDTH, newId } from "./model";

/** What is selected on the canvas. A wire is selected alone. */
export type Selection = { nodes: string[]; annotations: string[]; edge: string | null };
export const emptySelection: Selection = { nodes: [], annotations: [], edge: null };
export const selectNodes = (nodes: string[]): Selection => ({ nodes, annotations: [], edge: null });
export const selectAnnotations = (annotations: string[]): Selection => ({ nodes: [], annotations, edge: null });

export type AnnotationTool = GraphAnnotation["type"];
export type Box = { x: number; y: number; width: number; height: number };

export const annotationLabels: Record<AnnotationTool, string> = { zone: "Zone", text: "Text", note: "Note", line: "Line" };
export const annotationIcons = { zone: LuSquareDashed, text: LuType, note: LuStickyNote, line: LuSlash };
export const annotationColors: Record<AnnotationColor, { label: string; hex: string; ink: string }> = {
  gray: { label: "Gray", hex: "#9ca3af", ink: "#e5e7eb" },
  blue: { label: "Blue", hex: "#60a5fa", ink: "#bfdbfe" },
  green: { label: "Green", hex: "#34d399", ink: "#a7f3d0" },
  amber: { label: "Amber", hex: "#fbbf24", ink: "#fde68a" },
  red: { label: "Red", hex: "#f87171", ink: "#fecaca" },
  violet: { label: "Violet", hex: "#a78bfa", ink: "#ddd6fe" },
};
export const textSizes = {
  title: { label: "Title", font: 32, line: 40, weight: 700 },
  heading: { label: "Heading", font: 20, line: 28, weight: 600 },
  body: { label: "Body", font: 13, line: 20, weight: 400 },
} as const;
export const FONT_SIZES = { min: 8, max: 160 };
export const THICKNESS = { min: 1, max: 24 };
/** How a text or a note is written: its own size and weight, else those of its kind. */
export function textLook(item: Extract<GraphAnnotation, { type: "text" | "note" }>): { font: number; line: number; weight: number } {
  const base = item.type === "text" ? textSizes[item.size] : { font: 12, line: 18, weight: 400 };
  const font = item.fontSize ?? base.font;
  return { font, line: item.fontSize === undefined ? base.line : Math.round(font * (font < 18 ? 1.5 : 1.3)), weight: item.bold === undefined ? base.weight : item.bold ? 700 : 400 };
}
export const isBold = (item: Extract<GraphAnnotation, { type: "text" | "note" }>) => textLook(item).weight >= 600;

type Point = { x: number; y: number };
export type Line = Extract<GraphAnnotation, { type: "line" }>;
/** The two ends of a line, left one first. */
export const lineEnds = (line: Line): [Point, Point] => [
  { x: line.x, y: line.flip ? line.y + line.height : line.y }, { x: line.x + line.width, y: line.flip ? line.y : line.y + line.height },
];
/** The box of a line between two points. */
export const lineBox = (a: Point, b: Point) => ({
  x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y), flip: (b.x - a.x) * (b.y - a.y) < 0,
});

export const ZONE_HEADER = 32;
export const MIN_ANNOTATION: Record<AnnotationTool, { width: number; height: number }> = {
  zone: { width: 160, height: 96 }, text: { width: 80, height: 20 }, note: { width: 128, height: 48 }, line: { width: 0, height: 0 },
};
const DEFAULT_SIZE: Record<AnnotationTool, { width: number; height: number }> = {
  zone: { width: 480, height: 288 }, text: { width: 400, height: 40 }, note: { width: 240, height: 96 }, line: { width: 240, height: 0 },
};

export function newAnnotation(type: AnnotationTool, box: { x: number; y: number; width?: number; height?: number }): GraphAnnotation {
  const base = { id: newId("a"), x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width ?? DEFAULT_SIZE[type].width), height: Math.round(box.height ?? DEFAULT_SIZE[type].height), text: "" };
  if (type === "zone") return { ...base, type, title: "", color: "blue" };
  if (type === "note") return { ...base, type, color: "amber" };
  if (type === "line") return { ...base, type, stroke: "solid", thickness: 2, color: "gray" };
  return { ...base, type, size: "heading", color: "gray" };
}

/** What can change on an annotation; each type only reads its own. */
export type AnnotationPatch = Partial<Box> & {
  title?: string; text?: string; color?: AnnotationColor; size?: keyof typeof textSizes; fontSize?: number; bold?: boolean;
  direction?: ZoneDirection; stroke?: Line["stroke"]; thickness?: number; flip?: boolean;
};
export const updateAnnotation = (document: GraphDocument, id: string, patch: AnnotationPatch): GraphDocument => ({
  ...document, annotations: document.annotations?.map((item) => item.id === id ? { ...item, ...patch } as GraphAnnotation : item),
});

/** Removes nodes (with their wires) and annotations; what a removed zone holds stays. */
export function removeItems(document: GraphDocument, selection: Selection): GraphDocument {
  const nodes = new Set(selection.nodes);
  const annotations = new Set(selection.annotations);
  return {
    ...document,
    nodes: document.nodes.filter((node) => !nodes.has(node.id)),
    edges: document.edges.filter((edge) => edge.id !== selection.edge && !nodes.has(edge.from) && !nodes.has(edge.to)),
    annotations: document.annotations?.filter((item) => !annotations.has(item.id)),
  };
}

const holds = (zone: Box, x: number, y: number) => x >= zone.x && x <= zone.x + zone.width && y >= zone.y && y <= zone.y + zone.height;
/** A node belongs where its header is, so hiding node bodies never changes its zone. */
const nodeAnchor = (node: GraphNode) => [node.x + NODE_WIDTH / 2, node.y + HEADER_HEIGHT / 2] as const;

/** The innermost zone around each node and annotation, by id; absent when it is in none. */
export function zoneParents(document: GraphDocument): Map<string, string> {
  // Smallest first: the first zone that holds an item is the innermost one.
  const zones = (document.annotations ?? []).filter((item) => item.type === "zone").sort((a, b) => a.width * a.height - b.width * b.height);
  const parents = new Map<string, string>();
  for (const node of document.nodes) {
    const zone = zones.find((item) => holds(item, ...nodeAnchor(node)));
    if (zone) parents.set(node.id, zone.id);
  }
  for (const item of document.annotations ?? []) {
    // A zone only fits in one after it in that order, so zones never contain each other in a loop.
    const larger = item.type === "zone" ? zones.slice(zones.indexOf(item) + 1) : zones;
    const zone = larger.find((candidate) => holds(candidate, item.x + item.width / 2, item.y + item.height / 2));
    if (zone) parents.set(item.id, zone.id);
  }
  return parents;
}

/** The selection with everything its zones hold: what moves when it is dragged. */
export function withZoneContents(document: GraphDocument, selection: Selection): Selection {
  const parents = zoneParents(document);
  const picked = new Set([...selection.nodes, ...selection.annotations]);
  const inside = (id: string): boolean => {
    for (let current: string | undefined = id; current; current = parents.get(current)) if (picked.has(current)) return true;
    return false;
  };
  return {
    nodes: document.nodes.filter((node) => inside(node.id)).map((node) => node.id),
    annotations: (document.annotations ?? []).filter((item) => inside(item.id)).map((item) => item.id), edge: null,
  };
}

/** Items taken out of a graph, to be put back in it or in another. */
export type Clip = Pick<GraphDocument, "nodes" | "edges"> & { annotations: GraphAnnotation[] };

/** The selection (zones with their contents) and the wires inside it, or null when nothing is selected. */
export function copyItems(document: GraphDocument, selection: Selection): Clip | null {
  const all = withZoneContents(document, selection);
  const ids = new Set([...all.nodes, ...all.annotations]);
  return ids.size ? structuredClone({
    nodes: document.nodes.filter((node) => ids.has(node.id)),
    edges: document.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to)),
    annotations: (document.annotations ?? []).filter((item) => ids.has(item.id)),
  }) : null;
}

/** Adds copied items under new ids, moved by `offset`, and selects them. */
export function pasteItems(document: GraphDocument, clip: Clip, offset: Point): { document: GraphDocument; selection: Selection } {
  const ids = new Map([...clip.nodes.map((node) => [node.id, newId("n")] as const), ...clip.annotations.map((item) => [item.id, newId("a")] as const)]);
  const copy = <T extends { id: string; x: number; y: number }>(items: T[]) => items
    .map((item) => ({ ...structuredClone(item), id: ids.get(item.id)!, x: item.x + offset.x, y: item.y + offset.y }));
  const nodes = copy(clip.nodes);
  const annotations = copy(clip.annotations);
  const edges = clip.edges.map((edge) => ({ ...edge, id: newId("w"), from: ids.get(edge.from)!, to: ids.get(edge.to)! }));
  return {
    document: { ...document, nodes: [...document.nodes, ...nodes], edges: [...document.edges, ...edges],
      ...(annotations.length ? { annotations: [...(document.annotations ?? []), ...annotations] } : {}) },
    selection: { nodes: nodes.map((node) => node.id), annotations: annotations.map((item) => item.id), edge: null },
  };
}

/** How far a copy lands from its original, both ways. */
export const COPY_OFFSET = 32;

/** Copies the selection in place, slightly lower. */
export function duplicateItems(document: GraphDocument, selection: Selection): { document: GraphDocument; selection: Selection } {
  const clip = copyItems(document, selection);
  return clip ? pasteItems(document, clip, { x: COPY_OFFSET, y: COPY_OFFSET }) : { document, selection: emptySelection };
}
