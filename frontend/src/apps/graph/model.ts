import type {
  Binding, GraphCatalog, GraphDocument, GraphEdge, GraphNode, NodeCategory, NodeDefinition, NodeResult, PinType, Row, SchemaId,
} from "../../api/graphs";

// ── Layout (pins sit at fixed offsets so wires can be drawn without measuring the DOM) ─────────
export const NODE_WIDTH = 248;
export const HEADER_HEIGHT = 34;
export const PIN_ROW = 24;
export const PIN_TOP = 8;
/** Divides PIN_ROW, so any two pins can face each other; expanded nodes are a whole number of steps high. */
export const GRID = 8;

export const snap = (value: number) => Math.round(value / GRID) * GRID;

/** Gap between a side's pins in headers-only mode, where they gather on the header's edges. */
export const COMPACT_PIN_GAP = 11;
/** Height a node is assumed to take, for framing and box selection. */
export const nodeExtent = (compact: boolean) => compact ? HEADER_HEIGHT : 120;

/** Offset of a pin from the top of its node: on its row, or on the header's edge in headers-only mode. */
export function pinOffset(index: number, count: number, compact: boolean) {
  return compact ? HEADER_HEIGHT / 2 + (index - (count - 1) / 2) * COMPACT_PIN_GAP : HEADER_HEIGHT + PIN_TOP + index * PIN_ROW + PIN_ROW / 2;
}

export function pinPosition(node: GraphNode, definition: NodeDefinition, pin: string, direction: "in" | "out", compact = false) {
  const pins = direction === "in" ? definition.inputs : definition.outputs;
  const index = Math.max(0, pins.findIndex((item) => item.id === pin));
  return { x: node.x + (direction === "in" ? 0 : NODE_WIDTH), y: node.y + pinOffset(index, pins.length, compact) };
}

/**
 * The vertical move closest to `dy` that makes a wire between the moving nodes and the others straight,
 * or null when none is within `reach`. Nodes placed off the grid (by the automatic layout) line up too.
 */
export function straightenStep(document: GraphDocument, definitions: Definitions, moving: string[], dy: number, reach: number, compact = false): number | null {
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  const picked = new Set(moving);
  let best: number | null = null;
  for (const edge of document.edges) {
    if (picked.has(edge.from) === picked.has(edge.to)) continue;
    const [from, to] = [nodes.get(edge.from), nodes.get(edge.to)];
    const [fromDefinition, toDefinition] = [from && definitions.get(from.kind), to && definitions.get(to.kind)];
    if (!from || !to || !fromDefinition || !toDefinition) continue;
    const gap = pinPosition(to, toDefinition, edge.toPin, "in", compact).y - pinPosition(from, fromDefinition, edge.fromPin, "out", compact).y;
    const step = picked.has(edge.from) ? gap : -gap;
    if (Math.abs(step - dy) <= reach && (best === null || Math.abs(step - dy) < Math.abs(best - dy))) best = step;
  }
  return best === null ? null : Math.round(best);
}

export function wirePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(48, Math.abs(x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

// ── Look ────────────────────────────────────────────────────────────────────────
export const pinColors: Record<PinType, { fill: string; label: string }> = {
  // Same palette as the apps the values belong to (see nodeThemes).
  database: { fill: "bg-cyan-400", label: "Connection" },
  shopify: { fill: "bg-lime-400", label: "Shopify store" },
  prestashop: { fill: "bg-cyan-300", label: "PrestaShop store" },
  folder: { fill: "bg-blue-500", label: "Folder" },
  table: { fill: "bg-gray-300", label: "Rows" },
  files: { fill: "bg-blue-300", label: "Files" },
  contacts: { fill: "bg-amber-600", label: "Contacts" },
  events: { fill: "bg-red-500", label: "Events" },
  locations: { fill: "bg-emerald-400", label: "Locations" },
  orbits: { fill: "bg-violet-400", label: "Orbits" },
  layers: { fill: "bg-sky-300", label: "Globe layer" },
  orders: { fill: "bg-pink-400", label: "Orders" },
  products: { fill: "bg-fuchsia-400", label: "Products" },
  tracks: { fill: "bg-teal-300", label: "Moving objects" },
  trajectories: { fill: "bg-orange-300", label: "Trajectories" },
  api: { fill: "bg-orange-400", label: "REST API" },
  mailaccount: { fill: "bg-sky-400", label: "Mail account" },
  mails: { fill: "bg-sky-500", label: "Mail messages" },
  tasks: { fill: "bg-orange-500", label: "Tasks" },
};

export const categoryStyles: Record<NodeCategory, { label: string; header: string; accent: string }> = {
  trigger: { label: "Triggers", header: "from-orange-600/70 to-orange-900/40", accent: "text-orange-300" },
  flow: { label: "Loops", header: "from-indigo-600/70 to-indigo-900/40", accent: "text-indigo-300" },
  action: { label: "Actions", header: "from-yellow-600/70 to-yellow-900/40", accent: "text-yellow-300" },
  input: { label: "App inputs", header: "from-teal-600/70 to-teal-900/40", accent: "text-teal-300" },
  source: { label: "Sources", header: "from-emerald-600/70 to-emerald-900/40", accent: "text-emerald-300" },
  query: { label: "Queries", header: "from-sky-600/70 to-sky-900/40", accent: "text-sky-300" },
  transform: { label: "Transforms", header: "from-violet-600/70 to-violet-900/40", accent: "text-violet-300" },
  bind: { label: "Bindings", header: "from-amber-600/70 to-amber-900/40", accent: "text-amber-300" },
  output: { label: "Outputs", header: "from-rose-600/70 to-rose-900/40", accent: "text-rose-300" },
};

/**
 * Colour of the app a node's data comes from or goes to (Database cyan, Files blue, Sources orange,
 * Contacts brown, Planning red; generic steps Graph violet): tints graphs and templates by what they produce.
 * Nodes themselves keep their category colour.
 */
export type NodeTheme = { app: string; header: string; accent: string; tile: string };
const nodeThemes = {
  database: { app: "Database", header: "from-cyan-600/75 to-cyan-900/40", accent: "text-cyan-300", tile: "border-cyan-500/30 bg-cyan-500/15 text-cyan-300" },
  files: { app: "Files", header: "from-blue-600/75 to-blue-900/40", accent: "text-blue-400", tile: "border-blue-500/30 bg-blue-500/15 text-blue-300" },
  sources: { app: "Sources", header: "from-orange-600/75 to-orange-900/40", accent: "text-orange-400", tile: "border-orange-500/30 bg-orange-500/15 text-orange-300" },
  contacts: { app: "Contacts", header: "from-amber-700/80 to-amber-950/50", accent: "text-amber-500", tile: "border-amber-700/40 bg-amber-800/25 text-amber-400" },
  calendar: { app: "Planning", header: "from-red-600/75 to-red-900/40", accent: "text-red-400", tile: "border-red-500/30 bg-red-500/15 text-red-300" },
  graph: { app: "Graph", header: "from-violet-600/70 to-violet-900/40", accent: "text-violet-300", tile: "border-violet-500/30 bg-violet-500/15 text-violet-200" },
  prestashop: { app: "PrestaShop", header: "from-cyan-500/75 to-sky-900/40", accent: "text-cyan-200", tile: "border-cyan-400/30 bg-cyan-400/15 text-cyan-200" },
  shopify: { app: "Shopify", header: "from-lime-600/75 to-lime-900/40", accent: "text-lime-300", tile: "border-lime-500/30 bg-lime-500/15 text-lime-300" },
  orders: { app: "Orders", header: "from-pink-600/75 to-pink-900/40", accent: "text-pink-300", tile: "border-pink-500/30 bg-pink-500/15 text-pink-300" },
  globe: { app: "Globe", header: "from-emerald-600/75 to-emerald-900/40", accent: "text-emerald-300", tile: "border-emerald-500/30 bg-emerald-500/15 text-emerald-300" },
  mail: { app: "Mail", header: "from-sky-600/75 to-sky-900/40", accent: "text-sky-300", tile: "border-sky-500/30 bg-sky-500/15 text-sky-300" },
  copilot: { app: "Copilot", header: "from-purple-600/75 to-purple-900/40", accent: "text-purple-300", tile: "border-purple-500/30 bg-purple-500/15 text-purple-200" },
  notes: { app: "Notes", header: "from-yellow-600/75 to-yellow-900/40", accent: "text-yellow-300", tile: "border-yellow-500/30 bg-yellow-500/15 text-yellow-200" },
  tasks: { app: "Tasks", header: "from-orange-600/75 to-orange-900/40", accent: "text-orange-300", tile: "border-orange-500/30 bg-orange-500/15 text-orange-200" },
} satisfies Record<string, NodeTheme>;
const nodeApps: Record<string, keyof typeof nodeThemes> = {
  "source.database": "database", "query.sql": "database", "query.table": "database",
  "source.folder": "files", "files.list": "files", "files.match": "files", "files.photo": "files", "bind.file": "files", "output.files": "files",
  "files.write": "files", "files.move": "files", "files.copy": "files", "files.delete": "files",
  "agent.prompt": "copilot", "notes.create": "notes", "contacts.create": "contacts",
  "calendar.events": "calendar", "calendar.create": "calendar", "calendar.update": "calendar", "calendar.delete": "calendar",
  "mail.reply": "mail", "mail.send": "mail", "mail.mark": "mail",
  "source.csv": "sources", "source.api": "sources", "api.request": "sources",
  "input.search": "globe", "input.details": "globe", "output.details": "globe", "bind.track": "globe", "output.tracks": "globe",
  "bind.trajectory": "globe", "trajectories.model": "globe", "output.trajectories": "globe",
  "source.http": "globe", "source.remote-file": "globe", "transform.parse-json": "graph", "transform.parse-csv": "graph", "transform.date": "graph", "transform.key": "graph",
  "bind.contact": "contacts", "contacts.link": "contacts", "output.contacts": "contacts",
  "bind.event": "calendar", "output.events": "calendar",
  "bind.location": "globe", "locations.timeline": "globe", "output.locations": "globe", "bind.orbit": "globe", "orbits.model": "globe", "output.orbits": "globe", "bind.layer": "globe", "output.layers": "globe",
  "bind.order": "orders", "output.orders": "orders",
  "source.mail": "mail", "mail.messages": "mail", "bind.mail": "mail", "output.mail": "mail",
  "source.prestashop": "prestashop", "prestashop.orders": "prestashop", "prestashop.customers": "prestashop", "prestashop.products": "prestashop",
  "source.shopify": "shopify", "shopify.orders": "shopify", "shopify.customers": "shopify", "shopify.products": "shopify", "shopify.graphql": "shopify",
};
export const nodeTheme = (kind: string): NodeTheme => nodeThemes[nodeApps[kind] ?? (kind.startsWith("tasks.") || kind === "output.tasks" ? "tasks" : "graph")];
export const categoryOrder: NodeCategory[] = ["trigger", "flow", "action", "input", "source", "query", "transform", "bind", "output"];

// ── Types along wires ───────────────────────────────────────────────────────────
const ROW_TYPES: PinType[] = ["table", "files", "contacts", "events", "locations", "orbits", "tracks", "trajectories", "layers", "orders", "products", "mails", "tasks"];
/**
 * SPARQL of the Ships template. An API request replaces {column}, so no other pair of braces may hold plain text only.
 * The destination typed by a crew, "FI HEL>EE TLL" or "SENRK", gives the code after its last separator.
 */
const SHIP_PHOTO = 'SELECT ?file WHERE { { ?ship wdt:P458 "{imo}" } UNION { ?ship wdt:P587 "{mmsi}" } ?ship wdt:P18 ?image. BIND(wikibase:decodeUri(REPLACE(STR(?image), "^.*/", "")) AS ?file) } LIMIT 1';
const PORT_BY_CODE = 'SELECT ?name ?latitude ?longitude WHERE { BIND(REPLACE(REPLACE(UCASE("{destination}"), "^.*[>/-]", ""), "[^A-Z0-9]", "") AS ?code) ?port wdt:P1937 ?code; rdfs:label ?name; p:P625/psv:P625 ?at. ?at wikibase:geoLatitude ?latitude; wikibase:geoLongitude ?longitude. FILTER(LANG(?name) = "en") } LIMIT 1';

/** A new graph's API nodes: the API of Sources each suggests, or the only one there is. */
export function chooseApis(document: GraphDocument, apis: { id: string; baseUrl: string }[]): GraphDocument {
  return { ...document, nodes: document.nodes.map((node) => {
    if (node.kind !== "source.api" || node.config.connectionId) return node;
    const { suggest, ...config } = node.config;
    const found = typeof suggest === "string" ? apis.find((api) => api.baseUrl.toLowerCase().includes(suggest)) : apis.length === 1 ? apis[0] : undefined;
    return { ...node, config: found ? { ...config, connectionId: found.id } : config };
  }) };
}
export const pinAccepts = (to: PinType, from: PinType) => to === from || (to === "table" && ROW_TYPES.includes(from));

export type Definitions = Map<string, NodeDefinition>;
export const definitionsOf = (catalog: GraphCatalog): Definitions => new Map(catalog.nodes.map((node) => [node.kind, node]));

/** Concrete type of an output pin; `inherit` outputs follow whatever reaches the node's rows input. */
export function outputPinType(document: GraphDocument, definitions: Definitions, nodeId: string, pin: string, seen = new Set<string>()): PinType {
  const node = document.nodes.find((item) => item.id === nodeId);
  const definition = node && definitions.get(node.kind);
  const declared = definition?.outputs.find((output) => output.id === pin)?.type ?? "table";
  if (declared !== "inherit") return declared;
  if (seen.has(nodeId)) return "table";
  seen.add(nodeId);
  const edge = document.edges.find((item) => item.to === nodeId && item.toPin === "rows");
  return edge ? outputPinType(document, definitions, edge.from, edge.fromPin, seen) : "table";
}

/** Would wiring `from` into `to` create a loop? */
export function createsCycle(document: GraphDocument, from: string, to: string): boolean {
  const stack = [to];
  const seen = new Set<string>();
  while (stack.length) {
    const current = stack.pop()!;
    if (current === from) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of document.edges) if (edge.from === current) stack.push(edge.to);
  }
  return false;
}

export function connect(document: GraphDocument, edge: Omit<GraphEdge, "id">): GraphDocument {
  const edges = document.edges.filter((item) => !(item.to === edge.to && item.toPin === edge.toPin));
  return { ...document, edges: [...edges, { ...edge, id: newId("w") }] };
}

export const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 10)}`;

export function newNode(definition: NodeDefinition, x: number, y: number): GraphNode {
  const config: Record<string, unknown> = {};
  for (const field of definition.fields) if (field.default !== undefined) config[field.key] = field.default;
  return { id: newId("n"), kind: definition.kind, x: snap(x), y: snap(y), config };
}

/** Upstream columns available to a node's input, from the last run. */
export function upstreamColumns(document: GraphDocument, nodeId: string, pin: string, columnsByNode: Record<string, string[] | undefined>): string[] {
  const edge = document.edges.find((item) => item.to === nodeId && item.toPin === pin);
  return edge ? columnsByNode[edge.from] ?? [] : [];
}

/** Changes that affect results (positions don't), used to decide when to re-run. */
export const logicSignature = (document: GraphDocument) => JSON.stringify([
  document.nodes.map((node) => [node.id, node.kind, node.label, node.config]),
  document.edges.map((edge) => [edge.from, edge.fromPin, edge.to, edge.toPin]),
]);

// ── Run state of the wires ─────────────────────────────────────────────────────

export type WireState = "idle" | "running" | "ok" | "blocked";
/** Wires tell where a run is; the type of data is in the tooltips. Colour is kept for the outcome: green passed, red blocked. */
export const wireStyles: Record<WireState, { stroke: string; opacity: number; label: string }> = {
  idle: { stroke: "#f3f4f6", opacity: 0.45, label: "Not run" },
  running: { stroke: "#ffffff", opacity: 1, label: "Running" },
  ok: { stroke: "#34d399", opacity: 0.9, label: "Passed" },
  blocked: { stroke: "#f43f5e", opacity: 1, label: "Blocked" },
};

/** `running`: the node the wire feeds is running now. A wire passed once the node it feeds has used its data. */
export function wireState(from: NodeResult | undefined, to: NodeResult | undefined, running: boolean): WireState {
  if (running) return "running";
  if (from?.status === "error" || to?.status === "error") return "blocked";
  return from?.status === "ok" && to?.status === "ok" ? "ok" : "idle";
}

/** Nodes whose last result no longer holds: their settings or inputs changed since `ran`, or those of a node before them. */
export function staleNodes(document: GraphDocument, ran: GraphDocument | null): Set<string> {
  if (document === ran) return new Set();
  const signatures = (graph: GraphDocument | null) => new Map((graph?.nodes ?? []).map((node) => [node.id, JSON.stringify([node.kind, node.config,
    graph!.edges.filter((edge) => edge.to === node.id).map((edge) => `${edge.toPin}<${edge.from}:${edge.fromPin}`).sort()])]));
  const before = signatures(ran);
  const stale = new Set([...signatures(document)].filter(([id, signature]) => before.get(id) !== signature).map(([id]) => id));
  // A Set visits what is added while it is being read: this walks down to the last node.
  for (const id of stale) for (const edge of document.edges) if (edge.from === id) stale.add(edge.to);
  return stale;
}

/** The pin of `definition` a wire dragged from `pending` would plug into, if any. */
export function compatiblePin(definition: NodeDefinition, pending: { direction: "in" | "out"; type: PinType }): string | undefined {
  if (pending.direction === "out") return definition.inputs.find((input) => pinAccepts(input.type, pending.type))?.id;
  return definition.outputs.find((output) => output.type === "inherit"
    ? ROW_TYPES.includes(pending.type)
    : pinAccepts(pending.type, output.type))?.id;
}

/**
 * Nodes that fit between two pins that do not match: a table into an Orders input goes through "Bind → Order", a database
 * into rows through a query. Events and tasks to act on must exist in their app: a created one qualifies, a bound one does not.
 */
export function adapters(definitions: Definitions, from: PinType, to: PinType, targetKind: string): NodeDefinition[] {
  const existing = targetKind.startsWith("calendar.") || targetKind.startsWith("tasks.");
  return [...definitions.values()].filter((definition) => {
    if (existing ? definition.kind !== "tasks.create" && definition.kind !== "calendar.create"
      : definition.category !== "bind" && definition.category !== "query") return false;
    const input = definition.inputs.find((item) => pinAccepts(item.type, from));
    return !!input && definition.inputs.every((item) => item === input || item.optional)
      && definition.outputs.some((output) => output.type !== "inherit" && pinAccepts(to, output.type));
  });
}

/** Puts a node on the way from one pin to another, moving what comes after it when there is no room. */
export function insertBetween(document: GraphDocument, definition: NodeDefinition, from: { node: string; pin: string; type: PinType }, to: { node: string; pin: string; type: PinType }): { document: GraphDocument; node: GraphNode } | null {
  const [source, target] = [document.nodes.find((node) => node.id === from.node), document.nodes.find((node) => node.id === to.node)];
  const input = definition.inputs.find((item) => pinAccepts(item.type, from.type));
  const output = definition.outputs.find((item) => item.type === to.type) ?? definition.outputs.find((item) => item.type !== "inherit" && pinAccepts(to.type, item.type));
  if (!source || !target || !input || !output) return null;
  const gap = 72;
  const shift = Math.max(0, snap(source.x + 2 * (NODE_WIDTH + gap) - target.x));
  const after = new Set([target.id]);
  // A Set visits what is added while it is being read.
  for (const id of after) for (const edge of document.edges) if (edge.from === id) after.add(edge.to);
  const nodes = shift ? document.nodes.map((node) => after.has(node.id) ? { ...node, x: node.x + shift } : node) : document.nodes;
  const node = newNode(definition, (source.x + target.x + shift) / 2, (source.y + target.y) / 2);
  const added = { ...document, nodes: [...nodes, node] };
  return { node, document: connect(connect(added, { from: from.node, fromPin: from.pin, to: node.id, toPin: input.id }), { from: node.id, fromPin: output.id, to: to.node, toPin: to.pin }) };
}

/** The nodes "Run for real" acts with: those that write, send or ask an agent, but for what follows a Tasks trigger. */
export function realActions(document: GraphDocument, definitions: Definitions): GraphNode[] {
  const driven = new Set(document.nodes.filter((node) => node.kind.startsWith("tasks.on-")).map((node) => node.id));
  for (const id of driven) for (const edge of document.edges) if (edge.from === id) driven.add(edge.to);
  return document.nodes.filter((node) => definitions.get(node.kind)?.category === "action" && !driven.has(node.id));
}

/** Last pointer position over the canvas, so keyboard shortcuts can add nodes under the cursor. */
export const canvasPointer = { x: 0, y: 0 };

// ── Bindings ────────────────────────────────────────────────────────────────────
export function automaticColumn(aliases: string[], key: string, columns: string[]): string | undefined {
  const normalized = new Map(columns.map((column) => [column.toLowerCase().replace(/[\s.-]+/g, "_"), column]));
  for (const alias of [key.toLowerCase(), ...aliases]) {
    const match = normalized.get(alias);
    if (match) return match;
  }
  return undefined;
}

export function readBinding(value: unknown): Binding | undefined {
  if (!value || typeof value !== "object") return undefined;
  return value as Binding;
}

export const bindingSchema = (kind: string): SchemaId | undefined =>
  kind === "bind.contact" ? "contact" : kind === "bind.event" ? "event" : kind === "bind.file" ? "file" : kind === "bind.location" ? "location" : kind === "bind.orbit" ? "orbit" : kind === "bind.track" ? "track" : kind === "bind.order" ? "order" : kind === "bind.mail" ? "mail" : kind === "output.tasks" ? "task" : undefined;

// ── Values ──────────────────────────────────────────────────────────────────────
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.map(cellText).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function toCsv(columns: string[], rows: Row[]): string {
  const escape = (value: string) => /[",\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  return [columns.map(escape).join(","), ...rows.map((row) => columns.map((column) => escape(cellText(row[column]))).join(","))].join("\n");
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

// ── History (undo / redo) ───────────────────────────────────────────────────────
export type History = { past: GraphDocument[]; present: GraphDocument; future: GraphDocument[]; coalesceKey?: string; coalesceAt?: number };
const HISTORY_LIMIT = 100;

/** Records a change; edits sharing `coalesceKey` within a second (typing in a field) merge into one undo step. */
export function record(history: History, next: GraphDocument, coalesceKey?: string): History {
  if (next === history.present) return history;
  const now = Date.now();
  if (coalesceKey && history.coalesceKey === coalesceKey && now - (history.coalesceAt ?? 0) < 1000) {
    return { ...history, present: next, future: [], coalesceAt: now };
  }
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [], coalesceKey, coalesceAt: now };
}
export const undo = (history: History): History => history.past.length
  ? { past: history.past.slice(0, -1), present: history.past[history.past.length - 1], future: [history.present, ...history.future] }
  : history;
export const redo = (history: History): History => history.future.length
  ? { past: [...history.past, history.present], present: history.future[0], future: history.future.slice(1) }
  : history;

// ── Templates ───────────────────────────────────────────────────────────────────
export type TemplateCategory = "blank" | "commerce" | "contacts" | "mail" | "planning" | "tasks" | "files" | "data";
export type Template = { id: string; name: string; category: TemplateCategory; description: string; build: () => GraphDocument };

/** Columns of the New graph dialog, in order; "blank" (Empty graph) is pinned apart, above them. */
export const templateCategories: { id: Exclude<TemplateCategory, "blank">; label: string }[] = [
  { id: "commerce", label: "Commerce" },
  { id: "contacts", label: "Contacts" },
  { id: "mail", label: "Mail" },
  { id: "planning", label: "Planning" },
  { id: "tasks", label: "Tasks" },
  { id: "files", label: "Files" },
  { id: "data", label: "Data & APIs" },
];

export type TemplateFilter = "all" | (typeof templateCategories)[number]["id"];

/** The template category matching what a graph produces, so one filter serves graphs and templates. */
const outputCategories: Record<string, TemplateFilter> = {
  contacts: "contacts", events: "planning", tasks: "tasks", orders: "commerce", mail: "mail", files: "files", locations: "data", orbits: "data", tracks: "data", trajectories: "data", layers: "data", details: "data", table: "data",
};
export const inCategory = (filter: TemplateFilter, outputs: string[]) => filter === "all" || outputs.some((output) => outputCategories[output] === filter);

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
/** Matches when every word of the query appears somewhere in the texts, whatever the case and accents. */
export function textMatcher(query: string): (...texts: string[]) => boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return (...texts) => { const text = fold(texts.join(" ")); return words.every((word) => text.includes(word)); };
}

const at = (id: string, kind: string, column: number, row: number, config: Record<string, unknown> = {}): GraphNode =>
  ({ id, kind, x: column * 320, y: row * 176, config });
const wire = (from: string, fromPin: string, to: string, toPin: string): GraphEdge => ({ id: `w-${from}-${to}-${toPin}`, from, fromPin, to, toPin });

/**
 * NOAA's global forecast model (GFS), served without a key by the ERDDAP of PacIOOS (University of Hawaii). The times
 * are counted back from the end of the forecast (every 3 hours): one every 6 hours, from some hours ago to about 5 days ahead.
 * `stride` keeps one point out of so many of the half-degree grid.
 */
const gfsRequest = (variables: string[], stride: number) => {
  const query = variables.map((name) => `${name}[last-64:2:last-24][0:${stride}:360][0:${stride}:719]`).join(",");
  return at("request", "source.http", 0, 0, {
    url: `https://pae-paha.pacioos.hawaii.edu/erddap/griddap/ncep_global.csvp?${query.replace(/\[/g, "%5B").replace(/\]/g, "%5D")}`,
    // The server reads its archive on each request: up to a minute or so. The model runs every 6 hours.
    method: "GET", headers: "", timeout: 120000, cacheTtl: 21600, expectStatus: "200", expectFormat: "csv", expectColumns: "", lazy: true,
  });
};
const layerWires = [wire("request", "rows", "csv", "rows"), wire("csv", "rows", "bind", "rows"), wire("bind", "layers", "out", "layers")];
const column = (name: string) => ({ mode: "column", column: name });
const gfsPlace = { latitude: column("latitude (degrees_north)"), longitude: column("longitude (degrees_east)"), time: column("time (UTC)") };

export const templates: Template[] = [
  {
    id: "globe-rain", name: "Rain forecast → Globe", category: "data",
    description: "NOAA's global forecast (GFS, no key) → rainfall rate every 6 hours, from some hours ago to 5 days ahead → a blue heat map on Globe, moved by its timeline.",
    build: () => ({
      nodes: [
        gfsRequest(["pratesfc"], 4),
        at("csv", "transform.parse-csv", 1, 0, { column: "body", convertNumbers: true, allowMore: true }),
        // kg/m²/s is mm/s: ×3600 gives mm/h.
        at("bind", "bind.layer", 2, 0, { multiply: 3600, bindings: { ...gfsPlace, value: column("pratesfc (kg m-2 s-1)") } }),
        at("out", "output.layers", 3, 0, { display: "heatmap", gradient: "blue", min: 0.1, max: 4, fade: true, unit: "mm/h", opacity: 90 }),
      ],
      edges: layerWires,
    }),
  },
  {
    id: "globe-wind", name: "Wind forecast → Globe", category: "data",
    description: "NOAA's global forecast (GFS, no key) → wind at 10 m every 6 hours, from some hours ago to 5 days ahead → arrows on Globe, coloured by speed and moved by its timeline.",
    build: () => ({
      nodes: [
        gfsRequest(["ugrd10m", "vgrd10m"], 6),
        at("csv", "transform.parse-csv", 1, 0, { column: "body", convertNumbers: true, allowMore: true }),
        at("bind", "bind.layer", 2, 0, { multiply: 3.6, bindings: { ...gfsPlace, u: column("ugrd10m (m s-1)"), v: column("vgrd10m (m s-1)") } }),
        at("out", "output.layers", 3, 0, { display: "vectors", gradient: "wind", min: 0, max: 80, unit: "km/h", opacity: 90 }),
      ],
      edges: layerWires,
    }),
  },
  {
    id: "mail-unread", name: "Unread mail → Mail", category: "mail",
    description: "A mail account from Sources → its unread messages of the last 30 days → a live mailbox in Mail, to read and reply.",
    build: () => ({
      nodes: [
        at("account", "source.mail", 0, 0),
        at("messages", "mail.messages", 1, 0, { folder: "INBOX", filter: "unread", days: 30, limit: 200, bodies: true, cacheTtl: 120 }),
        at("out", "output.mail", 2, 0, { name: "Unread" }),
      ],
      edges: [wire("account", "account", "messages", "account"), wire("messages", "ready", "out", "mails")],
    }),
  },
  {
    id: "mail-support-table", name: "Support requests (table) → Mail", category: "mail",
    description: "Database → support messages table → bind sender, subject and text (email, message, created_at bind automatically) → a mailbox in Mail; replies go to each request's address.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0),
        at("sql", "query.sql", 1, 0, { sql: "SELECT * FROM support_messages ORDER BY created_at DESC" }),
        at("bind", "bind.mail", 2, 0, { bindings: {} }),
        at("out", "output.mail", 3, 0, { name: "Support requests" }),
      ],
      edges: [wire("db", "db", "sql", "db"), wire("sql", "rows", "bind", "rows"), wire("bind", "mails", "out", "mails")],
    }),
  },
  { id: "empty", name: "Empty graph", category: "blank", description: "Start from a blank canvas.", build: () => ({ nodes: [], edges: [] }) },
  {
    id: "iss-tracker", name: "ISS tracker", category: "data",
    description: "The ISS (ZARYA, NORAD 25544) from CelesTrak → orbital elements → a 3D model of Assets attached if noradId = 25544 (choose yours in that node) → Orbits output for Globe. Add one Attach 3D model node per model, in series.",
    build: () => ({
      nodes: [
        at("request", "source.http", 0, 0, {
          // One object by catalog number; NAME=… or GROUP=… instead of CATNR=… would bring others.
          url: "https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=csv",
          method: "GET", headers: '{"Accept":"text/csv"}', timeout: 30000,
          // CelesTrak updates every 2 hours and may refuse a faster repeat with a text message:
          // the checks below keep that message out of the cache.
          cacheTtl: 7200, expectStatus: "200", expectFormat: "csv",
          expectColumns: "OBJECT_NAME, OBJECT_ID, NORAD_CAT_ID, EPOCH, MEAN_MOTION", lazy: true,
        }),
        at("csv", "transform.parse-csv", 1, 0, { column: "body", convertNumbers: true }),
        // CelesTrak's column names (OBJECT_NAME, NORAD_CAT_ID, MEAN_MOTION…) bind automatically.
        at("bind", "bind.orbit", 2, 0, { bindings: {} }),
        // Left to choose: until then Globe shows the ISS as a point.
        // More models: more of these nodes in series, e.g. name is like STARLINK*.
        at("model", "orbits.model", 3, 0, { size: 64, scale: 1, where: { match: "all", conditions: [{ column: "noradId", operator: "equals", value: "25544" }] } }),
        at("orbits", "output.orbits", 4, 0),
      ],
      edges: [
        wire("request", "rows", "csv", "rows"),
        wire("csv", "rows", "bind", "rows"),
        wire("bind", "orbits", "model", "orbits"),
        wire("model", "orbits", "orbits", "orbits"),
      ],
    }),
  },
  {
    id: "drone-flight", name: "Drone flight → Globe", category: "data",
    description: "A CSV of positions (time, latitude, longitude, altitude; one row each) uploaded in Sources → a trajectory → a 3D model of Assets → a flight played on Globe's timeline, again and again. To try it: /samples/tables/drone_flight.csv and /samples/models/drone.glb.",
    build: () => ({
      nodes: [
        at("csv", "source.csv", 0, 0),
        // flight_id, name, time, latitude, longitude, altitude_m bind automatically.
        at("bind", "bind.trajectory", 1, 0, { bindings: {} }),
        // The sample's nose points backwards: turned by half a turn.
        at("model", "trajectories.model", 2, 0, { size: 120, scale: 1, heading: 180 }),
        at("out", "output.trajectories", 3, 0, { playback: "loop" }),
      ],
      edges: [wire("csv", "rows", "bind", "rows"), wire("bind", "trajectories", "model", "trajectories"), wire("model", "trajectories", "out", "trajectories")],
    }),
  },
  {
    id: "aircraft", name: "Aircraft (ADS-B)", category: "data",
    description: "What you type in Globe's search bar (callsign, registration, ICAO code, type, squawk) → adsb.lol → moving aircraft with their trails. Opening one asks hexdb.io for its photo, type, owner and route, and OpenSky for its path since the departure. Nothing typed: military aircraft. Needs the adsb.lol, hexdb.io and OpenSky APIs in Sources (REST API, one click each).",
    build: () => ({
      nodes: [
        at("search", "input.search", 0, 0, {
          placeholder: "Callsign, registration, ICAO, type, squawk…", default: "", letters: "upper",
          // The endpoints of adsb.lol, tried in this order until one finds something.
          rules: [
            "mil: ^$", "hex: ^[0-9a-f]{6}$", "squawk: ^[0-7]{4}$", "reg: ^([a-z0-9]{1,2}-[a-z0-9]{2,5}|n[1-9][0-9]{0,4}[a-z]{0,2})$",
            "type: ^[a-z][a-z0-9]{2,3}$", "callsign: ^[a-z0-9]{2,8}$",
          ].join("\n"),
        }),
        // `suggest` picks the API of Sources whose address holds it, when the graph is created.
        at("api", "source.api", 0, 1.4, { suggest: "adsb" }),
        at("request", "api.request", 1, 0, { path: "/v2/{kind}/{query}", parameters: "", root: "ac", mode: "first", emptyStatus: "400, 404", cacheTtl: 15 }),
        // The names of readsb's columns (hex, flight, alt_geom, gs, track…) bind automatically.
        at("bind", "bind.track", 2, 0, { bindings: {} }),
        // Every minute: without a key, adsb.lol answers 500 requests a day. Globe moves the aircraft in between.
        at("out", "output.tracks", 3, 0, { refresh: 60, trail: 30, symbol: "plane" }),
        // Runs for one aircraft, when its details are opened in Globe.
        at("opened", "input.details", 3, 1.4, {}),
        at("photos", "source.api", 3, 2.4, { suggest: "hexdb" }),
        at("record", "api.request", 4, 1.4, { path: "/api/v2/aircraft/{key}", parameters: "", root: "", mode: "all", emptyStatus: "400, 404", flatten: true, cacheTtl: 86400 }),
        at("details", "output.details", 5, 1.4, {
          bindings: { image: { mode: "column", column: "images.full" }, url: { mode: "column", column: "images.link" }, credit: { mode: "column", column: "images.photographer" } },
          facts: ["manufacturer", "type", "registered_owner"], load: "direct", empty: "This aircraft is not in hexdb.io.",
        }),
        at("tracking", "source.api", 3, 3.6, { suggest: "opensky" }),
        // One waypoint per change of course or altitude, as a plain list of values.
        at("flight", "api.request", 4, 2.8, {
          path: "/api/tracks/all", parameters: "icao24={key}\ntime=0", root: "path", names: "time, latitude, longitude, altitude, heading, on_ground", mode: "all", emptyStatus: "404", flatten: true, cacheTtl: 300,
        }),
        at("path", "bind.trajectory", 5, 2.8, { bindings: {}, altitudeUnit: "m" }),
        { ...at("trajectory", "output.details", 6, 2.8, { bindings: {}, empty: "OpenSky does not know the path of this flight." }), label: "Flight path" },
        // Airports of the flight, by its callsign: Globe draws the way left to the destination.
        at("route", "api.request", 4, 4.2, { path: "/api/v2/routes/{label}", parameters: "", root: "", mode: "all", emptyStatus: "400, 404", flatten: true, cacheTtl: 86400 }),
        { ...at("destination", "output.details", 5, 4.2, {
          bindings: { toLatitude: { mode: "column", column: "destination.latitude" }, toLongitude: { mode: "column", column: "destination.longitude" } },
          facts: ["origin.name", "destination.name"], empty: "hexdb.io does not know the route of this flight.",
        }), label: "Expected route" },
      ],
      edges: [
        wire("api", "api", "request", "api"), wire("search", "rows", "request", "rows"),
        wire("request", "rows", "bind", "rows"), wire("bind", "tracks", "out", "tracks"),
        wire("bind", "tracks", "opened", "rows"), wire("photos", "api", "record", "api"), wire("opened", "object", "record", "rows"), wire("record", "rows", "details", "rows"),
        wire("tracking", "api", "flight", "api"), wire("opened", "object", "flight", "rows"), wire("flight", "rows", "path", "rows"), wire("path", "trajectories", "trajectory", "rows"),
        wire("photos", "api", "route", "api"), wire("opened", "object", "route", "rows"), wire("route", "rows", "destination", "rows"),
      ],
    }),
  },
  {
    id: "ships", name: "Ships (AIS)", category: "data",
    description: "Digitraffic → live ships around Finland and the northern Baltic Sea, colored by type, with their name, destination, status and trail. Opening one asks Wikidata and Wikimedia Commons for its photo and where its destination is, and Digitraffic for its next port calls. Needs the Digitraffic, Wikidata and Wikimedia Commons APIs in Sources (REST API, one click each, no key).",
    build: () => ({
      nodes: [
        at("api", "source.api", 0, 0.7, { suggest: "digitraffic" }),
        at("positions", "api.request", 1, 0, { path: "/api/ais/v1/locations", parameters: "", root: "features", mode: "all", flatten: true, cacheTtl: 30 }),
        // Names, types and destinations change little.
        at("vessels", "api.request", 1, 1.4, { path: "/api/ais/v1/vessels", parameters: "", root: "", mode: "all", flatten: true, cacheTtl: 600 }),
        at("join", "transform.join", 2, 0.7, { joinType: "left", leftKey: "mmsi", rightKey: "mmsi", columns: ["name", "callSign", "imo", "shipType", "destination"], multiple: "first" }),
        at("bind", "bind.track", 3, 0.7, {
          codes: "ais", speedUnit: "kt",
          bindings: {
            key: { mode: "column", column: "mmsi" }, label: { mode: "columns", columns: ["name", "callSign", "mmsi"] },
            heading: { mode: "columns", columns: ["properties.cog", "properties.heading"] }, speed: { mode: "column", column: "properties.sog" },
            time: { mode: "column", column: "properties.timestampExternal" }, reference: { mode: "column", column: "callSign" },
            category: { mode: "column", column: "shipType" }, status: { mode: "column", column: "properties.navStat" },
            description: { mode: "column", column: "destination" },
          },
        }),
        // Digitraffic lists the ships of the last 24 hours, many of them gone out of range.
        at("out", "output.tracks", 4, 0.7, { refresh: 30, trail: 180, symbol: "ship", maxAge: 30 }),
        // Runs for one ship, when its details are opened in Globe.
        at("opened", "input.details", 4, 2.1, {}),
        at("record", "api.request", 5, 1.4, { path: "/api/ais/v1/vessels/{key}", parameters: "", root: "", mode: "all", emptyStatus: "404", flatten: true, cacheTtl: 600 }),
        // Its photo: Wikidata knows which one, Commons its address, author and licence.
        at("wikidata", "source.api", 5, 2.8, { suggest: "query.wikidata.org" }),
        at("photo", "api.request", 6, 2.8, { path: "/sparql", parameters: `format=json\nquery=${SHIP_PHOTO}`, root: "results.bindings", mode: "all", emptyStatus: "400", flatten: true, cacheTtl: 86400 }),
        at("commons", "source.api", 6, 4.2, { suggest: "commons.wikimedia.org" }),
        at("image", "api.request", 7, 2.8, {
          path: "/w/api.php", parameters: "action=query\nformat=json\nformatversion=2\nprop=imageinfo\niiprop=url|extmetadata\niiextmetadatafilter=Artist|LicenseShortName\niiurlwidth=960\ntitles=File:{file.value}",
          root: "query.pages.0.imageinfo", mode: "all", emptyStatus: "404", flatten: true, cacheTtl: 86400,
        }),
        { ...at("picture", "output.details", 8, 2.8, {
          bindings: {
            image: { mode: "column", column: "thumburl" }, url: { mode: "column", column: "descriptionurl" },
            credit: { mode: "template", template: "{extmetadata.Artist.value} · {extmetadata.LicenseShortName.value}" },
          },
          facts: [], load: "direct", empty: "No open photo of this ship.",
        }), label: "Photo" },
        { ...at("details", "output.details", 6, 1.4, { bindings: {}, facts: ["destination", "imo", "callSign"], empty: "Digitraffic has no record of this ship." }), label: "Voyage" },
        // Where it is going: the port code its crew typed (FI HEL, SENRK…). Globe draws the way left to it.
        at("bound", "transform.filter", 6, 5.6, { column: "destination", operator: "not_empty", value: "" }),
        at("port", "api.request", 7, 5.6, { path: "/sparql", parameters: `format=json\nquery=${PORT_BY_CODE}`, root: "results.bindings", mode: "all", emptyStatus: "400", flatten: true, cacheTtl: 86400 }),
        { ...at("destination", "output.details", 8, 5.6, {
          bindings: { title: { mode: "column", column: "name.value" }, toLatitude: { mode: "column", column: "latitude.value" }, toLongitude: { mode: "column", column: "longitude.value" } },
          facts: [], empty: "No port found for the destination typed on board.",
        }), label: "Heading for (straight line)" },
        // Announced calls at Finnish ports.
        at("visits", "api.request", 6, 7, { path: "/api/port-call/v2/visits", parameters: "imo={imo}\nstatus=expected-to-arrive\nsort=eta:asc", root: "", mode: "all", emptyStatus: "400, 404", flatten: true, cacheTtl: 600 }),
        { ...at("calls", "output.details", 7, 7, {
          bindings: { title: { mode: "column", column: "portName" }, description: { mode: "constant", value: "" } }, facts: ["eta", "etd", "previousPortName", "nextPortName", "berthName"], empty: "No call announced at a Finnish port.",
        }), label: "Next port calls" },
      ],
      edges: [
        wire("api", "api", "positions", "api"), wire("api", "api", "vessels", "api"),
        wire("positions", "rows", "join", "left"), wire("vessels", "rows", "join", "right"),
        wire("join", "rows", "bind", "rows"), wire("bind", "tracks", "out", "tracks"),
        wire("bind", "tracks", "opened", "rows"), wire("api", "api", "record", "api"), wire("opened", "object", "record", "rows"), wire("record", "rows", "details", "rows"),
        wire("wikidata", "api", "photo", "api"), wire("record", "rows", "photo", "rows"), wire("commons", "api", "image", "api"), wire("photo", "rows", "image", "rows"), wire("image", "rows", "picture", "rows"),
        wire("record", "rows", "bound", "rows"), wire("wikidata", "api", "port", "api"), wire("bound", "rows", "port", "rows"), wire("port", "rows", "destination", "rows"),
        wire("api", "api", "visits", "api"), wire("record", "rows", "visits", "rows"), wire("visits", "rows", "calls", "rows"),
      ],
    }),
  },
  {
    id: "contacts", name: "Contacts from a database", category: "contacts",
    description: "Database → SQL query → bind columns to contact fields → contact list, syncable into Contacts.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0), at("sql", "query.sql", 1, 0, { sql: "SELECT * FROM contacts" }),
        at("bind", "bind.contact", 2, 0, { bindings: {} }), at("out", "output.contacts", 3, 0),
      ],
      edges: [wire("db", "db", "sql", "db"), wire("sql", "rows", "bind", "rows"), wire("bind", "contacts", "out", "contacts")],
    }),
  },
  {
    id: "orders-sql", name: "Orders from a database", category: "commerce",
    description: "Database → SQL query → bind columns to order fields (common names bind automatically) → a live order feed opened in Orders.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0), at("sql", "query.sql", 1, 0, { sql: "SELECT * FROM orders ORDER BY created_at DESC" }),
        at("bind", "bind.order", 2, 0, { bindings: {} }), at("out", "output.orders", 3, 0, {}),
      ],
      edges: [wire("db", "db", "sql", "db"), wire("sql", "rows", "bind", "rows"), wire("bind", "orders", "out", "orders")],
    }),
  },
  {
    id: "orders-prestashop", name: "PrestaShop orders → Orders", category: "commerce",
    description: "A PrestaShop store from Sources (database or Webservice) → its orders (states, customer, addresses, lines) and its catalog → a live feed in Orders, read from the shop each time; the line items in a table.",
    build: () => ({
      nodes: [
        at("shop", "source.prestashop", 0, 0),
        at("orders", "prestashop.orders", 1, 0, { days: 90, limit: 1000 }),
        at("products", "prestashop.products", 1, 2, { limit: 1000 }),
        at("out", "output.orders", 2, 0, { channel: "PrestaShop" }),
        at("lines", "output.table", 2, 1),
      ],
      edges: [
        wire("shop", "shop", "orders", "shop"), wire("orders", "ready", "out", "orders"), wire("orders", "lines", "lines", "rows"),
        wire("shop", "shop", "products", "shop"), wire("products", "ready", "out", "products"),
      ],
    }),
  },
  {
    id: "customers-prestashop", name: "PrestaShop customers → Contacts", category: "commerce",
    description: "A PrestaShop store from Sources → its customers with their latest address, ready as contacts → synced into an address book, tagged PrestaShop.",
    build: () => ({
      nodes: [
        at("shop", "source.prestashop", 0, 0),
        at("customers", "prestashop.customers", 1, 0, { limit: 2500 }),
        at("out", "output.contacts", 2, 0, { mode: "sync", tag: "PrestaShop" }),
      ],
      edges: [wire("shop", "shop", "customers", "shop"), wire("customers", "contacts", "out", "contacts")],
    }),
  },
  {
    id: "sales-prestashop", name: "PrestaShop sales with stock", category: "commerce",
    description: "Order lines of the last 30 days joined to the products' combinations (stock, options, price) → a table of what sold and what is left.",
    build: () => ({
      nodes: [
        at("shop", "source.prestashop", 0, 0),
        at("orders", "prestashop.orders", 1, 0, { days: 30, limit: 2000 }),
        at("products", "prestashop.products", 1, 1, { limit: 5000 }),
        at("join", "transform.join", 2, 0, { joinType: "left", leftKey: "variant_id", rightKey: "id", columns: ["inventory_quantity", "options", "barcode"], prefix: "variant_", multiple: "first" }),
        at("sort", "transform.sort", 3, 0, { column: "order_created_at", direction: "desc" }),
        at("out", "output.table", 4, 0),
      ],
      edges: [
        wire("shop", "shop", "orders", "shop"), wire("shop", "shop", "products", "shop"),
        wire("orders", "lines", "join", "left"), wire("products", "variants", "join", "right"),
        wire("join", "rows", "sort", "rows"), wire("sort", "rows", "out", "rows"),
      ],
    }),
  },
  {
    id: "orders-shopify", name: "Shopify orders → Orders", category: "commerce",
    description: "A Shopify store from Sources → its orders (customer, addresses, lines, statuses) and its catalog → a live feed in Orders; the line items in a table.",
    build: () => ({
      nodes: [
        at("shop", "source.shopify", 0, 0),
        at("orders", "shopify.orders", 1, 0, { days: 90, limit: 1000, mode: "paged", cacheTtl: 300 }),
        at("products", "shopify.products", 1, 2, { limit: 1000, mode: "paged", cacheTtl: 900 }),
        at("out", "output.orders", 2, 0, { channel: "Shopify" }),
        at("lines", "output.table", 2, 1),
      ],
      edges: [
        wire("shop", "shop", "orders", "shop"), wire("orders", "ready", "out", "orders"), wire("orders", "lines", "lines", "rows"),
        wire("shop", "shop", "products", "shop"), wire("products", "ready", "out", "products"),
      ],
    }),
  },
  {
    id: "customers-shopify", name: "Shopify customers → Contacts", category: "commerce",
    description: "A Shopify store from Sources → its customers, ready as contacts (name, email, phone, company) → synced into an address book, tagged Shopify.",
    build: () => ({
      nodes: [
        at("shop", "source.shopify", 0, 0),
        at("customers", "shopify.customers", 1, 0, { limit: 2500, mode: "paged", cacheTtl: 300 }),
        at("out", "output.contacts", 2, 0, { mode: "sync", tag: "Shopify" }),
      ],
      edges: [wire("shop", "shop", "customers", "shop"), wire("customers", "contacts", "out", "contacts")],
    }),
  },
  {
    id: "sales-shopify", name: "Shopify sales with stock", category: "commerce",
    description: "Order line items of the last 30 days joined to the product variants (current price, stock, barcode) → a table of what sold and what is left.",
    build: () => ({
      nodes: [
        at("shop", "source.shopify", 0, 0),
        at("orders", "shopify.orders", 1, 0, { days: 30, limit: 2000, mode: "paged", cacheTtl: 300 }),
        at("products", "shopify.products", 1, 1, { limit: 2000, mode: "paged", cacheTtl: 900 }),
        at("join", "transform.join", 2, 0, { joinType: "left", leftKey: "variant_id", rightKey: "id", columns: ["inventory_quantity", "barcode", "options"], prefix: "variant_", multiple: "first" }),
        at("sort", "transform.sort", 3, 0, { column: "order_created_at", direction: "desc" }),
        at("out", "output.table", 4, 0),
      ],
      edges: [
        wire("shop", "shop", "orders", "shop"), wire("shop", "shop", "products", "shop"),
        wire("orders", "lines", "join", "left"), wire("products", "variants", "join", "right"),
        wire("join", "rows", "sort", "rows"), wire("sort", "rows", "out", "rows"),
      ],
    }),
  },
  {
    id: "locations", name: "Locations from a database", category: "data",
    description: "Database → table → bind location fields → a live Locations layer in Globe.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0),
        at("table", "query.table", 1, 0, { table: "locations" }),
        at("bind", "bind.location", 2, 0, { bindings: {} }),
        at("out", "output.locations", 3, 0),
      ],
      edges: [
        wire("db", "db", "table", "db"), wire("table", "rows", "bind", "rows"),
        wire("bind", "locations", "out", "locations"),
      ],
    }),
  },
  {
    id: "locations-timeline", name: "Events on the Globe timeline", category: "data",
    description: "Database → events joined to their venues → Globe shows each one while its timeline is between the start and the end.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0),
        at("events", "query.table", 1, 0, { table: "events" }),
        at("venues", "query.table", 1, 1, { table: "venues" }),
        at("bind", "bind.location", 2, 1, { bindings: {} }),
        at("time", "locations.timeline", 3, 0, { eventKey: "venue_id", locationKey: "key", durationMinutes: 60 }),
        at("out", "output.locations", 4, 0),
      ],
      edges: [
        wire("db", "db", "events", "db"), wire("db", "db", "venues", "db"), wire("venues", "rows", "bind", "rows"),
        wire("events", "rows", "time", "events"), wire("bind", "locations", "time", "locations"), wire("time", "locations", "out", "locations"),
      ],
    }),
  },
  {
    id: "events-planning-globe", name: "Events in Planning and on the Globe", category: "planning",
    description: "Database → one table of events with dates and coordinates → a live calendar in Planning, and the same events on Globe's timeline.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0),
        at("table", "query.table", 1, 0, { table: "events" }),
        at("event", "bind.event", 2, 0, { bindings: {} }),
        // Start and End never bind by themselves on locations: the template names the usual columns.
        at("location", "bind.location", 2, 1, { bindings: { start: { mode: "column", column: "starts_at" }, end: { mode: "column", column: "ends_at" } } }),
        at("planning", "output.events", 3, 0, { mode: "live" }),
        at("globe", "output.locations", 3, 1),
      ],
      edges: [
        wire("db", "db", "table", "db"), wire("table", "rows", "event", "rows"), wire("table", "rows", "location", "rows"),
        wire("event", "events", "planning", "events"), wire("location", "locations", "globe", "locations"),
      ],
    }),
  },
  {
    id: "photo-map", name: "Photos on the Globe", category: "files",
    description: "Folder → photos → where and when they were taken (EXIF) → their images on the Globe, at their date on its timeline.",
    build: () => ({
      nodes: [
        at("folder", "source.folder", 0, 0),
        at("list", "files.list", 1, 0, { recursive: true, extensions: "jpg, jpeg, png, webp" }),
        at("photo", "files.photo", 2, 0, { located: true }),
        at("bind", "bind.location", 3, 0, { bindings: { key: { mode: "column", column: "relativePath" }, start: { mode: "column", column: "takenAt" } } }),
        at("out", "output.locations", 4, 0, { display: "images", shape: "card", size: "medium", caption: "none", withoutImage: "point" }),
      ],
      edges: [
        wire("folder", "folder", "list", "folder"), wire("list", "files", "photo", "files"),
        wire("photo", "files", "bind", "rows"), wire("bind", "locations", "out", "locations"),
      ],
    }),
  },
  {
    id: "avatars", name: "User avatars into a folder", category: "files",
    description: "Database → users named Antoine → find their avatar files in a folder → collect them into a Files folder.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0),
        at("sql", "query.sql", 1, 0, { sql: "SELECT id, name, avatar FROM users WHERE name = 'Antoine'" }),
        at("folder", "source.folder", 1, 1),
        at("match", "files.match", 2, 0, { column: "avatar", match: "auto" }),
        at("out", "output.files", 3, 0, { folder: "graph-exports/avatars-antoine", mode: "link" }),
      ],
      edges: [wire("db", "db", "sql", "db"), wire("sql", "rows", "match", "rows"), wire("folder", "folder", "match", "folder"), wire("match", "files", "out", "files")],
    }),
  },
  {
    id: "query-files", name: "Files selected by a query", category: "files",
    description: "Database → rows (e.g. restaurants over 1000 km) joined to their image rows → find those files in a folder → grouped into a Files folder to review, edit or delete.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0),
        at("items", "query.sql", 1, 0, { sql: "SELECT id, name FROM activities WHERE category = 'restaurant'" }),
        at("images", "query.sql", 1, 1, { sql: "SELECT activity_id, file_name FROM activities_images" }),
        at("join", "transform.join", 2, 0, { joinType: "inner", leftKey: "id", rightKey: "activity_id", multiple: "rows" }),
        at("folder", "source.folder", 2, 1),
        at("match", "files.match", 3, 0, { column: "file_name", match: "auto" }),
        at("out", "output.files", 4, 0, { folder: "graph-exports/activity-images", mode: "link", groupBy: "name", prune: true }),
      ],
      edges: [
        wire("db", "db", "items", "db"), wire("db", "db", "images", "db"),
        wire("items", "rows", "join", "left"), wire("images", "rows", "join", "right"),
        wire("join", "rows", "match", "rows"), wire("folder", "folder", "match", "folder"),
        wire("match", "files", "out", "files"),
      ],
    }),
  },
  {
    id: "events", name: "Events into Calendar", category: "planning",
    description: "Database → events table → bind to event fields → events, syncable into a calendar.",
    build: () => ({
      nodes: [
        at("db", "source.database", 0, 0), at("sql", "query.sql", 1, 0, { sql: "SELECT * FROM events" }),
        at("bind", "bind.event", 2, 0, { bindings: {} }), at("out", "output.events", 3, 0),
      ],
      edges: [wire("db", "db", "sql", "db"), wire("sql", "rows", "bind", "rows"), wire("bind", "events", "out", "events")],
    }),
  },
  {
    id: "mail-tasks", name: "Mail → Tasks", category: "tasks",
    description: "A mail account from Sources → its flagged messages → one task each on a board, with the text as notes.",
    build: () => ({
      nodes: [
        at("account", "source.mail", 0, 0),
        at("messages", "mail.messages", 1, 0, { folder: "INBOX", filter: "flagged", days: 30, limit: 100, bodies: true, cacheTtl: 120 }),
        at("out", "output.tasks", 2, 0),
      ],
      edges: [wire("account", "account", "messages", "account"), wire("messages", "rows", "out", "rows")],
    }),
  },
  {
    id: "table-tasks", name: "Table → Tasks", category: "tasks",
    description: "Database → a table of tickets or requests → one task per row (title, description, due_date, priority bind automatically).",
    build: () => ({
      nodes: [at("db", "source.database", 0, 0), at("table", "query.table", 1, 0, { limit: 200 }), at("out", "output.tasks", 2, 0)],
      edges: [wire("db", "db", "table", "db"), wire("table", "rows", "out", "rows")],
    }),
  },
  {
    id: "agent-tickets", name: "Bug table → agent → tickets", category: "tasks",
    description: "A CSV of bugs → for each row, an agent writes a ticket (title and description) → a task on a board. Choose the file, the agent and the column.",
    build: () => ({
      nodes: [
        at("csv", "source.csv", 0, 0),
        at("loop", "flow.foreach", 1, 0, { limit: 100, once: true, onError: "continue", active: false, every: 900 }),
        at("agent", "agent.prompt", 2, 0, { prompt: "Write a clear ticket for the bug below: what happens, how to reproduce it, what is expected.\n\n{row}", format: "fields", fields: "title, notes", column: "answer" }),
        at("task", "tasks.create", 3, 0, { title: "{answer_title}", notes: "{answer_notes}", link: "none" }),
      ],
      edges: [wire("csv", "rows", "loop", "rows"), wire("loop", "rows", "agent", "rows"), wire("agent", "rows", "task", "rows")],
    }),
  },
  {
    id: "agent-tasks", name: "Tasks handled by an agent", category: "tasks",
    description: "For each open task of a board → move it to In progress → an agent works on it → its answer as a comment → move it to In review. Choose the board, the agent and both columns.",
    build: () => ({
      nodes: [
        at("tasks", "tasks.list", 0, 0, { status: "todo" }),
        at("loop", "flow.foreach", 1, 0, { limit: 20, once: true, onError: "continue", active: false, every: 900 }),
        at("start", "tasks.move", 2, 0, { position: "top" }),
        at("agent", "agent.prompt", 3, 0, { prompt: "Work on this ticket and give the result.\n\n{title}\n{notes}", format: "text", column: "answer" }),
        at("comment", "tasks.comment", 4, 0, { text: "{answer}" }),
        at("review", "tasks.move", 5, 0, { position: "top" }),
      ],
      edges: [wire("tasks", "rows", "loop", "rows"), wire("loop", "rows", "start", "rows"), wire("start", "rows", "agent", "rows"), wire("agent", "rows", "comment", "rows"), wire("comment", "rows", "review", "rows")],
    }),
  },
  {
    id: "agent-mail", name: "Mail answered by an agent, with approval", category: "mail",
    description: "For each unread message → an agent drafts a reply → it waits in Mail, under To review, until someone sends it.",
    build: () => ({
      nodes: [
        at("account", "source.mail", 0, 0),
        at("messages", "mail.messages", 1, 0, { folder: "INBOX", filter: "unread", days: 7, limit: 50, bodies: true, cacheTtl: 120 }),
        at("loop", "flow.foreach", 2, 0, { limit: 20, once: true, onError: "continue", active: false, every: 900 }),
        at("agent", "agent.prompt", 3, 0, { prompt: "Write a short, polite reply to this message, in its language. Give only the text of the reply, without a signature.\n\nFrom: {fromName} <{from}>\nSubject: {subject}\n\n{text}", format: "text", column: "answer" }),
        at("reply", "mail.reply", 4, 0, { delivery: "review", text: "{answer}", quote: true, skipAnswered: true }),
      ],
      edges: [wire("account", "account", "messages", "account"), wire("messages", "ready", "loop", "rows"), wire("loop", "rows", "agent", "rows"), wire("agent", "rows", "reply", "rows")],
    }),
  },
  {
    id: "tasks-ready", name: "Start tasks once unblocked", category: "tasks",
    description: "When every requirement of a task is met → change its column → leave a comment.",
    build: () => ({
      nodes: [
        at("on", "tasks.on-ready", 0, 0), at("move", "tasks.move", 1, 0, { position: "top" }),
        at("comment", "tasks.comment", 2, 0, { text: "Requirements met: ready to start." }),
      ],
      edges: [wire("on", "rows", "move", "rows"), wire("move", "rows", "comment", "rows")],
    }),
  },
  {
    id: "tasks-deadline", name: "Raise what is due soon", category: "tasks",
    description: "One day before a deadline → highest priority → add a label.",
    build: () => ({
      nodes: [at("on", "tasks.on-deadline", 0, 0, { before: 86400 }), at("update", "tasks.update", 1, 0, { priority: 10 }), at("label", "tasks.label", 2, 0, { mode: "add" })],
      edges: [wire("on", "rows", "update", "rows"), wire("update", "rows", "label", "rows")],
    }),
  },
  {
    id: "tasks-follow-up", name: "Follow-up after completion", category: "tasks",
    description: "When a task changes column → only the ones completed → create the next task.",
    build: () => ({
      nodes: [
        at("on", "tasks.on-move", 0, 0), at("filter", "transform.filter", 1, 0, { column: "status", operator: "equals", value: "done" }),
        at("create", "tasks.create", 2, 0, { title: "Follow up: {title}", link: "after" }),
      ],
      edges: [wire("on", "rows", "filter", "rows"), wire("filter", "rows", "create", "rows")],
    }),
  },
  {
    id: "folder", name: "Browse a folder", category: "files",
    description: "Local folder → list its images → filter by name → a table you can export.",
    build: () => ({
      nodes: [
        at("folder", "source.folder", 0, 0), at("list", "files.list", 1, 0, { recursive: true, extensions: "jpg, jpeg, png, webp" }),
        at("filter", "transform.filter", 2, 0, { column: "name", operator: "contains", value: "" }), at("out", "output.table", 3, 0),
      ],
      edges: [wire("folder", "folder", "list", "folder"), wire("list", "files", "filter", "rows"), wire("filter", "rows", "out", "rows")],
    }),
  },
];

const compactFormat = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
/** 999, 1k, 10k, 1.2M: short enough for a node header. */
export const compactCount = (value: number) => value < 1000 ? String(value) : compactFormat.format(value).replace("K", "k");

/** A node's setting, falling back to the value assumed for older nodes, then to the field's default. */
export function configValue(node: GraphNode, definition: NodeDefinition | undefined, key: string): unknown {
  if (node.config[key] !== undefined) return node.config[key];
  const field = definition?.fields.find((item) => item.key === key);
  return field?.legacyDefault !== undefined ? field.legacyDefault : field?.default;
}
const matches = (node: GraphNode, definition: NodeDefinition, rule?: { key: string; values?: string[]; notEmpty?: boolean }) => {
  if (!rule) return true;
  const value = String(configValue(node, definition, rule.key) ?? "");
  return rule.notEmpty ? value.trim() !== "" : (rule.values ?? []).includes(value);
};
/** The settings shown for this node (some only apply to one mode). */
export const visibleFields = (node: GraphNode, definition: NodeDefinition) => definition.fields.filter((field) => matches(node, definition, field.showWhen));
/** The node's push action (e.g. Sync to Contacts), when its current mode has one. */
export const nodeAction = (node: GraphNode, definition: NodeDefinition) => definition.action && matches(node, definition, definition.action.when) ? definition.action : undefined;

// ── Opening outputs in their app ────────────────────────────────────────────────
/** Where an output node is seen in its app; `appId` tells whether the environment has that app. */
export type OutputLink = { nodeId: string; appId: string; app: string; to: string };
/** Null for nodes that no app shows on their own (Table and Details outputs, a Files output without folder…). */
export function outputLink(graphId: string, node: GraphNode, definition: NodeDefinition | undefined): OutputLink | null {
  const link = (appId: string, to: string): OutputLink => ({ nodeId: node.id, appId, app: nodeTheme(node.kind).app, to });
  const source = encodeURIComponent(`${graphId}:${node.id}`);
  const live = configValue(node, definition, "mode") === "live";
  const text = (key: string) => String(configValue(node, definition, key) ?? "").trim();
  switch (node.kind) {
    case "output.locations": case "output.orbits": case "output.tracks": case "output.trajectories": case "output.layers":
      return link("globe", `/globe?${node.kind.slice("output.".length)}=${source}`);
    case "output.orders": return link("orders", `/orders?feed=${source}`);
    case "output.tasks": return text("boardId") ? link("tasks", `/tasks?board=${encodeURIComponent(text("boardId"))}`) : null;
    case "output.mail": return link("mail", `/mail?graph=${source}`);
    case "output.events": return link("calendar", live ? `/planning?graph=${source}` : "/planning");
    case "output.contacts":
      return link("contacts", live ? `/contacts?graph=${source}` : text("bookId") ? `/contacts?book=${encodeURIComponent(text("bookId"))}` : "/contacts");
    case "output.files": return text("folder") ? link("folders", `/files?path=${encodeURIComponent(text("folder"))}`) : null;
    default: return null;
  }
}
