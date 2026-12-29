/**
 * Diagram notes: blocks (UML classes, ideas, decisions, sticky notes…) joined by links, stored as JSON in the note.
 * Everything here is plain data and geometry, so it is shared by the editor, the note list and the tests.
 */

export type DiagramShape = 'box' | 'rounded' | 'ellipse' | 'diamond' | 'class' | 'sticky' | 'text';
export type DiagramColor = 'neutral' | 'yellow' | 'blue' | 'green' | 'red' | 'violet';
/** `line`: association. `arrow`: directed. `dashed`: dependency. `inherit`: generalisation. `compose`: composition. */
export type EdgeStyle = 'line' | 'arrow' | 'dashed' | 'inherit' | 'compose';

export type DiagramNode = {
  id: string;
  shape: DiagramShape;
  color: DiagramColor;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Multi-line text. In a class, the first line is its name and a `---` line separates sections. */
  text: string;
};
export type DiagramEdge = { id: string; from: string; to: string; style: EdgeStyle; label: string };
export type Diagram = { version: 1; title: string; nodes: DiagramNode[]; edges: DiagramEdge[] };

export const SHAPES: Array<{ value: DiagramShape; label: string; width: number; height: number; text: string }> = [
  { value: 'box', label: 'Box', width: 160, height: 64, text: 'Idea' },
  { value: 'rounded', label: 'Step', width: 160, height: 64, text: 'Step' },
  { value: 'ellipse', label: 'Ellipse', width: 160, height: 80, text: 'Topic' },
  { value: 'diamond', label: 'Decision', width: 160, height: 104, text: 'Decision?' },
  { value: 'class', label: 'UML class', width: 200, height: 136, text: 'ClassName\n---\n+ attribute: Type\n---\n+ method(): void' },
  { value: 'sticky', label: 'Sticky note', width: 168, height: 144, text: 'Note' },
  { value: 'text', label: 'Text', width: 160, height: 40, text: 'Text' },
];
export const shapeInfo = (shape: DiagramShape) => SHAPES.find((item) => item.value === shape) ?? SHAPES[0];

export const EDGE_STYLES: Array<{ value: EdgeStyle; label: string }> = [
  { value: 'arrow', label: 'Arrow' },
  { value: 'line', label: 'Association' },
  { value: 'dashed', label: 'Dependency' },
  { value: 'inherit', label: 'Inheritance' },
  { value: 'compose', label: 'Composition' },
];

/** Tailwind classes for blocks drawn with CSS, and the matching RGBA for shapes drawn in SVG. */
export const COLORS: Record<DiagramColor, { label: string; swatch: string; block: string; fill: string; stroke: string }> = {
  neutral: { label: 'Neutral', swatch: 'bg-zinc-400', block: 'border-white/25 bg-zinc-900', fill: 'rgba(24,24,27,0.95)', stroke: 'rgba(255,255,255,0.3)' },
  yellow: { label: 'Yellow', swatch: 'bg-yellow-400', block: 'border-yellow-400/50 bg-yellow-950', fill: 'rgba(66,32,6,0.95)', stroke: 'rgba(250,204,21,0.6)' },
  blue: { label: 'Blue', swatch: 'bg-sky-400', block: 'border-sky-400/50 bg-sky-950', fill: 'rgba(8,47,73,0.95)', stroke: 'rgba(56,189,248,0.6)' },
  green: { label: 'Green', swatch: 'bg-emerald-400', block: 'border-emerald-400/50 bg-emerald-950', fill: 'rgba(2,44,34,0.95)', stroke: 'rgba(52,211,153,0.6)' },
  red: { label: 'Red', swatch: 'bg-rose-400', block: 'border-rose-400/50 bg-rose-950', fill: 'rgba(76,5,25,0.95)', stroke: 'rgba(251,113,133,0.6)' },
  violet: { label: 'Violet', swatch: 'bg-violet-400', block: 'border-violet-400/50 bg-violet-950', fill: 'rgba(46,16,101,0.95)', stroke: 'rgba(167,139,250,0.6)' },
};

export const GRID = 8;
export const MIN_SIZE = { width: 48, height: 32 };
export const snap = (value: number): number => Math.round(value / GRID) * GRID;

export const emptyDiagram = (): Diagram => ({ version: 1, title: '', nodes: [], edges: [] });

const SHAPE_SET = new Set<string>(SHAPES.map((shape) => shape.value));
const COLOR_SET = new Set<string>(Object.keys(COLORS));
const STYLE_SET = new Set<string>(EDGE_STYLES.map((style) => style.value));
const finite = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** Reads a stored diagram, repairing what it can: unknown values fall back to defaults, dangling links are dropped. */
export function parseDiagram(body: string): Diagram {
  if (!body.trim()) return emptyDiagram();
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return emptyDiagram(); }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyDiagram();
  const value = raw as Record<string, unknown>;
  const ids = new Set<string>();
  const nodes: DiagramNode[] = (Array.isArray(value.nodes) ? value.nodes : []).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const node = item as Record<string, unknown>;
    if (typeof node.id !== 'string' || !node.id || ids.has(node.id)) return [];
    ids.add(node.id);
    const shape = SHAPE_SET.has(node.shape as string) ? node.shape as DiagramShape : 'box';
    const info = shapeInfo(shape);
    return [{
      id: node.id, shape, color: COLOR_SET.has(node.color as string) ? node.color as DiagramColor : (shape === 'sticky' ? 'yellow' : 'neutral'),
      x: finite(node.x, 0), y: finite(node.y, 0),
      width: Math.max(MIN_SIZE.width, finite(node.width, info.width)), height: Math.max(MIN_SIZE.height, finite(node.height, info.height)),
      text: typeof node.text === 'string' ? node.text : '',
    }];
  });
  const edgeIds = new Set<string>();
  const edges: DiagramEdge[] = (Array.isArray(value.edges) ? value.edges : []).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const edge = item as Record<string, unknown>;
    if (typeof edge.id !== 'string' || edgeIds.has(edge.id) || typeof edge.from !== 'string' || typeof edge.to !== 'string'
      || !ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to) return [];
    edgeIds.add(edge.id);
    return [{ id: edge.id, from: edge.from, to: edge.to, style: STYLE_SET.has(edge.style as string) ? edge.style as EdgeStyle : 'arrow',
      label: typeof edge.label === 'string' ? edge.label : '' }];
  });
  return { version: 1, title: typeof value.title === 'string' ? value.title : '', nodes, edges };
}

export const serializeDiagram = (diagram: Diagram): string => JSON.stringify(diagram);

/** Title and preview of a diagram note for the note list. */
export function describeDiagram(diagram: Diagram): { title: string; preview: string } {
  const blocks = diagram.nodes.length;
  const links = diagram.edges.length;
  const names = diagram.nodes.map((node) => node.text.split('\n')[0].trim()).filter(Boolean).slice(0, 6).join(', ');
  const counts = `${blocks} block${blocks === 1 ? '' : 's'} · ${links} link${links === 1 ? '' : 's'}`;
  return { title: diagram.title.trim() || 'New diagram', preview: names ? `${counts} — ${names}` : counts };
}

/** Text searched for in a diagram: its title, block texts and link labels. */
export const diagramSearchText = (diagram: Diagram): string =>
  [diagram.title, ...diagram.nodes.map((node) => node.text), ...diagram.edges.map((edge) => edge.label)].join('\n');

let counter = 0;
export const newId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${(counter += 1).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function createNode(shape: DiagramShape, centerX: number, centerY: number, color?: DiagramColor): DiagramNode {
  const info = shapeInfo(shape);
  return {
    id: newId('n'), shape, color: color ?? (shape === 'sticky' ? 'yellow' : 'neutral'),
    x: snap(centerX - info.width / 2), y: snap(centerY - info.height / 2), width: info.width, height: info.height, text: info.text,
  };
}

// ── Geometry ────────────────────────────────────────────────────────────────

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

const center = (node: Rect): Point => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 });

/** Where the line from the block's centre towards `toward` leaves its outline (ellipse, diamond or rectangle). */
export function boundaryPoint(node: Rect & { shape?: DiagramShape }, toward: Point): Point {
  const c = center(node);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (!dx && !dy) return c;
  const hw = node.width / 2;
  const hh = node.height / 2;
  let t: number;
  if (node.shape === 'ellipse') t = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
  else if (node.shape === 'diamond') t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: c.x + dx * t, y: c.y + dy * t };
}

/** End points of a link between two blocks, on their outlines. */
export function edgeEnds(from: DiagramNode, to: DiagramNode): { start: Point; end: Point; mid: Point } {
  const start = boundaryPoint(from, center(to));
  const end = boundaryPoint(to, center(from));
  return { start, end, mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 } };
}

export function boundsOf(nodes: Rect[]): Rect | null {
  if (!nodes.length) return null;
  const left = Math.min(...nodes.map((node) => node.x));
  const top = Math.min(...nodes.map((node) => node.y));
  const right = Math.max(...nodes.map((node) => node.x + node.width));
  const bottom = Math.max(...nodes.map((node) => node.y + node.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export const intersects = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

export type Alignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** Lines up the given blocks on the edge or centre of their common bounds. */
export function alignNodes(nodes: DiagramNode[], ids: Set<string>, alignment: Alignment): DiagramNode[] {
  const bounds = boundsOf(nodes.filter((node) => ids.has(node.id)));
  if (!bounds) return nodes;
  return nodes.map((node) => {
    if (!ids.has(node.id)) return node;
    switch (alignment) {
      case 'left': return { ...node, x: bounds.x };
      case 'center': return { ...node, x: snap(bounds.x + bounds.width / 2 - node.width / 2) };
      case 'right': return { ...node, x: bounds.x + bounds.width - node.width };
      case 'top': return { ...node, y: bounds.y };
      case 'middle': return { ...node, y: snap(bounds.y + bounds.height / 2 - node.height / 2) };
      case 'bottom': return { ...node, y: bounds.y + bounds.height - node.height };
    }
  });
}

/** Copies blocks and the links between them, with new ids, shifted by `offset`. */
export function cloneSelection(nodes: DiagramNode[], edges: DiagramEdge[], offset: number): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const ids = new Map(nodes.map((node) => [node.id, newId('n')]));
  return {
    nodes: nodes.map((node) => ({ ...node, id: ids.get(node.id)!, x: node.x + offset, y: node.y + offset })),
    edges: edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to))
      .map((edge) => ({ ...edge, id: newId('e'), from: ids.get(edge.from)!, to: ids.get(edge.to)! })),
  };
}
