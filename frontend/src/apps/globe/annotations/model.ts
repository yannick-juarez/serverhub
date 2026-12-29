import { boxArea, circleArea, destination, distance, inverse, midpoint, parallelLength, pathLength, ringArea, wrapLongitude, type LngLat } from "./geodesy";

export type { LngLat } from "./geodesy";
export { isMapFile, MAP_EXTENSION, mapName } from "./mapFile";
export type AnnotationKind = "point" | "line" | "circle" | "rectangle" | "polygon";
export type AnnotationTool = "select" | "point" | "coordinates" | "circle" | "rectangle" | "polygon" | "measure";
export type CoordinateFormat = "decimal" | "dms";

export type Annotation = {
  id: string;
  kind: AnnotationKind;
  name: string;
  note: string;
  color: string;
  /** point, circle: the position. rectangle: two opposite corners, where they are on the map once turned (without rotation, the second longitude may pass 180°). line, polygon: every vertex. */
  points: LngLat[];
  /** Metres, circles only. */
  radius?: number;
  /** Degrees clockwise, rectangles only. Without it, sides follow parallels and meridians. */
  rotation?: number;
  /** Writes coordinates (points), distances (lines) or the area (zones) on the map. */
  details: boolean;
  hidden: boolean;
  /** Properties of the file this app does not know: written back untouched. */
  other?: Record<string, unknown>;
};
export type MapDocument = {
  annotations: Annotation[];
  /** Features this app cannot draw (holes, multi-geometries…): kept, and written back when saving. */
  unsupported: unknown[];
};

export const EMPTY_MAP: MapDocument = { annotations: [], unsupported: [] };
export const ANNOTATION_COLORS = ["#f97316", "#ef4444", "#facc15", "#22c55e", "#22d3ee", "#3b82f6", "#a855f7", "#ffffff"];
export const KIND_LABELS: Record<AnnotationKind, string> = { point: "Point", line: "Distance", circle: "Circle", rectangle: "Rectangle", polygon: "Polygon" };

/** crypto.randomUUID only exists on https pages. */
export const newId = (): string => Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 8)).join("");
export const annotationTitle = (item: Annotation): string =>
  item.name || (item.kind === "point" ? formatCoordinates(item.points[0]) : KIND_LABELS[item.kind]);

/** "Circle 3": the first number no annotation uses. */
export function nextName(annotations: Annotation[], kind: AnnotationKind): string {
  const names = new Set(annotations.map((item) => item.name));
  let index = 1;
  while (names.has(`${KIND_LABELS[kind]} ${index}`)) index++;
  return `${KIND_LABELS[kind]} ${index}`;
}

// ── Shapes ──

/** Rectangles stop short of the poles, where a parallel has no length. */
const clampLatitude = (latitude: number) => Math.max(-89.9, Math.min(89.9, latitude));
/** Two opposite corners, joined the short way around the Earth. */
export function rectangleCorners(from: LngLat, to: LngLat): LngLat[] {
  const lng = wrapLongitude(from[0]);
  return [[lng, clampLatitude(from[1])], [lng + wrapLongitude(to[0] - from[0]), clampLatitude(to[1])]];
}
const CIRCLE_STEPS = 96;
/** The outline of a zone, without repeating its first point. */
export function ringOf(item: Pick<Annotation, "kind" | "points" | "radius" | "rotation">): LngLat[] {
  if (item.kind === "circle") return Array.from({ length: CIRCLE_STEPS }, (_, index) => destination(item.points[0], index * 360 / CIRCLE_STEPS, item.radius ?? 0));
  if (item.kind === "rectangle" && item.rotation) {
    // The two other corners mirror these ones across the axes of the rectangle.
    const [first, second] = item.points;
    const center = midpoint(first, second);
    const { distance: half, bearing } = inverse(center, first);
    const mirrored = 2 * item.rotation - bearing;
    return [first, destination(center, mirrored, half), second, destination(center, mirrored + 180, half)];
  }
  if (item.kind === "rectangle") {
    const [[lng1, lat1], [lng2, lat2]] = item.points;
    return [[wrapLongitude(lng1), lat1], [wrapLongitude(lng2), lat1], [wrapLongitude(lng2), lat2], [wrapLongitude(lng1), lat2]];
  }
  return item.points;
}
export const isZone = (kind: AnnotationKind): boolean => kind === "circle" || kind === "rectangle" || kind === "polygon";

export function areaOf(item: Annotation): number {
  if (item.kind === "circle") return circleArea(item.radius ?? 0);
  if (item.kind === "rectangle" && !item.rotation) return boxArea(item.points[0], item.points[1]);
  return isZone(item.kind) ? ringArea(ringOf(item)) : 0;
}
/** Length of a line, or the way around a zone. */
export function lengthOf(item: Annotation): number {
  if (item.kind === "line") return pathLength(item.points);
  if (item.kind === "rectangle" && !item.rotation) {
    const [[lng1, lat1], [lng2, lat2]] = item.points;
    return parallelLength(lat1, lng2 - lng1) + parallelLength(lat2, lng2 - lng1) + 2 * distance([lng1, lat1], [lng1, lat2]);
  }
  if (item.kind === "point") return 0;
  const ring = ringOf(item);
  return pathLength([...ring, ring[0]]);
}
/** Where the name is written: the middle of a zone, the end of a line. */
export function anchorOf(item: Annotation): LngLat {
  if (item.kind === "point" || item.kind === "circle") return item.points[0];
  if (item.kind === "line") return item.points[item.points.length - 1];
  if (item.kind === "rectangle" && item.rotation) return midpoint(item.points[0], item.points[1]);
  if (item.kind === "rectangle") return [wrapLongitude((item.points[0][0] + item.points[1][0]) / 2), (item.points[0][1] + item.points[1][1]) / 2];
  const rad = Math.PI / 180;
  const [x, y, z] = item.points.reduce(([sx, sy, sz], [lng, lat]) => [
    sx + Math.cos(lat * rad) * Math.cos(lng * rad), sy + Math.cos(lat * rad) * Math.sin(lng * rad), sz + Math.sin(lat * rad)], [0, 0, 0]);
  return [Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad];
}

/** The shape being drawn once the pointer is at the last of `points`; null while there is nothing to show. */
export function shapeFrom(tool: AnnotationTool, points: LngLat[]): Pick<Annotation, "kind" | "points" | "radius"> | null {
  if (!points.length || tool === "select") return null;
  if (tool === "point" || tool === "coordinates") return { kind: "point", points: [points[0]] };
  if (points.length < 2) return null;
  const last = points[points.length - 1];
  if (tool === "circle") {
    const radius = distance(points[0], last);
    return radius > 0 ? { kind: "circle", points: [points[0]], radius } : null;
  }
  if (tool === "rectangle") {
    const corners = rectangleCorners(points[0], last);
    return corners[0][0] === corners[1][0] || corners[0][1] === corners[1][1] ? null : { kind: "rectangle", points: corners };
  }
  if (tool === "measure") return { kind: "line", points };
  return points.length < 3 ? null : { kind: "polygon", points };
}

/** A rectangle turned to `rotation` degrees around its centre; 0 puts its sides back on parallels and meridians. */
export function setRotation(item: Annotation, rotation: number): Annotation {
  const angle = ((rotation + 180) % 360 + 360) % 360 - 180;
  const { rotation: current = 0, ...rest } = item;
  if (item.kind !== "rectangle" || angle === current) return item;
  const center = anchorOf(item);
  const [first, second] = item.points.map(([lng, lat]) => {
    const { distance: half, bearing } = inverse(center, [wrapLongitude(lng), lat]);
    return destination(center, bearing + angle - current, half);
  });
  return angle === 0 ? { ...rest, points: rectangleCorners(first, second) } : { ...item, rotation: angle, points: [first, second] };
}
/** The rectangle turned as the pointer goes from `from` to `to` around its centre. Always from the shape at the start of the drag. */
export function rotateBy(item: Annotation, from: LngLat, to: LngLat): Annotation {
  const center = anchorOf(item);
  return setRotation(item, (item.rotation ?? 0) + inverse(center, to).bearing - inverse(center, from).bearing);
}

export type Handle = { type: "vertex" | "midpoint"; index: number; position: LngLat };
/** What can be dragged on a selected annotation. A midpoint adds a vertex after `index`. */
export function handlesOf(item: Annotation): Handle[] {
  const vertex = (position: LngLat, index: number): Handle => ({ type: "vertex", index, position });
  if (item.kind === "point") return [];
  if (item.kind === "circle") return [vertex(item.points[0], 0), vertex(destination(item.points[0], 90, item.radius ?? 0), 1)];
  if (item.kind === "rectangle") return ringOf(item).map(vertex);
  const ends = item.kind === "polygon" ? [...item.points, item.points[0]] : item.points;
  return [
    ...item.points.map(vertex),
    ...ends.slice(1).map((point, index): Handle => ({ type: "midpoint", index, position: midpoint(ends[index], point) })),
  ];
}
/** `item` with one handle dragged to `to`. Always from the shape at the start of the drag. */
export function moveHandle(item: Annotation, handle: Pick<Handle, "type" | "index">, to: LngLat): Annotation {
  if (item.kind === "circle") {
    if (handle.index === 0) return { ...item, points: [to] };
    return { ...item, radius: Math.max(0.1, distance(item.points[0], to)) };
  }
  if (item.kind === "rectangle" && item.rotation) {
    const opposite = ringOf(item)[(handle.index + 2) % 4];
    return distance(opposite, to) > 0 ? { ...item, points: [opposite, to] } : item;
  }
  if (item.kind === "rectangle") {
    const corners = rectangleCorners(ringOf(item)[(handle.index + 2) % 4], to);
    return corners[0][0] === corners[1][0] || corners[0][1] === corners[1][1] ? item : { ...item, points: corners };
  }
  const points = [...item.points];
  points.splice(handle.type === "midpoint" ? handle.index + 1 : handle.index, handle.type === "midpoint" ? 0 : 1, to);
  return { ...item, points };
}
export const canRemoveVertex = (item: Annotation): boolean =>
  (item.kind === "line" && item.points.length > 2) || (item.kind === "polygon" && item.points.length > 3);
export const removeVertex = (item: Annotation, index: number): Annotation =>
  canRemoveVertex(item) ? { ...item, points: item.points.filter((_, position) => position !== index) } : item;

/** Moves the whole annotation as if grabbed at `from` and dropped at `to`: sizes are kept. */
export function translate(item: Annotation, from: LngLat, to: LngLat): Annotation {
  if (item.kind === "rectangle" && item.rotation) {
    // Around its centre, so the angle to the north is kept.
    const center = anchorOf(item), offset = inverse(from, center);
    const target = destination(to, offset.bearing, offset.distance);
    return { ...item, points: item.points.map((point) => {
      const { distance: half, bearing } = inverse(center, point);
      return destination(target, bearing, half);
    }) };
  }
  if (item.kind === "rectangle") {
    const lats = item.points.map((point) => point[1]);
    const Δlat = Math.max(-89.9 - Math.min(...lats), Math.min(89.9 - Math.max(...lats), to[1] - from[1]));
    const [first, second] = item.points;
    const lng = wrapLongitude(first[0] + to[0] - from[0]);
    return { ...item, points: [[lng, first[1] + Δlat], [lng + second[0] - first[0], second[1] + Δlat]] };
  }
  return { ...item, points: item.points.map((point) => {
    const { distance: length, bearing } = inverse(from, point);
    return destination(to, bearing, length);
  }) };
}

// ── Texts ──

export function formatDistance(metres: number): string {
  if (metres < 10) return `${metres.toFixed(1)} m`;
  if (metres < 1000) return `${Math.round(metres)} m`;
  const km = metres / 1000;
  return `${km.toLocaleString("en", { maximumFractionDigits: km < 100 ? 2 : km < 1000 ? 1 : 0 })} km`;
}
export function formatArea(squareMetres: number): string {
  if (squareMetres < 10_000) return `${squareMetres.toLocaleString("en", { maximumFractionDigits: 0 })} m²`;
  if (squareMetres < 1_000_000) return `${(squareMetres / 10_000).toLocaleString("en", { maximumFractionDigits: 2 })} ha`;
  const km2 = squareMetres / 1_000_000;
  return `${km2.toLocaleString("en", { maximumFractionDigits: km2 < 100 ? 2 : 0 })} km²`;
}
export function formatCoordinates([lng, lat]: LngLat, format: CoordinateFormat = "decimal"): string {
  if (format === "decimal") return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  const sexagesimal = (value: number, positive: string, negative: string) => {
    // Rounded first, so 59.96″ carries over to the minutes instead of reading 60.0″.
    const tenths = Math.round(Math.abs(value) * 36_000);
    const pad = (part: number, size = 2) => String(part).padStart(size, "0");
    return `${Math.floor(tenths / 36_000)}°${pad(Math.floor(tenths / 600) % 60)}′${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}″${value < 0 ? negative : positive}`;
  };
  return `${sexagesimal(lat, "N", "S")} ${sexagesimal(lng, "E", "W")}`;
}
/** Reads "48.8566, 2.3522" (latitude first, as copied from the map); null when it is not a position. */
export function parseCoordinates(text: string): LngLat | null {
  const match = /^\s*([-+]?\d+(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!match) return null;
  const [lat, lng] = [Number(match[1]), Number(match[2])];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lng, lat] : null;
}
/** What is written next to an annotation on the map; empty for nothing. */
export function labelOf(item: Annotation, format: CoordinateFormat): string {
  const detail = !item.details ? "" : item.kind === "point" ? formatCoordinates(item.points[0], format)
    : item.kind === "line" ? formatDistance(lengthOf(item))
      : item.kind === "circle" ? `r ${formatDistance(item.radius ?? 0)} · ${formatArea(areaOf(item))}` : formatArea(areaOf(item));
  return [item.name, detail].filter(Boolean).join("\n");
}

// ── File: a GeoJSON FeatureCollection, so other mapping tools read it ──

const round = (value: number) => Number(value.toFixed(7));
const position = ([lng, lat]: LngLat): LngLat => [round(lng), round(lat)];

export function toFeature(item: Annotation): Record<string, unknown> {
  const { kind, name, note, color, details, hidden } = item;
  const ring = isZone(kind) ? ringOf(item).map(position) : [];
  return {
    type: "Feature", id: item.id,
    properties: {
      ...item.other, kind, name, note, color, details, hidden,
      // GeoJSON has no circle: drawn as a polygon for other tools, and rebuilt here from these two.
      ...(kind === "circle" ? { center: position(item.points[0]), radius: round(item.radius ?? 0) } : {}),
      ...(kind === "rectangle" && item.rotation ? { rotation: round(item.rotation) } : {}),
    },
    geometry: kind === "point" ? { type: "Point", coordinates: position(item.points[0]) }
      : kind === "line" ? { type: "LineString", coordinates: item.points.map(position) }
        : { type: "Polygon", coordinates: [[...ring, ring[0]]] },
  };
}
export const serializeMap = (document: MapDocument): string =>
  `${JSON.stringify({ type: "FeatureCollection", features: [...document.annotations.map(toFeature), ...document.unsupported] }, null, 2)}\n`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const readPosition = (value: unknown): LngLat | null =>
  Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1]) && Math.abs(value[1]) <= 90 ? [wrapLongitude(value[0]), value[1]] : null;
const readPositions = (value: unknown, minimum: number): LngLat[] | null => {
  if (!Array.isArray(value) || value.length < minimum) return null;
  const points = value.map(readPosition);
  return points.every((point) => point !== null) ? points as LngLat[] : null;
};

function readShape(geometry: Record<string, unknown>, properties: Record<string, unknown>): Pick<Annotation, "kind" | "points" | "radius" | "rotation"> | null {
  if (geometry.type === "Point") {
    const point = readPosition(geometry.coordinates);
    return point && { kind: "point", points: [point] };
  }
  if (geometry.type === "LineString") {
    const points = readPositions(geometry.coordinates, 2);
    return points && { kind: "line", points };
  }
  if (geometry.type !== "Polygon" || !Array.isArray(geometry.coordinates) || geometry.coordinates.length !== 1) return null;
  const ring = readPositions(geometry.coordinates[0], 4);
  if (!ring) return null;
  const center = readPosition(properties.center);
  if (properties.kind === "circle" && center && typeof properties.radius === "number" && properties.radius > 0) return { kind: "circle", points: [center], radius: properties.radius };
  if (properties.kind === "rectangle" && ring.length === 5 && typeof properties.rotation === "number" && Number.isFinite(properties.rotation) && properties.rotation !== 0) {
    return { kind: "rectangle", points: [ring[0], ring[2]], rotation: properties.rotation };
  }
  if (properties.kind === "rectangle" && ring.length === 5) return { kind: "rectangle", points: rectangleCorners(ring[0], ring[2]) };
  return { kind: "polygon", points: ring.slice(0, -1) };
}

const OWN_PROPERTIES = new Set(["kind", "name", "note", "color", "details", "hidden", "center", "radius", "rotation"]);
export function parseMap(text: string): MapDocument {
  let source: unknown;
  try { source = JSON.parse(text); } catch { throw new Error("This map file is not valid JSON."); }
  if (!isRecord(source) || source.type !== "FeatureCollection" || !Array.isArray(source.features)) throw new Error("This file is not a map (GeoJSON FeatureCollection).");
  const document: MapDocument = { annotations: [], unsupported: [] };
  const ids = new Set<string>();
  for (const feature of source.features as unknown[]) {
    const properties = isRecord(feature) && isRecord(feature.properties) ? feature.properties : {};
    const shape = isRecord(feature) && isRecord(feature.geometry) ? readShape(feature.geometry, properties) : null;
    if (!shape || !isRecord(feature)) { document.unsupported.push(feature); continue; }
    const { name, note, color, details, hidden } = properties;
    const other = Object.fromEntries(Object.entries(properties).filter(([key]) => !OWN_PROPERTIES.has(key)));
    const wanted = typeof feature.id === "string" || typeof feature.id === "number" ? String(feature.id) : "";
    const id = wanted && !ids.has(wanted) ? wanted : newId();
    ids.add(id);
    document.annotations.push({
      ...shape, id,
      name: typeof name === "string" ? name : "",
      note: typeof note === "string" ? note : "",
      color: typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : ANNOTATION_COLORS[0],
      details: typeof details === "boolean" ? details : shape.kind === "line",
      hidden: hidden === true,
      ...(Object.keys(other).length ? { other } : {}),
    });
  }
  return document;
}
