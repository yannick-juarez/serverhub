import { createHmac, timingSafeEqual } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { config } from '../../config/env';
import { hasServerAccess } from '../environments/environments.service';
import { assetsRoot, environmentAssets, isEnvironmentsFolder, isInsideFolder } from '../files/files.service';

/**
 * Assets: files uploaded into the Assets space of Files (3D models, images, videos…) for apps to use, e.g. a glTF
 * model of the ISS in Globe. Each asset comes with a capability link, `/api/assets/f/<folder token>/<path>`, that
 * <img>, <video> or Cesium load without a session header. The token signs the asset's folder, not the file, so a
 * .gltf finds the .bin and textures it names next to it (relative URLs resolve inside the same signed folder).
 */

export type AssetKind = 'model' | 'image' | 'video' | 'audio' | 'document' | 'other';
export type Asset = { path: string; name: string; folder: string; kind: AssetKind; extension: string; size: number; modified: string; url: string };

const KINDS: Record<string, AssetKind> = {
  glb: 'model', gltf: 'model', obj: 'model', fbx: 'model', stl: 'model', ply: 'model', dae: 'model', usdz: 'model', '3ds': 'model', czml: 'model',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', bmp: 'image', ktx2: 'image', hdr: 'image',
  mp4: 'video', webm: 'video', mov: 'video', mkv: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', m4a: 'audio',
  pdf: 'document', txt: 'document', md: 'document', json: 'document', csv: 'document', geojson: 'document', kml: 'document', kmz: 'document',
};
/** Model parts listed with their model, not as assets of their own. */
const COMPANIONS = new Set(['bin']);
const MAX_ASSETS = 5000;
const MAX_DEPTH = 8;

export const ASSET_LINK_PREFIX = '/api/assets/f/';

export class AssetError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

/** A key derived from the session secret: an asset link is never a session token, nor a photo link. */
const key = (): string => createHmac('sha256', config.jwt.secret).update('serverhub-asset-folder').digest('hex');
const sign = (payload: string): string => createHmac('sha256', key()).update(payload).digest('base64url');

/** Token for a folder of Assets, relative to the Assets root ('' is the root). */
export function folderToken(folder: string): string {
  const payload = Buffer.from(folder || '.').toString('base64url');
  return `${payload}.${sign(payload)}`;
}

function readFolderToken(token: string): string | null {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const folder = Buffer.from(payload, 'base64url').toString('utf8');
  return folder === '.' ? '' : folder;
}

const encodePath = (relative: string) => relative.split('/').map(encodeURIComponent).join('/');
export const assetUrl = (folder: string, name: string) => `${ASSET_LINK_PREFIX}${folderToken(folder)}/${encodePath(name)}`;
/**
 * The link of an asset by its path in the environment's own Assets, or null for a path that cannot be one: these paths come
 * from graph rows, and signing any of them would open the folder of another environment.
 */
export function environmentAssetUrl(environmentId: string, asset: string): string | null {
  const parts = asset.split('/');
  if (parts.some((part) => !part || part.startsWith('.') || /[\\\0]/.test(part))) return null;
  const common = hasServerAccess(environmentId);
  if (common && parts[0] === 'environments') return null;
  return assetUrl([...(common ? [] : ['environments', environmentId]), ...parts.slice(0, -1)].join('/'), parts.at(-1)!);
}
export const assetKind = (name: string): AssetKind => KINDS[path.extname(name).slice(1).toLowerCase()] ?? 'other';

/** Every asset of an environment (hidden files and model companions left out), optionally of one kind, newest first. */
export async function listAssets(environmentId: string, kind?: AssetKind): Promise<{ assets: Asset[]; truncated: boolean }> {
  const root = await environmentAssets(environmentId);
  /** Links are signed for a folder of the whole Assets space. */
  const prefix = path.relative(await fs.realpath(await assetsRoot()), root).split(path.sep).join('/');
  const assets: Asset[] = [];
  let truncated = false;
  const walk = async (folder: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || truncated) return;
    const entries = await fs.readdir(path.join(root, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const relative = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { if (!(await isEnvironmentsFolder(path.join(root, relative)))) await walk(relative, depth + 1); continue; }
      if (!entry.isFile()) continue;
      const extension = path.extname(entry.name).slice(1).toLowerCase();
      if (COMPANIONS.has(extension)) continue;
      const entryKind = assetKind(entry.name);
      if (kind && entryKind !== kind) continue;
      if (assets.length >= MAX_ASSETS) { truncated = true; return; }
      const stat = await fs.stat(path.join(root, relative)).catch(() => null);
      if (!stat) continue;
      assets.push({ path: relative, name: entry.name, folder, kind: entryKind, extension, size: stat.size, modified: stat.mtime.toISOString(), url: assetUrl([prefix, folder].filter(Boolean).join('/'), entry.name) });
    }
  };
  await walk('', 0);
  assets.sort((a, b) => b.modified.localeCompare(a.modified));
  return { assets, truncated };
}

/** Checks that a path inside the environment's Assets (e.g. models/iss/scene.gltf) is a file that stays inside; returns the real file. */
export async function resolveAsset(environmentId: string, asset: string): Promise<string> {
  if (!asset || asset.includes('\\') || asset.includes('\0') || asset.split('/').some((part) => !part || part.startsWith('.'))) {
    throw new AssetError('Choose a file of Assets.');
  }
  const root = await environmentAssets(environmentId);
  const real = await fs.realpath(path.join(root, asset)).catch(() => null);
  if (!real || !isInsideFolder(root, real) || (hasServerAccess(environmentId) && asset.startsWith('environments/')) || !(await fs.stat(real)).isFile()) throw new AssetError('This file is not in Assets.', 404);
  return real;
}

type Gltf = {
  nodes?: { mesh?: number }[]; accessors?: { count?: number }[];
  meshes?: { primitives?: { indices?: number; mode?: number; attributes?: { POSITION?: number } }[] }[];
};
const triangleCounts = new Map<string, number | null>();
const MAX_GLTF_JSON = 64 * 1024 * 1024;

/** Triangles one copy of a glTF model draws, from its description alone (no geometry read); null when it cannot tell. */
export async function modelTriangles(file: string): Promise<number | null> {
  const stat = await fs.stat(file).catch(() => null);
  if (!stat) return null;
  const cacheKey = `${file}|${stat.mtimeMs}|${stat.size}`;
  const known = triangleCounts.get(cacheKey);
  if (known !== undefined) return known;
  let total: number | null = null;
  try {
    const gltf = JSON.parse(await gltfJson(file, stat.size)) as Gltf;
    total = 0;
    for (const node of gltf.nodes ?? []) {
      for (const primitive of (node.mesh === undefined ? undefined : gltf.meshes?.[node.mesh])?.primitives ?? []) {
        const vertices = gltf.accessors?.[primitive.indices ?? primitive.attributes?.POSITION ?? -1]?.count ?? 0;
        const mode = primitive.mode ?? 4;
        // 4: a list of triangles; 5 and 6: a strip and a fan; the others are points and lines.
        total += mode === 4 ? Math.floor(vertices / 3) : mode === 5 || mode === 6 ? Math.max(0, vertices - 2) : 0;
      }
    }
  } catch { total = null; }
  if (triangleCounts.size > 500) triangleCounts.clear();
  triangleCounts.set(cacheKey, total);
  return total;
}
/** The JSON of a .gltf, or the first chunk of a .glb. */
async function gltfJson(file: string, size: number): Promise<string> {
  const handle = await fs.open(file, 'r');
  try {
    const header = Buffer.alloc(20);
    await handle.read(header, 0, 20, 0);
    const binary = header.toString('latin1', 0, 4) === 'glTF';
    const length = binary ? header.readUInt32LE(12) : size;
    if (length > MAX_GLTF_JSON || length > size) throw new Error('Unreadable model.');
    const json = Buffer.alloc(length);
    await handle.read(json, 0, length, binary ? 20 : 0);
    return json.toString('utf8');
  } finally { await handle.close(); }
}

/** The real file a link points to: inside its signed folder (below it is fine), never outside, never hidden. */
export async function resolveAssetLink(token: string, rest: string): Promise<string> {
  const folder = readFolderToken(token);
  if (folder === null) throw new AssetError('Invalid asset link.', 404);
  let relative: string;
  try { relative = decodeURIComponent(rest); } catch { throw new AssetError('Invalid asset link.', 404); }
  const parts = relative.split('/').filter(Boolean);
  if (!parts.length || parts.some((part) => part === '..' || part === '.' || part.startsWith('.') || part.includes('\\') || part.includes('\0'))) {
    throw new AssetError('Invalid asset link.', 404);
  }
  const root = await fs.realpath(await assetsRoot());
  const signedFolder = path.resolve(root, folder);
  if (!isInsideFolder(root, signedFolder)) throw new AssetError('Invalid asset link.', 404);
  // A link to the common Assets never opens the folder of an environment that has its own.
  if (/^environments(\/|$)/.test(path.relative(root, path.join(signedFolder, ...parts))) && !/^environments\/[^/]/.test(folder)) throw new AssetError('Invalid asset link.', 404);
  const real = await fs.realpath(path.join(signedFolder, ...parts)).catch(() => null);
  if (!real || !isInsideFolder(signedFolder, real) || !(await fs.stat(real).then((stat) => stat.isFile(), () => false))) {
    throw new AssetError('Asset not found.', 404);
  }
  return real;
}
