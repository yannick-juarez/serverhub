import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { STORAGE_DIR } from '../storage/paths';
import { assetsRoot, isInsideFolder } from '../files/files.service';
import { AssetError, assetKind, assetUrl, modelTriangles, resolveAsset, type AssetKind } from './assets.service';

/**
 * Asset bindings join a 3D model or an image of Assets to data rows: the rows of an Orbits or Locations output (of one
 * graph output, or of every output of that type) that pass a where clause. Globe then draws the model, or the image,
 * on each joined object, e.g. a Dragon model on the rows whose name contains "DRAGON".
 */

export type BindingTarget = 'orbits' | 'locations';
export type ConditionOperator = 'equals' | 'not-equals' | 'contains' | 'not-contains' | 'starts-with' | 'ends-with' | 'like' | 'in' | 'matches';
export type BindingCondition = { column: string; operator: ConditionOperator; value: string };
export type AssetBinding = {
  id: string;
  /** Path of the asset inside Assets, e.g. models/iss/scene.gltf. */
  asset: string;
  target: BindingTarget;
  /** One graph output; both empty means every output of the target type. */
  graphId?: string;
  nodeId?: string;
  /** all: every condition must hold (AND); any: at least one (OR). No condition joins every row. */
  match: 'all' | 'any';
  conditions: BindingCondition[];
  /** Models: drawn at least this many pixels big, and scaled by `scale`. Images: drawn this many pixels wide. */
  size: number;
  scale: number;
  label?: string;
  created: string;
  updated: string;
};
/** `triangles`: what one copy of a model draws, null for an image or when unknown. */
export type ResolvedBinding = AssetBinding & { kind: AssetKind; url: string | null; missing: boolean; triangles: number | null };

export const CONDITION_OPERATORS: ConditionOperator[] = ['equals', 'not-equals', 'contains', 'not-contains', 'starts-with', 'ends-with', 'like', 'in', 'matches'];
const BINDABLE: AssetKind[] = ['model', 'image'];
const MAX_BINDINGS = 500;
const MAX_CONDITIONS = 20;
const MAX_PATTERN = 200;
const BINDINGS_FILE = () => path.join(STORAGE_DIR, 'asset-bindings.json');

// ── Where clause ──

const text = (value: unknown): string => value === null || value === undefined ? '' : String(value).trim().toLocaleLowerCase();
const numeric = (value: string): number | null => value !== '' && /^[-+]?\d+(\.\d+)?$/.test(value) ? Number(value) : null;
const patterns = new Map<string, RegExp | null>();
function pattern(source: string): RegExp | null {
  if (!patterns.has(source)) {
    let compiled: RegExp | null = null;
    try { compiled = new RegExp(source, 'i'); } catch { compiled = null; }
    if (patterns.size > 200) patterns.clear();
    patterns.set(source, compiled);
  }
  return patterns.get(source) ?? null;
}
/** `STARLINK*`: * is any text, ? any one character; without either, the whole text must be equal. */
const wildcard = (value: string) => `^${value.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`;
const same = (cell: string, wanted: string): boolean => {
  const a = numeric(cell), b = numeric(wanted);
  return a !== null && b !== null ? a === b : cell === wanted;
};

/** Whether a row passes one condition. Text compares without case; "00123" equals 123 for numbers. */
export function conditionHolds(row: Record<string, unknown>, condition: BindingCondition): boolean {
  const cell = text(row[condition.column]);
  const wanted = text(condition.value);
  switch (condition.operator) {
    case 'equals': return same(cell, wanted);
    case 'not-equals': return !same(cell, wanted);
    case 'contains': return cell.includes(wanted);
    case 'not-contains': return !cell.includes(wanted);
    case 'starts-with': return cell.startsWith(wanted);
    case 'ends-with': return cell.endsWith(wanted);
    case 'like': return pattern(wildcard(wanted))?.test(cell) ?? false;
    case 'in': return wanted.split(',').map((item) => item.trim()).filter(Boolean).some((item) => same(cell, item));
    case 'matches': return pattern(condition.value)?.test(String(row[condition.column] ?? '')) ?? false;
    default: return false;
  }
}

export function rowMatches(row: Record<string, unknown>, where: Pick<AssetBinding, 'match' | 'conditions'>): boolean {
  if (!where.conditions.length) return true;
  return where.match === 'any' ? where.conditions.some((condition) => conditionHolds(row, condition)) : where.conditions.every((condition) => conditionHolds(row, condition));
}

/** A where clause from a request body: `{ match, conditions: [{ column, operator, value }] }`. */
export function readWhere(input: unknown): Pick<AssetBinding, 'match' | 'conditions'> {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const match = body.match === undefined ? 'all' : body.match;
  if (match !== 'all' && match !== 'any') throw new AssetError('match must be "all" or "any".');
  const raw = body.conditions === undefined ? [] : body.conditions;
  if (!Array.isArray(raw) || raw.length > MAX_CONDITIONS) throw new AssetError(`conditions must be a list of at most ${MAX_CONDITIONS}.`);
  const conditions = raw.map((item, index): BindingCondition => {
    const condition = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const column = typeof condition.column === 'string' ? condition.column.trim() : '';
    const operator = condition.operator as ConditionOperator;
    const value = typeof condition.value === 'string' ? condition.value : typeof condition.value === 'number' ? String(condition.value) : '';
    if (!column || column.length > 100) throw new AssetError(`Condition ${index + 1}: choose a column.`);
    if (!CONDITION_OPERATORS.includes(operator)) throw new AssetError(`Condition ${index + 1}: unknown operator.`);
    if (value.length > MAX_PATTERN) throw new AssetError(`Condition ${index + 1}: the value is too long.`);
    if (operator === 'matches' && !pattern(value)) throw new AssetError(`Condition ${index + 1}: invalid regular expression.`);
    return { column, operator, value };
  });
  return { match, conditions };
}

// ── Storage ──

let queue: Promise<unknown> = Promise.resolve();
/** Writes are queued so two quick saves never lose one another. */
function serialized<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

async function load(): Promise<AssetBinding[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(BINDINGS_FILE(), 'utf8')) as { bindings?: AssetBinding[] };
    return Array.isArray(parsed.bindings) ? parsed.bindings : [];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}
async function save(bindings: AssetBinding[]): Promise<void> {
  const file = BINDINGS_FILE();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify({ bindings }, null, 2));
  await fs.rename(temporary, file);
}

/** The asset's path inside Assets, checked: it must exist, be a model or an image, and stay inside Assets. */
async function checkAsset(environmentId: string, input: unknown): Promise<string> {
  const asset = typeof input === 'string' ? input.trim().replace(/^\/+/, '') : '';
  if (asset && !BINDABLE.includes(assetKind(asset))) throw new AssetError('Only 3D models and images can be joined to data.');
  await resolveAsset(environmentId, asset);
  return asset;
}

function readBinding(input: unknown, existing?: AssetBinding): Omit<AssetBinding, 'id' | 'created' | 'updated' | 'asset'> {
  const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const target = body.target ?? existing?.target;
  if (target !== 'orbits' && target !== 'locations') throw new AssetError('target must be "orbits" or "locations".');
  const graphId = typeof body.graphId === 'string' && body.graphId ? body.graphId : undefined;
  const nodeId = typeof body.nodeId === 'string' && body.nodeId ? body.nodeId : undefined;
  if (Boolean(graphId) !== Boolean(nodeId)) throw new AssetError('Give both graphId and nodeId, or neither (every output).');
  const number = (key: 'size' | 'scale', fallback: number, min: number, max: number): number => {
    const value = body[key] === undefined ? existing?.[key] ?? fallback : Number(body[key]);
    if (!Number.isFinite(value) || value < min || value > max) throw new AssetError(`${key} must be between ${min} and ${max}.`);
    return value;
  };
  const label = typeof body.label === 'string' ? body.label.trim().slice(0, 100) : existing?.label;
  return { target, graphId, nodeId, ...readWhere(body), size: number('size', 48, 4, 512), scale: number('scale', 1, 0.001, 100000), label: label || undefined };
}

async function resolve(bindings: AssetBinding[]): Promise<ResolvedBinding[]> {
  const root = await assetsRoot();
  return Promise.all(bindings.map(async (binding) => {
    let missing = false;
    let triangles: number | null = null;
    try {
      const real = await fs.realpath(path.join(root, binding.asset));
      missing = !isInsideFolder(await fs.realpath(root), real);
      if (!missing && assetKind(binding.asset) === 'model') triangles = await modelTriangles(real);
    } catch { missing = true; }
    const folder = path.posix.dirname(binding.asset);
    return { ...binding, kind: assetKind(binding.asset), missing, triangles,
      url: missing ? null : assetUrl(folder === '.' ? '' : folder, path.posix.basename(binding.asset)) };
  }));
}

/** Every binding with its asset's signed link (`missing` when the file was moved or deleted), optionally of one asset. */
export async function listBindings(asset?: string): Promise<ResolvedBinding[]> {
  const bindings = await load();
  return resolve(asset ? bindings.filter((binding) => binding.asset === asset) : bindings);
}

export function createBinding(environmentId: string, input: unknown): Promise<ResolvedBinding> {
  return serialized(async () => {
    const asset = await checkAsset(environmentId, (input as Record<string, unknown> | null)?.asset);
    const bindings = await load();
    if (bindings.length >= MAX_BINDINGS) throw new AssetError(`At most ${MAX_BINDINGS} bindings.`);
    const now = new Date().toISOString();
    const binding: AssetBinding = { id: randomUUID(), asset, ...readBinding(input), created: now, updated: now };
    await save([...bindings, binding]);
    return (await resolve([binding]))[0];
  });
}

export function updateBinding(environmentId: string, id: string, input: unknown): Promise<ResolvedBinding> {
  return serialized(async () => {
    const bindings = await load();
    const index = bindings.findIndex((binding) => binding.id === id);
    if (index < 0) throw new AssetError('Binding not found.', 404);
    const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const asset = body.asset === undefined ? bindings[index].asset : await checkAsset(environmentId, body.asset);
    const binding: AssetBinding = { ...bindings[index], asset, ...readBinding(input, bindings[index]), updated: new Date().toISOString() };
    bindings[index] = binding;
    await save(bindings);
    return (await resolve([binding]))[0];
  });
}

export function deleteBinding(id: string): Promise<void> {
  return serialized(async () => {
    const bindings = await load();
    if (!bindings.some((binding) => binding.id === id)) throw new AssetError('Binding not found.', 404);
    await save(bindings.filter((binding) => binding.id !== id));
  });
}
