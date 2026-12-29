import { apiRequest, apiStream, readEventStream } from "./http";
import type { FileOrigin, FileRole } from "./shares";

export type PinType = "database" | "shopify" | "prestashop" | "mailaccount" | "api" | "folder" | "table" | "files" | "contacts" | "events" | "locations" | "orbits" | "tracks" | "trajectories" | "layers" | "orders" | "products" | "mails" | "tasks";
export type RowPinType = "table" | "files" | "contacts" | "events" | "locations" | "orbits" | "tracks" | "trajectories" | "layers" | "orders" | "products" | "mails" | "tasks";
export type FieldType =
  | "text" | "textarea" | "sql" | "number" | "duration" | "boolean" | "select"
  | "connection" | "shopifyConnection" | "prestashopConnection" | "mailAccount" | "apiConnection" | "graphql" | "localFolder" | "path" | "csvFile" | "modelAsset" | "where" | "calendar" | "contactBook" | "taskBoard" | "taskList" | "taskLabel" | "taskMember"
  | "column" | "columns" | "table" | "tableColumn" | "tableColumns" | "bindings"
  /** Text with {column} placeholders filled for each row; an agent of Copilot; the model it answers with. */
  | "template" | "agent" | "agentModel";
export type SchemaId = "contact" | "event" | "file" | "location" | "orbit" | "track" | "trajectory" | "layer" | "order" | "mail" | "detail" | "task";

export type ConfigField = {
  key: string; label: string; type: FieldType; required?: boolean; placeholder?: string; help?: string;
  default?: unknown; options?: { value: string; label: string }[]; columnsFrom?: string; databaseFrom?: string; schema?: SchemaId;
  /** For `tableColumns` fields: the field of the same node naming the table. */
  tableFrom?: string;
  /** For `taskList` fields: the field of the same node naming the board. */
  boardFrom?: string;
  /** For `agentModel` fields: the field of the same node naming the agent. */
  agentFrom?: string;
  /** For `template` fields: the height of the text; 1 for a single line. */
  lines?: number;
  /** Value assumed for nodes saved before the field existed. */
  legacyDefault?: unknown;
  /** Shown only while another field has one of these values. */
  /** Shown while another field has one of `values`, or (with `notEmpty`) any value. */
  showWhen?: { key: string; values?: string[]; notEmpty?: boolean };
};
export type PinDefinition = { id: string; label: string; type: PinType; optional?: boolean };
export type NodeCategory = "trigger" | "flow" | "action" | "input" | "source" | "query" | "transform" | "bind" | "output";
export type NodeDefinition = {
  kind: string; label: string; category: NodeCategory; description: string;
  inputs: PinDefinition[];
  outputs: (Omit<PinDefinition, "type"> & { type: PinType | "inherit" })[];
  fields: ConfigField[];
  action?: { label: string; app: string; description: string; when?: { key: string; values: string[] } };
};
export type SchemaField = {
  key: string; label: string; kind: "text" | "number" | "date" | "datetime" | "boolean" | "path" | "image" | "json";
  list?: boolean; required?: boolean; hint?: string; aliases?: string[];
  /** Never bound automatically. */
  manual?: boolean;
  /** Several columns may be bound: the first with a value counts. */
  fallback?: boolean;
  /** Can also be given as a duration column added to the start. */
  duration?: boolean;
};
export type Schema = { id: SchemaId; label: string; pin: RowPinType; fields: SchemaField[] };
export type GraphCatalog = { nodes: NodeDefinition[]; schemas: Record<SchemaId, Schema> };

export type Binding =
  | { mode: "column"; column: string }
  | { mode: "columns"; columns: string[] }
  | { mode: "template"; template: string }
  | { mode: "constant"; value: string }
  | { mode: "image"; source: "url" | "folder"; prefix: string; folderId: string; column: string }
  | { mode: "duration"; column: string; unit: DurationUnit }
  | { mode: "none" };
export type DurationUnit = "milliseconds" | "seconds" | "minutes" | "hours" | "days" | "weeks";

export type GraphNode = { id: string; kind: string; x: number; y: number; label?: string; config: Record<string, unknown> };
export type GraphEdge = { id: string; from: string; fromPin: string; to: string; toPin: string };
export type AnnotationColor = "gray" | "blue" | "green" | "amber" | "red" | "violet";
type AnnotationBase = { id: string; x: number; y: number; width: number; height: number; color: AnnotationColor; text: string };
/** `fontSize` (px) and `bold` replace those of the text's `size`, or a note's own. */
type TextLook = { fontSize?: number; bold?: boolean };
export type ZoneDirection = "horizontal" | "vertical";
/** Documentation drawn on the canvas, never run: a zone around nodes (`text` describes it), free text, a note card, or a line. */
export type GraphAnnotation =
  /** `direction`: which way its contents are arranged; read from where they are when absent. */
  | (AnnotationBase & { type: "zone"; title: string; direction?: ZoneDirection })
  | (AnnotationBase & { type: "text"; size: "title" | "heading" | "body" } & TextLook)
  | (AnnotationBase & { type: "note" } & TextLook)
  /** Goes from the top left corner of its box to the bottom right one; `flip`: from the bottom left to the top right. */
  | (AnnotationBase & { type: "line"; stroke: "solid" | "dashed"; thickness: number; flip?: boolean });
export type GraphDocument = {
  nodes: GraphNode[]; edges: GraphEdge[]; annotations?: GraphAnnotation[];
  /** The editor arranges the graph again whenever it changes. */
  autoLayout?: boolean;
};
export type Graph = {
  id: string; name: string; description: string; icon: string; document: GraphDocument;
  created_by: string; created_at: string; updated_at: string;
  /** What the signed-in user may do with it (see api/shares). */
  access: FileRole;
};
export type GraphSummary = Omit<Graph, "document"> & { nodeCount: number; outputs: string[]; /** Set for a graph of another environment, only viewed here. */ from?: FileOrigin };

export type Row = Record<string, unknown>;
export type NodePreview =
  | { type: "database"; label: string }
  | { type: "shopify"; label: string }
  | { type: "prestashop"; label: string }
  | { type: "mailaccount"; label: string }
  | { type: "api"; label: string }
  | { type: "folder"; path: string; listing?: FolderListing }
  | { type: RowPinType; columns: string[]; rows: Row[]; total: number;
    /** File lists: distinct files (by path) and their total size in bytes. */
    files?: { count: number; size: number } };
export type NodeStatus = "ok" | "error" | "skipped" | "idle";
/** Top level of a folder: the first entries (folders first) and how many there are in all. */
export type FolderListing = {
  entries: { name: string; isDirectory: boolean; kind: string; size: number | null; modified: string | null }[];
  folders: number;
  files: number;
};
export type NodeResult = { status: NodeStatus; error?: string; warnings?: string[]; durationMs: number; output?: NodePreview };
export type RunResult = { nodes: Record<string, NodeResult>; durationMs: number };
/** What a "For each row" did: `skipped` were handled by an earlier run, `left` wait for the next one. */
export type LoopReport = { total: number; done: number; failed: number; skipped: number; left: number; errors: { label: string; error: string }[] };
export type RealRunResult = RunResult & { loops: Record<string, LoopReport>; stopped: boolean };
export type ApplyResult = {
  kind: "contacts" | "events" | "files" | "orders" | "tasks"; created: number; updated: number;
  failed: { key: string; error: string }[]; folder?: string; calendarId?: string; bookId?: string; boardId?: string; notes?: string[];
};

export const fetchGraphCatalog = (): Promise<GraphCatalog> => apiRequest("/graphs/catalog");
export const fetchGraphs = (): Promise<GraphSummary[]> => apiRequest("/graphs");
export const fetchGraph = (id: string): Promise<Graph> => apiRequest(`/graphs/${encodeURIComponent(id)}`);
export const createGraph = (body: { name: string; description?: string; document?: GraphDocument }): Promise<Graph> =>
  apiRequest("/graphs", { method: "POST", body });
export const updateGraph = (id: string, body: Partial<Pick<Graph, "name" | "description" | "document">> & { expectedUpdatedAt?: string }): Promise<Graph> =>
  apiRequest(`/graphs/${encodeURIComponent(id)}`, { method: "PUT", body });
/** A trigger of a graph that applies to a board of Tasks, with its last run. */
export type TaskAutomation = {
  graphId: string; graphName: string; nodeId: string; label: string; active: boolean;
  lastRun: { taskTitle: string | null; error: string | null; at: string } | null;
};
export const fetchTaskAutomations = (boardId: string): Promise<TaskAutomation[]> => apiRequest(`/graphs/task-automations?board=${encodeURIComponent(boardId)}`);
export const setTaskAutomation = (graphId: string, nodeId: string, active: boolean): Promise<void> =>
  apiRequest(`/graphs/task-automations/${encodeURIComponent(graphId)}/${encodeURIComponent(nodeId)}`, { method: "PATCH", body: { active } });
/** The graph of a board of Tasks, created the first time. */
export const openTaskBoardGraph = (boardId: string): Promise<{ graphId: string; created: boolean }> =>
  apiRequest(`/graphs/task-boards/${encodeURIComponent(boardId)}/open`, { method: "POST" });
export const deleteGraph = (id: string): Promise<void> => apiRequest(`/graphs/${encodeURIComponent(id)}`, { method: "DELETE" });
export type RunProgress = { type: "start"; id: string } | { type: "progress"; id: string; fraction: number } | { type: "result"; id: string; result: NodeResult };
/** Reads a run streamed node by node; `done` is what the server says at its end. */
async function readRun<T extends { durationMs: number }>(response: Response, onProgress?: (progress: RunProgress) => void): Promise<T & { nodes: Record<string, NodeResult> }> {
  const nodes: Record<string, NodeResult> = {};
  let done: T | null = null;
  await readEventStream(response, (event, data) => {
    if (event === "start") onProgress?.({ type: "start", id: (data as { id: string }).id });
    else if (event === "progress") onProgress?.({ type: "progress", ...(data as { id: string; fraction: number }) });
    else if (event === "result") {
      const { id, result } = data as { id: string; result: NodeResult };
      nodes[id] = result;
      onProgress?.({ type: "result", id, result });
    } else if (event === "done") done = data as T;
    else if (event === "error") throw new Error((data as { error: string }).error);
  });
  if (!done) throw new Error("The connection closed before the end of the run.");
  return { ...(done as T), nodes };
}
/**
 * Previews a document: nothing is written, sent or asked. `onProgress` follows it node by node, in the order the server
 * runs them. `graphId` is the saved graph it comes from.
 */
export const runGraph = async (document: GraphDocument, graphId: string, signal?: AbortSignal, onProgress?: (progress: RunProgress) => void): Promise<RunResult> =>
  readRun<{ durationMs: number }>(await apiStream("/graphs/run", { method: "POST", body: { document, graphId }, signal }), onProgress);

/** Runs the saved graph for real: its actions write in the other apps, its agents are asked. It goes on if the page is closed. */
export const executeGraph = async (graphId: string, signal?: AbortSignal, onProgress?: (progress: RunProgress) => void): Promise<RealRunResult> =>
  readRun<Omit<RealRunResult, "nodes">>(await apiStream(`/graphs/${encodeURIComponent(graphId)}/execute`, { method: "POST", signal }), onProgress);
/** Stops a real run after the node it is on. */
export const stopGraph = (graphId: string): Promise<{ stopped: boolean }> => apiRequest(`/graphs/${encodeURIComponent(graphId)}/execute/stop`, { method: "POST" });
export type GraphRun = { source: "manual" | "schedule"; by: string; startedAt: string; finishedAt: string | null; error: string | null; done: number; failed: number };
export const fetchGraphRuns = (graphId: string): Promise<{ running: boolean; runs: GraphRun[] }> => apiRequest(`/graphs/${encodeURIComponent(graphId)}/runs`);
/** The rows a loop remembers; `partial` ones failed after something was written, so they are not tried again by themselves. */
export type LoopState = { done: number; failed: number; partial: number; errors: { label: string; error: string; at: string }[] };
const loopPath = (graphId: string, nodeId: string) => `/graphs/${encodeURIComponent(graphId)}/loops/${encodeURIComponent(nodeId)}`;
export const fetchLoopState = (graphId: string, nodeId: string): Promise<LoopState> => apiRequest(loopPath(graphId, nodeId));
export const resetLoop = (graphId: string, nodeId: string, failedOnly: boolean): Promise<{ reset: number }> =>
  apiRequest(`${loopPath(graphId, nodeId)}/reset`, { method: "POST", body: { failed: failedOnly } });
/** Asks the agent of a node for the first row it receives. */
export const testGraphAgent = (document: GraphDocument, nodeId: string, graphId: string): Promise<{ prompt: string; answer: string }> =>
  apiRequest("/graphs/agent-test", { method: "POST", body: { document, nodeId, graphId } });
/** `refresh` asks for a new download at the next run and keeps the current data if it fails; `delete` removes the cached download. */
export const clearGraphCache = (kind: "source.http" | "source.remote-file", config: Record<string, unknown>, action: "delete" | "refresh" = "delete"): Promise<void> =>
  apiRequest("/graphs/cache/clear", { method: "POST", body: { kind, config, action } });
export const exportGraphNode = (document: GraphDocument, nodeId: string, graphId: string): Promise<{ type: RowPinType; columns: string[]; rows: Row[] }> =>
  apiRequest("/graphs/export", { method: "POST", body: { document, nodeId, graphId } });
export type GraphTable = { name: string; type: string };
export const fetchGraphTables = (connectionId: string, database?: string): Promise<GraphTable[]> =>
  apiRequest(`/graphs/tables?connectionId=${encodeURIComponent(connectionId)}${database ? `&database=${encodeURIComponent(database)}` : ""}`);
export const fetchGraphTableColumns = (connectionId: string, table: string, database?: string): Promise<string[]> =>
  apiRequest(`/graphs/table-columns?${new URLSearchParams({ connectionId, table, ...(database ? { database } : {}) })}`);
export type FileActionInput = { action: "delete" | "move" | "copy"; folder?: string; groupBy?: string; expectedCount: number };
export type FileActionResult = { action: FileActionInput["action"]; done: number; skipped: number; size: number; failed: { key: string; error: string }[]; folder?: string };
/** Deletes, moves or copies the original files a node lists (the server runs the saved graph again). */
export const runGraphFileAction = (graphId: string, nodeId: string, body: FileActionInput): Promise<FileActionResult> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/nodes/${encodeURIComponent(nodeId)}/files`, { method: "POST", body });
export const applyGraphOutput = (graphId: string, nodeId: string): Promise<ApplyResult> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/apply`, { method: "POST" });
/** A graph output producing contacts, shown by Contacts as a live, read-only address book. */
export type GraphContactSource = { graphId: string; nodeId: string; name: string; updatedAt: string; bookId: string | null; readOnly: boolean };
export const fetchGraphContactSources = (): Promise<GraphContactSource[]> => apiRequest("/graphs/contact-sources");
/** A graph output producing events, shown by Planning as a live, read-only calendar. */
export type GraphEventSource = { graphId: string; nodeId: string; name: string; updatedAt: string; readOnly: boolean };
export const fetchGraphEventSources = (): Promise<GraphEventSource[]> => apiRequest("/graphs/event-sources");
/** Mail outputs: live mailboxes shown in Mail, with the account replies are sent from. */
export type GraphMailSource = { graphId: string; nodeId: string; name: string; graphName: string; updatedAt: string; replyAccountId: string | null };
export const fetchGraphMailSources = (): Promise<GraphMailSource[]> => apiRequest("/graphs/mail-sources");
/**
 * Local edits of a live Contacts or Events output whose Read-only option is off: kept as overrides of the graph's rows
 * (by unique key), never written to the source. `{ contact }` takes a ContactInput; `{ event }` takes the event fields below.
 */
export type GraphEventRecord = { title: string; start: string; end: string | null; allDay: boolean; location: string; description: string; color: string | null; locationLat: number | null; locationLon: number | null };
const recordPath = (graphId: string, nodeId: string, key: string) =>
  `/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/records/${encodeURIComponent(key)}`;
export const saveGraphRecord = (graphId: string, nodeId: string, key: string, body: { contact: unknown } | { event: GraphEventRecord }): Promise<{ overridden: boolean }> =>
  apiRequest(recordPath(graphId, nodeId, key), { method: "PUT", body });
export const removeGraphRecord = (graphId: string, nodeId: string, key: string): Promise<void> =>
  apiRequest(recordPath(graphId, nodeId, key), { method: "DELETE" });
export const resetGraphRecord = (graphId: string, nodeId: string, key: string): Promise<{ reset: number }> =>
  apiRequest(`${recordPath(graphId, nodeId, key)}/override`, { method: "DELETE" });
export const resetGraphOverrides = (graphId: string, nodeId: string): Promise<{ reset: number }> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/overrides`, { method: "DELETE" });
/** How a Locations output set to Images is drawn on the globe. */
export type LocationImageStyle = { shape: "card" | "square" | "circle"; size: "small" | "medium" | "large"; caption: "none" | "below" | "hover"; withoutImage: "point" | "hide" };
export type GraphLocationSource = { /** Set when the output shows images instead of points. */ images?: LocationImageStyle | null; graphId: string; nodeId: string; name: string; /** Fed by a Searchable locations node. */ search?: { placeholder: string } | null; /** Opening one of its objects runs a part of the graph (On details): its Details outputs. */ details?: string[] };
/** A graph's Orders output: a live order feed of the Orders app; `products` when a catalog is plugged into its Products input. */
export type GraphOrderSource = { graphId: string; nodeId: string; name: string; products: boolean };
export const fetchGraphOrderSources = (): Promise<GraphOrderSource[]> => apiRequest("/graphs/order-sources");
/** Runs the graph now: its orders, lines included, never stored. */
export const fetchGraphOrders = (graphId: string, nodeId: string, signal?: AbortSignal): Promise<{ graphId: string; nodeId: string; name: string; orders: import("./orders").Order[]; warnings: string[] }> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/orders`, { signal });
export type ProductVariant = { id: string; title: string; sku: string; barcode: string; price: number | null; compareAtPrice: number | null; stock: number | null; image: string };
export type Product = {
  id: string; title: string; handle: string; status: string; vendor: string; category: string; tags: string[];
  stock: number | null; minPrice: number | null; maxPrice: number | null; currency: string; cost: number | null;
  reference: string; barcode: string; image: string; url: string; createdAt: string | null; updatedAt: string | null; variants: ProductVariant[];
};
/** The catalog of an order feed: what is plugged into its Orders output's Products input runs now, never stored. */
export const fetchGraphProducts = (graphId: string, nodeId: string, signal?: AbortSignal): Promise<{ graphId: string; nodeId: string; name: string; products: Product[]; warnings: string[] }> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/products`, { signal });
export const fetchGraphLocationSources = (): Promise<GraphLocationSource[]> => apiRequest("/graphs/location-sources");
export type LocationBounds = [west: number, south: number, east: number, north: number];
export type LocationPage = { rows: Row[]; total: number; nextOffset: number | null; warnings: string[] };
export const fetchGraphLocations = (graphId: string, nodeId: string, options: {
  bounds?: LocationBounds; offset?: number; limit?: number; search?: string; /** Typed in Globe: runs a searchable graph again with it. */ query?: string; signal?: AbortSignal;
} = {}): Promise<LocationPage> => {
  const query = new URLSearchParams({ offset: String(options.offset ?? 0), limit: String(options.limit ?? 200) });
  if (options.bounds) query.set("bounds", options.bounds.join(","));
  if (options.search) query.set("search", options.search);
  if (options.query) query.set("query", options.query);
  return apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/locations?${query}`, { signal: options.signal });
};
export type GraphOrbitSource = GraphLocationSource;
export const fetchGraphOrbitSources = (): Promise<GraphOrbitSource[]> => apiRequest("/graphs/orbit-sources");
export type OrbitClass = "LEO" | "MEO" | "GEO" | "HEO";
/** One object of an Orbits output: mean elements (OMM), ids, and values derived for lists and filters. */
export type OrbitRow = {
  key: string; name: string; noradId: string; cosparId: string; epoch: string;
  meanMotion: number; eccentricity: number; inclination: number; raan: number; argOfPericenter: number; meanAnomaly: number;
  bstar: number; meanMotionDot: number; meanMotionDdot: number; tleLine1: string; tleLine2: string;
  category: string; color: string; description: string;
  periodMinutes: number; semiMajorAxisKm: number; apogeeKm: number; perigeeKm: number; orbitClass: OrbitClass;
  /** The 3D model an "Attach 3D model" node gave it: a path in Assets, and its signed link (from the page's `models`). */
  model?: string; modelSize?: number; modelScale?: number; modelUrl?: string;
  /** Above `modelMax` objects shown, only the active and tracked ones are drawn with it. */
  modelMax?: number; modelTriangles?: number | null;
};
export type OrbitPage = {
  rows: OrbitRow[]; total: number; all: number; classes: Record<OrbitClass, number>; nextOffset: number | null; warnings: string[];
  /** Signed links of the models the rows name, by asset path. */
  models: Record<string, string>;
};
export const fetchGraphOrbits = (graphId: string, nodeId: string, options: {
  offset?: number; limit?: number; search?: string; classes?: OrbitClass[]; signal?: AbortSignal;
} = {}): Promise<OrbitPage> => {
  const query = new URLSearchParams({ offset: String(options.offset ?? 0), limit: String(options.limit ?? 1000) });
  if (options.search) query.set("search", options.search);
  if (options.classes?.length) query.set("class", options.classes.join(","));
  return apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/orbits?${query}`, { signal: options.signal });
};
/** `search`: the graph has a Searchable locations node, what is typed in Globe's search bar runs through it. */
export type GraphTrackSource = GraphLocationSource;
export const fetchGraphTrackSources = (): Promise<GraphTrackSource[]> => apiRequest("/graphs/track-sources");
/** One object of a Moving objects output, where it was at `time`. */
export type TrackRow = {
  key: string; label: string; latitude: number | null; longitude: number | null; altitudeM: number | null; onGround: boolean;
  heading: number | null; speedMps: number | null; verticalMps: number | null; time: string;
  reference: string; category: string; description: string; /** At anchor, moored… */ status?: string; color: string;
};
/** Time (ms), latitude, longitude, altitude (m). */
export type TrailPoint = [number, number, number, number];
export type TrackPage = {
  /** The server's clock (ms), which `time` follows. */
  now: number;
  rows: TrackRow[]; trails: Record<string, TrailPoint[]>; warnings: string[];
  refreshSeconds: number; trailMinutes: number; symbol: "plane" | "ship" | "arrow"; search: { placeholder: string } | null;
};
export const fetchGraphTracks = (graphId: string, nodeId: string, options: { query?: string; trails?: boolean; signal?: AbortSignal } = {}): Promise<TrackPage> => {
  const query = new URLSearchParams({ ...(options.query ? { query: options.query } : {}), ...(options.trails ? { trails: "1" } : {}) });
  return apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/tracks?${query}`, { signal: options.signal });
};
/** What a graph adds to the details of an object opened in Globe: one section per Details output. */
export type ObjectDetail = { image: string; title: string; description: string; url: string; credit: string; facts: { label: string; value: string }[]; /** Where the object went. */ path: TrailPoint[]; /** Where it is going: latitude, longitude. */ to: [number, number] | null };
export type ObjectDetailSection = { id: string; name: string; items: ObjectDetail[]; error?: string; /** Said when nothing was found. */ empty: string };
export const fetchObjectDetails = (graphId: string, nodeId: string, key: string, section: string, query = "", signal?: AbortSignal): Promise<{ sections: ObjectDetailSection[] }> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/details?${new URLSearchParams({ key, section, ...(query ? { query } : {}) })}`, { signal });
export type GraphTrajectorySource = GraphLocationSource;
export const fetchGraphTrajectorySources = (): Promise<GraphTrajectorySource[]> => apiRequest("/graphs/trajectory-sources");
/** A recorded movement of a Trajectories output, played on Globe's timeline. */
export type TrajectoryRow = {
  key: string; label: string; category: string; description: string; color: string;
  /** Null when its times are seconds elapsed since the departure. */
  start: string | null; end: string | null;
  durationSeconds: number; distanceKm: number; maxAltitudeM: number; positions: number;
  /** Seconds since the start, latitude, longitude, altitude (m); in order. */
  path: [number, number, number, number][];
  /** Repeated without end instead of played at its dates. */
  loop: boolean;
  /** The 3D model an "Attach 3D model (trajectory)" node gave it: a path in Assets, and its signed link (from the page's `models`). */
  model?: string; modelUrl?: string; modelSize?: number; modelScale?: number;
  /** Degrees the model is turned by, when its nose is not where glTF expects it. */
  modelHeading?: number;
};
export const fetchGraphTrajectories = (graphId: string, nodeId: string, signal?: AbortSignal): Promise<{ rows: TrajectoryRow[]; models: Record<string, string>; warnings: string[] }> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/trajectories`, { signal });

export type GraphLayerSource = GraphLocationSource;
export const fetchGraphLayerSources = (): Promise<GraphLayerSource[]> => apiRequest("/graphs/layer-sources");
/** A Globe layer output: values on a regular grid over time, drawn whole (heat map or arrows). */
export type GraphLayer = {
  style: { display: "heatmap" | "vectors"; colors: string[]; min: number; max: number; unit: string; opacity: number; fade: boolean; /** Arrows on screen, as a multiple of the normal number. */ density: number };
  /** The first point is at (south, west); columns go east, rows go north. `wraps`: all around the Earth. */
  grid: { west: number; south: number; dx: number; dy: number; nx: number; ny: number; wraps: boolean };
  /** Sorted ISO times, one per frame; empty for a layer without dates (a single frame). */
  times: string[];
  vectors: boolean;
  /** Frames are base64 little-endian 16-bit integers, times `scale` (-32768: no value); vectors hold u for every cell, then v. */
  scale: number;
  frames: string[];
  warnings: string[];
};
export const fetchGraphLayer = (graphId: string, nodeId: string, signal?: AbortSignal): Promise<GraphLayer> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/layer`, { signal });
export const fetchGraphOutputRows = (graphId: string, nodeId: string): Promise<{ type: string; columns: string[]; rows: Record<string, unknown>[]; pool: Record<string, Record<string, unknown>>; warnings: string[] }> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/rows`);
