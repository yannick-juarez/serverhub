import path from 'node:path';
import { readWhere, rowMatches } from '../assets/assets.bindings';
import { assetKind, environmentAssetUrl, modelTriangles, resolveAsset } from '../assets/assets.service';
import { configValue } from './graphs.catalog';

type Row = Record<string, unknown>;

/**
 * "Attach 3D model": the objects in orbit, or the trajectories, that pass a condition get a model of Assets, the others pass unchanged. Put in
 * series, each node adds its own model; when several match an object, the last one wins.
 */
export const MODEL_COLUMNS = ['model', 'modelSize', 'modelScale', 'modelMax', 'modelTriangles'] as const;

export const TRAJECTORY_MODEL_COLUMNS = ['model', 'modelSize', 'modelScale', 'modelHeading', 'modelTriangles'] as const;

/** Triangles Globe draws at most for the models of all its objects in orbit (same value in globe/attachments.ts). */
export const TRIANGLE_BUDGET = 2_000_000;

/** What Cesium displays; other model formats of Assets can be stored, not drawn. */
const DRAWABLE = new Set(['.glb', '.gltf']);

/** `kind`: orbits.model or trajectories.model (few objects, so no maximum; it turns the model instead). Settings that make no sense throw; a model not chosen yet, or gone, only warns: the objects still come through. */
export async function attachModel(environmentId: string, kind: 'orbits.model' | 'trajectories.model', config: Row, rows: Row[], warnings: string[]): Promise<Row[]> {
  const node = { kind, config };
  const where = readWhere(configValue(node, 'where'));
  const number = (key: string, label: string, min: number, max: number): number => {
    const value = Number(configValue(node, key));
    if (!Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be between ${min} and ${max}.`);
    return value;
  };
  const modelSize = number('size', 'Minimum size', 4, 512);
  const modelScale = number('scale', 'Scale', 0.001, 100_000);
  const own: Row = kind === 'orbits.model' ? { modelMax: number('maxInstances', 'Max instances', 1, 200) } : { modelHeading: number('heading', 'Turn', -360, 360) };
  const model = typeof config.asset === 'string' ? config.asset.trim().replace(/^\/+/, '') : '';
  if (!model) { warnings.push('Choose a 3D model: the objects pass unchanged.'); return rows; }
  if (assetKind(model) !== 'model' || !DRAWABLE.has(path.extname(model).toLowerCase())) throw new Error('Globe draws glTF models only: choose a .glb or .gltf file.');
  let triangles: number | null;
  try { triangles = await modelTriangles(await resolveAsset(environmentId, model)); } catch (error) { warnings.push(`${model}: ${(error as Error).message} The objects pass unchanged.`); return rows; }
  let matched = 0;
  const result = rows.map((row) => {
    if (!rowMatches(row, where)) return row;
    matched++;
    return { ...row, model, modelSize, modelScale, ...own, modelTriangles: triangles };
  });
  if (!matched && rows.length) warnings.push('No object passes the condition: this model is attached to nothing.');
  if (kind !== 'orbits.model') return result;
  const modelMax = own.modelMax as number;
  const total = matched * (triangles ?? 0);
  if (matched > modelMax || total > TRIANGLE_BUDGET) {
    const count = (value: number) => value.toLocaleString('en');
    warnings.push(`${count(matched)} objects get this model${total ? ` (${count(total)} triangles)` : ''}, over the limit of ${matched > modelMax
      ? `${count(modelMax)} instances` : `${count(TRIANGLE_BUDGET)} triangles`}: Globe draws it only on the active and tracked ones, the others are points. Narrow the condition, or filter in Globe, to see them all.`);
  }
  return result;
}

/** Signed links of the models a page of rows names, by asset path (not repeated on thousands of rows). */
export function modelLinks(environmentId: string, rows: Row[]): Record<string, string> {
  const links: Record<string, string> = {};
  for (const { model } of rows) {
    if (typeof model !== 'string' || !model || links[model]) continue;
    const url = environmentAssetUrl(environmentId, model);
    if (url) links[model] = url;
  }
  return links;
}
