import { apiRequest } from "./http";
import { apiUrl } from "../config/api";

/** Files of the Assets space (Files → Assets): 3D models, images, videos… that apps can use. */
export type AssetKind = "model" | "image" | "video" | "audio" | "document" | "other";
export type Asset = {
  /** Relative to the Assets space, e.g. models/iss/iss.glb. */
  path: string; name: string; folder: string; kind: AssetKind; extension: string; size: number; modified: string;
  /** Signed link (/api/assets/f/…), loaded without a session header: use `assetHref` for a full URL. */
  url: string;
};

export const fetchAssets = (kind?: AssetKind): Promise<{ assets: Asset[]; truncated: boolean }> =>
  apiRequest(`/assets${kind ? `?kind=${kind}` : ""}`);

/** The URL an <img>, <video> or Cesium model loads an asset from. */
export const assetHref = (asset: Pick<Asset, "url">): string => apiUrl(asset.url.replace(/^\/api(?=\/)/, ""));

const KINDS: Record<string, AssetKind> = {
  glb: "model", gltf: "model", obj: "model", fbx: "model", stl: "model", ply: "model", dae: "model", usdz: "model", "3ds": "model", czml: "model",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", svg: "image", avif: "image", bmp: "image", ktx2: "image", hdr: "image",
  mp4: "video", webm: "video", mov: "video", mkv: "video",
  mp3: "audio", wav: "audio", ogg: "audio", flac: "audio", m4a: "audio",
  pdf: "document", txt: "document", md: "document", json: "document", csv: "document", geojson: "document", kml: "document", kmz: "document",
};
/** The kind of a file from its extension, as the server classifies assets. */
export const assetKindOf = (name: string): AssetKind => KINDS[name.split(".").pop()?.toLowerCase() ?? ""] ?? "other";
export const ASSET_KIND_LABELS: Record<AssetKind, string> = { model: "3D models", image: "Images", video: "Videos", audio: "Audio", document: "Documents", other: "Other" };

// ── Bindings: models and images joined to data rows ──

export type BindingTarget = "orbits" | "locations";
export type ConditionOperator = "equals" | "not-equals" | "contains" | "not-contains" | "starts-with" | "ends-with" | "like" | "in" | "matches";
export type BindingCondition = { column: string; operator: ConditionOperator; value: string };
export type BindingWhere = { match: "all" | "any"; conditions: BindingCondition[] };
export type AssetBinding = BindingWhere & {
  id: string; asset: string; target: BindingTarget; graphId?: string; nodeId?: string;
  /** Models: minimum size in pixels; images: width in pixels. */
  size: number;
  /** Models only: scale of the model. */
  scale: number;
  label?: string; created: string; updated: string;
  kind: AssetKind; url: string | null; missing: boolean;
  /** What one copy of a model draws; null for an image or when unknown. */
  triangles: number | null;
};
export type AssetBindingInput = BindingWhere & Pick<AssetBinding, "asset" | "target" | "size" | "scale"> & { graphId?: string; nodeId?: string; label?: string };

export const CONDITION_OPERATORS: { value: ConditionOperator; label: string }[] = [
  { value: "equals", label: "=" }, { value: "not-equals", label: "≠" }, { value: "like", label: "is like (*)" }, { value: "contains", label: "contains" }, { value: "not-contains", label: "doesn't contain" },
  { value: "starts-with", label: "starts with" }, { value: "ends-with", label: "ends with" }, { value: "in", label: "is one of" }, { value: "matches", label: "matches regex" },
];

export const operatorLabel = (value: string) => CONDITION_OPERATORS.find((item) => item.value === value)?.label.replace(" (*)", "") ?? value;
/** A where clause in words: `name is like "STARLINK*" or noradId = "25544"`. */
export const describeWhere = (where: BindingWhere, empty = "every row") => where.conditions.length === 0 ? empty
  : where.conditions.map((condition) => `${condition.column} ${operatorLabel(condition.operator)} ${condition.value ? `"${condition.value}"` : "(empty)"}`)
    .join(where.match === "any" ? " or " : " and ");

export const fetchAssetBindings = (asset?: string): Promise<AssetBinding[]> =>
  apiRequest(`/assets/bindings${asset ? `?${new URLSearchParams({ asset })}` : ""}`);
export const createAssetBinding = (input: AssetBindingInput): Promise<AssetBinding> => apiRequest("/assets/bindings", { method: "POST", body: input });
export const updateAssetBinding = (id: string, input: Partial<AssetBindingInput>): Promise<AssetBinding> =>
  apiRequest(`/assets/bindings/${encodeURIComponent(id)}`, { method: "PUT", body: input });
export const deleteAssetBinding = (id: string): Promise<void> => apiRequest(`/assets/bindings/${encodeURIComponent(id)}`, { method: "DELETE" });

export type BindingMatch = { type: BindingTarget; total: number; matched: number; sample: { name: string; id: string; detail: string }[] };
/** How many rows of one Orbits / Locations output a where clause joins, with the first ones. */
export const previewBindingMatch = (graphId: string, nodeId: string, where: BindingWhere): Promise<BindingMatch> =>
  apiRequest(`/graphs/${encodeURIComponent(graphId)}/outputs/${encodeURIComponent(nodeId)}/match`, { method: "POST", body: where });

// Same where clause as the server (assets.bindings.ts): Globe joins the rows it already has.
const text = (value: unknown): string => value === null || value === undefined ? "" : String(value).trim().toLocaleLowerCase();
const numeric = (value: string): number | null => value !== "" && /^[-+]?\d+(\.\d+)?$/.test(value) ? Number(value) : null;
const same = (cell: string, wanted: string) => { const a = numeric(cell), b = numeric(wanted); return a !== null && b !== null ? a === b : cell === wanted; };
const patterns = new Map<string, RegExp | null>();
const pattern = (source: string): RegExp | null => {
  if (!patterns.has(source)) { let compiled: RegExp | null = null; try { compiled = new RegExp(source, "i"); } catch { compiled = null; } patterns.set(source, compiled); }
  return patterns.get(source) ?? null;
};
/** `STARLINK*`: * is any text, ? any one character; without either, the whole text must be equal. */
const wildcard = (value: string) => `^${value.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*+/g, ".*").replace(/\?/g, ".")}$`;
export function conditionHolds(row: Record<string, unknown>, condition: BindingCondition): boolean {
  const cell = text(row[condition.column]);
  const wanted = text(condition.value);
  switch (condition.operator) {
    case "equals": return same(cell, wanted);
    case "not-equals": return !same(cell, wanted);
    case "contains": return cell.includes(wanted);
    case "not-contains": return !cell.includes(wanted);
    case "starts-with": return cell.startsWith(wanted);
    case "ends-with": return cell.endsWith(wanted);
    case "like": return pattern(wildcard(wanted))?.test(cell) ?? false;
    case "in": return wanted.split(",").map((item) => item.trim()).filter(Boolean).some((item) => same(cell, item));
    case "matches": return pattern(condition.value)?.test(String(row[condition.column] ?? "")) ?? false;
    default: return false;
  }
}
export const rowMatches = (row: Record<string, unknown>, where: BindingWhere): boolean => !where.conditions.length ? true
  : where.match === "any" ? where.conditions.some((condition) => conditionHolds(row, condition)) : where.conditions.every((condition) => conditionHolds(row, condition));
