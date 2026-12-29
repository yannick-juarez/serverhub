import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import type { FileEntry } from '../../types';
import { forgetRemoteFiles, moveRemoteFiles, mutateRemoteFiles, remoteFilesInDirectory } from './remote-files.service';
import { RemoteFileError } from './remote-download';
import { runTar, sanitizeArchiveName, uploadName, validatePermissionsInput } from './files.shared';
import { ASSETS_DIR } from '../storage/paths';
import { localFolderRoots } from '../connections/local-folders';
import { hasServerAccess } from '../environments/environments.service';

/**
 * Assets: the only files of this server the Files app reaches. Its paths are virtual, /assets/<path>, so that neither the
 * file system of the server nor its layout shows. The servers of Sources are in source-files.service.
 */
export const ASSETS_PATH = '/assets';

export class FilesAccessError extends Error {
  constructor(message: string, readonly statusCode = 403) { super(message); }
}

async function isExistingDirectory(targetPath: string): Promise<boolean> {
  const stats = await fs.stat(targetPath).catch(() => null);
  return Boolean(stats?.isDirectory());
}

/** The whole Assets space (created on first use), with the folders of the environments without server access inside. */
export async function assetsRoot(): Promise<string> {
  const directory = path.resolve(ASSETS_DIR);
  await fs.mkdir(directory, { recursive: true });
  return directory;
}

/**
 * The folder an environment sees as Assets: the common one with server access, else one of its own
 * (the same as its Table files, see interfaces.service). Symlinks resolved.
 */
export async function environmentAssets(environmentId: string): Promise<string> {
  const root = await assetsRoot();
  if (hasServerAccess(environmentId)) return fs.realpath(root);
  const own = path.join(root, 'environments', environmentId);
  await fs.mkdir(own, { recursive: true });
  return fs.realpath(own);
}

/** In the common Assets: the files of the environments that have their own, and unfinished uploads. Not shown, not reachable. */
const RESERVED = ['environments', '.uploads'];
const isReserved = (environmentId: string, root: string, target: string): boolean =>
  RESERVED.includes(path.relative(root, target).split(path.sep)[0]) && hasServerAccess(environmentId);

/** The common Assets' folder holding those of the other environments: left out when everything in Assets is walked. */
export async function isEnvironmentsFolder(real: string): Promise<boolean> {
  return path.basename(real) === RESERVED[0] && path.dirname(real) === await fs.realpath(await assetsRoot());
}

/** What an environment without server access may keep in Assets. */
export const MAX_OWN_BYTES = 2 * 1024 ** 3;

async function folderSize(target: string): Promise<number> {
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat?.isDirectory()) return stat?.size ?? 0;
  let total = 0;
  for (const name of await fs.readdir(target).catch(() => [])) total += await folderSize(path.join(target, name));
  return total;
}
/** Refuses what would take Assets over the limit of an environment without server access. */
export async function checkAssetsSpace(environmentId: string, added: number): Promise<void> {
  if (hasServerAccess(environmentId)) return;
  if (await folderSize(await environmentAssets(environmentId)) + added > MAX_OWN_BYTES) {
    throw new FilesAccessError(`The files of this environment are limited to ${MAX_OWN_BYTES / 1024 ** 3} GB.`, 507);
  }
}

/** The location holding `real` (an absolute, symlink-free path), or null when it is outside all of them. */
export function filesLocationOf(real: string, locations: string[]): string | null {
  return locations.filter((location) => isInsideFolder(location, real)).sort((a, b) => b.length - a.length)[0] ?? null;
}

/** Where the files an environment reads may really be: its Assets, and the folders a platform administrator registered in Sources. */
export async function readableLocations(environmentId: string): Promise<string[]> {
  return [await environmentAssets(environmentId), ...await localFolderRoots(environmentId)];
}

const outside = () => new FilesAccessError('This path is outside Assets.');

/** Follows the symlinks of the deepest part of `target` that exists: they may only lead to a readable location. */
async function assertRealPath(environmentId: string, root: string, target: string): Promise<void> {
  for (let current = target; current !== root && isInsideFolder(root, current); current = path.dirname(current)) {
    const real = await fs.realpath(current).catch(() => null);
    if (!real) continue;
    if (!filesLocationOf(real, await readableLocations(environmentId)) || isReserved(environmentId, root, real)) throw outside();
    return;
  }
}

/**
 * The real path of /assets/…, of a path relative to Assets, or of an absolute path already inside Assets (saved by earlier versions).
 * `entry`: the entry itself is wanted (to delete or rename a link), so only its folder has to be followed.
 */
async function resolveSafe(environmentId: string, inputPath: string, { entry = false } = {}): Promise<string> {
  if (typeof inputPath !== 'string' || inputPath.includes('\0')) throw outside();
  const root = await environmentAssets(environmentId);
  const normalized = inputPath.replace(/\\/g, '/').trim().replace(/^\/+/, '/') || '/';
  let resolved: string;
  if (normalized === '/' || normalized === ASSETS_PATH) resolved = root;
  else if (normalized.startsWith(`${ASSETS_PATH}/`)) resolved = path.join(root, normalized.slice(ASSETS_PATH.length));
  else resolved = path.resolve(root, normalized);
  if (resolved !== root) resolved = resolved.replace(/\/+$/, '');
  if (!isInsideFolder(root, resolved) || isReserved(environmentId, root, resolved)) throw outside();
  await assertRealPath(environmentId, root, entry && resolved !== root ? path.dirname(resolved) : resolved);
  return resolved;
}
/** A folder or file to change: Assets itself cannot be deleted, renamed or replaced. */
async function resolveEntry(environmentId: string, inputPath: string): Promise<string> {
  const target = await resolveSafe(environmentId, inputPath, { entry: true });
  if (target === await environmentAssets(environmentId)) throw new FilesAccessError('Assets itself cannot be changed.');
  return target;
}

/** The /assets/… path of a real one; null outside the environment's Assets. */
export async function virtualPath(environmentId: string, real: string): Promise<string | null> {
  const root = await environmentAssets(environmentId);
  if (!isInsideFolder(root, real)) return null;
  return [ASSETS_PATH, ...path.relative(root, real).split(path.sep).filter(Boolean)].join('/');
}
const shownPath = async (environmentId: string, real: string) => await virtualPath(environmentId, real) ?? ASSETS_PATH;

async function resolveAndValidateEntries(environmentId: string, relativePaths: string[]): Promise<{ resolvedPath: string; name: string; parent: string }[]> {
  if (!Array.isArray(relativePaths) || relativePaths.length === 0) {
    throw new Error('paths must be a non-empty array');
  }

  const resolved = await Promise.all(
    relativePaths.map(async (entryPath) => {
      if (typeof entryPath !== 'string' || !entryPath.trim()) {
        throw new Error('each path must be a non-empty string');
      }
      const resolvedPath = await resolveEntry(environmentId, entryPath);
      const name = path.basename(resolvedPath);
      const parent = path.dirname(resolvedPath);
      return { resolvedPath, name, parent };
    }),
  );

  const firstParent = resolved[0]?.parent;
  if (!firstParent) {
    throw new Error('unable to resolve selected paths');
  }

  if (!resolved.every((entry) => entry.parent === firstParent)) {
    throw new Error('all selected paths must be in the same directory');
  }

  return resolved;
}

export async function resolveFilePath(environmentId: string, input: string): Promise<string> {
  return resolveSafe(environmentId, input);
}

/** Where a file downloaded from a web address goes: always a real folder of Assets. */
export async function resolveRemoteFilePath(environmentId: string, input: string): Promise<string> {
  const target = await resolveEntry(environmentId, input);
  return checkRemoteFilePath(target);
}
/** Checks a saved destination again before each refresh, which no environment asks for. */
export async function checkRemoteFilePath(target: string): Promise<string> {
  const parent = await fs.realpath(path.dirname(target));
  if (!isInsideFolder(await fs.realpath(await assetsRoot()), parent)) throw new FilesAccessError('Remote files can only be saved in Assets.');
  if (!(await fs.stat(parent)).isDirectory()) throw new RemoteFileError('Destination folder does not exist.');
  return path.join(parent, path.basename(target));
}

export async function listDirectory(environmentId: string, relativePath: string): Promise<FileEntry[]> {
  const dir = await resolveSafe(environmentId, relativePath);
  const root = await environmentAssets(environmentId);
  const shown = await shownPath(environmentId, dir);
  const entries = (await fs.readdir(dir, { withFileTypes: true })).filter((entry) => !isReserved(environmentId, root, path.join(dir, entry.name)));
  const realDirectory = await fs.realpath(dir);
  const remote = remoteFilesInDirectory(realDirectory);

  const result: FileEntry[] = await Promise.all(
    entries.map(async (e) => {
      const fullPath = path.join(dir, e.name);
      const stat = await fs.stat(fullPath).catch(() => null);
      const linkTarget = e.isSymbolicLink() ? await fs.realpath(fullPath).catch(() => null) : null;
      return {
        name: e.name,
        path: `${shown}/${e.name}`,
        isDirectory: e.isDirectory() || (e.isSymbolicLink() && !!stat?.isDirectory()),
        size: stat?.size ?? 0,
        // Outside Assets (a folder of Sources), only the name of the original shows.
        ...(linkTarget ? { linkTarget: await virtualPath(environmentId, linkTarget) ?? path.basename(linkTarget) } : {}),
        modified: stat?.mtime.toISOString() ?? '',
        permissions: stat ? (stat.mode & 0o777).toString(8).padStart(3, '0') : '---',
        ...(remote.has(path.join(realDirectory, e.name)) ? { remote: remote.get(path.join(realDirectory, e.name)) } : {}),
      };
    }),
  );

  return result.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** The most a text file may weigh to be read: what was asked, within what the server accepts to hold. */
export function readLimit(maxBytes?: number): number {
  const requested = typeof maxBytes === 'number' && Number.isFinite(maxBytes) ? Math.floor(maxBytes) : 2 * 1024 * 1024;
  return Math.min(Math.max(requested, 1), 300 * 1024 * 1024);
}

export async function readFile(environmentId: string, relativePath: string, maxBytes?: number): Promise<{ content: string; encoding: string }> {
  const file = await resolveSafe(environmentId, relativePath);
  const stat = await fs.stat(file);
  const effectiveMax = readLimit(maxBytes);

  if (stat.size > effectiveMax) {
    throw new Error(`File is too large to preview (> ${Math.floor(effectiveMax / (1024 * 1024))} MB)`);
  }

  const content = await fs.readFile(file, 'utf-8');
  return { content, encoding: 'utf-8' };
}

export async function writeFile(environmentId: string, relativePath: string, content: string): Promise<void> {
  const file = await resolveSafe(environmentId, relativePath);
  await checkAssetsSpace(environmentId, Buffer.byteLength(content));
  const canonical = path.join(await fs.realpath(path.dirname(file)), path.basename(file));
  await mutateRemoteFiles([canonical], () => fs.writeFile(file, content, 'utf-8'));
}

export type DeleteOptions = {
  /** For symbolic links: also delete the file they point to (files only, inside Assets). */
  originals?: boolean;
};

/** Deletes the file a symbolic link points to, when it is a regular file inside Assets. */
async function deleteLinkTarget(environmentId: string, link: string): Promise<void> {
  const target = await fs.realpath(link).catch(() => null);
  if (!target) return; // dangling link: nothing to remove behind it
  if (!(await virtualPath(environmentId, target))) {
    throw new FilesAccessError(`The original of ${path.basename(link)} is outside Assets: it cannot be deleted from here.`);
  }
  if (!(await fs.stat(target)).isFile()) throw new FilesAccessError(`The original of ${path.basename(link)} is a folder: delete it from its own location.`);
  await mutateRemoteFiles([target], async () => {
    await fs.unlink(target);
    forgetRemoteFiles(target);
  });
}

export async function deleteEntry(environmentId: string, relativePath: string, options: DeleteOptions = {}): Promise<void> {
  const entry = await resolveEntry(environmentId, relativePath);
  const canonical = path.join(await fs.realpath(path.dirname(entry)), path.basename(entry));
  const link = (await fs.lstat(entry)).isSymbolicLink();
  if (link && options.originals) await deleteLinkTarget(environmentId, entry);
  await mutateRemoteFiles([canonical], async () => {
    if (link) {
      await fs.unlink(entry);
    } else if ((await fs.stat(entry)).isDirectory()) {
      await fs.rm(entry, { recursive: true, force: true });
    } else {
      await fs.unlink(entry);
    }
    forgetRemoteFiles(canonical);
  });
}

export async function deleteEntries(environmentId: string, relativePaths: string[], options: DeleteOptions = {}): Promise<void> {
  for (const entryPath of relativePaths) {
    await deleteEntry(environmentId, entryPath, options);
  }
}

export async function renameEntry(environmentId: string, relativePath: string, newName: string): Promise<void> {
  if (typeof newName !== 'string' || !newName.trim() || newName === '.' || newName === '..' || /[/\\\0]/.test(newName)) throw new FilesAccessError('This name is not valid.', 400);
  const entry = await resolveEntry(environmentId, relativePath);
  const dest = await resolveEntry(environmentId, path.join(path.dirname(entry), newName));
  if (dest === entry) return;
  if (await fs.lstat(dest).catch(() => null)) throw new FilesAccessError(`${newName} already exists.`, 409);
  const canonicalSource = path.join(await fs.realpath(path.dirname(entry)), path.basename(entry));
  const canonicalDestination = path.join(await fs.realpath(path.dirname(dest)), path.basename(dest));
  await mutateRemoteFiles([canonicalSource, canonicalDestination], async () => {
    await fs.rename(entry, dest);
    moveRemoteFiles(canonicalSource, canonicalDestination);
  });
}

/** "photo.jpg" → "photo copy.jpg", then "photo copy 2.jpg"… (folders: "Docs copy"). */
export async function copyName(directory: string, name: string, isDirectory: boolean): Promise<string> {
  const extension = isDirectory ? '' : path.extname(name);
  const base = extension ? name.slice(0, -extension.length) : name;
  for (let attempt = 1; attempt < 1000; attempt++) {
    const candidate = `${base} copy${attempt > 1 ? ` ${attempt}` : ''}${extension}`;
    if (!(await fs.lstat(path.join(directory, candidate)).catch(() => null))) return candidate;
  }
  throw Object.assign(new Error('Could not find a free name for the copy.'), { statusCode: 409 });
}

/** Copies a file or folder next to itself and returns the copy's path. */
export async function duplicateEntry(environmentId: string, relativePath: string): Promise<string> {
  const entry = await resolveEntry(environmentId, relativePath);
  const stat = await fs.lstat(entry);
  await checkAssetsSpace(environmentId, await folderSize(entry));
  const dest = path.join(path.dirname(entry), await copyName(path.dirname(entry), path.basename(entry), stat.isDirectory()));
  await fs.cp(entry, dest, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, preserveTimestamps: true });
  return shownPath(environmentId, dest);
}

/** A free path in `directory` for `name` ("model.glb", then "model-2.glb"…): an upload never overwrites. */
async function freeUploadPath(directory: string, name: string, taken: Set<string>): Promise<string> {
  const parsed = path.parse(name);
  for (let index = 1; index < 10_000; index++) {
    const candidate = path.join(directory, index === 1 ? parsed.base : `${parsed.name}-${index}${parsed.ext}`);
    if (taken.has(candidate)) continue;
    if (!(await fs.lstat(candidate).catch(() => null))) { taken.add(candidate); return candidate; }
  }
  throw new Error('No free name in the destination folder.');
}

/**
 * Moves uploaded files (already on disk, in a temporary folder) into a folder of Assets. The real folder (symlinks
 * resolved) must be in Assets too. Returns the created paths.
 */
export async function saveUploadedFiles(environmentId: string, directoryInput: string, uploads: { originalname: string; path: string; size?: number }[]): Promise<string[]> {
  const requested = await resolveSafe(environmentId, directoryInput);
  const directory = await fs.realpath(requested).catch(() => null);
  if (!directory || !(await isExistingDirectory(directory))) throw new Error('The destination folder does not exist.');
  if (!(await virtualPath(environmentId, directory))) throw outside();
  await checkAssetsSpace(environmentId, uploads.reduce((total, upload) => total + (upload.size ?? 0), 0));
  const taken = new Set<string>();
  const created: string[] = [];
  for (const upload of uploads) {
    const target = await freeUploadPath(directory, uploadName(upload.originalname), taken);
    try {
      await fs.rename(upload.path, target);
    } catch (error) {
      // The temporary folder may be on another device: copy, then remove the temporary file.
      if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
      await fs.copyFile(upload.path, target);
      await fs.rm(upload.path, { force: true });
    }
    created.push(await shownPath(environmentId, target));
  }
  return created;
}

export async function createDirectory(environmentId: string, relativePath: string): Promise<void> {
  const dir = await resolveSafe(environmentId, relativePath);
  await fs.mkdir(dir, { recursive: true });
}

export async function setEntriesPermissions(environmentId: string, relativePaths: string[], permissions: string): Promise<void> {
  const mode = validatePermissionsInput(permissions);
  for (const entryPath of relativePaths) await fs.chmod(await resolveSafe(environmentId, entryPath), mode);
}

export async function compressEntries(environmentId: string, relativePaths: string[], archiveName?: string): Promise<string> {
  const entries = await resolveAndValidateEntries(environmentId, relativePaths);
  const parentDir = entries[0].parent;
  const safeName = sanitizeArchiveName(archiveName);
  const archivePath = path.join(parentDir, `${safeName}.tar.gz`);
  for (const entry of entries) await checkAssetsSpace(environmentId, await folderSize(entry.resolvedPath));

  await runTar(['-czf', archivePath, '-C', parentDir, '--', ...entries.map((entry) => entry.name)]);
  return shownPath(environmentId, archivePath);
}

export async function buildArchiveForDownload(
  environmentId: string,
  relativePaths: string[],
  archiveName?: string,
): Promise<{ archivePath: string; fileName: string; cleanupDir: string }> {
  const entries = await resolveAndValidateEntries(environmentId, relativePaths);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'serverhub-files-'));
  const safeName = sanitizeArchiveName(archiveName || `download-${randomUUID().slice(0, 8)}`);
  const archivePath = path.join(tempDir, `${safeName}.tar.gz`);

  await runTar(['-czf', archivePath, '-C', entries[0].parent, '--', ...entries.map((entry) => entry.name)]);

  return {
    archivePath,
    fileName: path.basename(archivePath),
    cleanupDir: tempDir,
  };
}

/**
 * A file or folder that graphs read, by its path in Assets or by the real path of something inside a registered local folder.
 * Never anything else of the server.
 */
export async function resolveReadablePath(environmentId: string, input: string): Promise<string> {
  const absolute = path.isAbsolute(input.trim()) ? await fs.realpath(input.trim()).catch(() => null) : null;
  if (absolute && filesLocationOf(absolute, await localFolderRoots(environmentId))) return absolute;
  return fs.realpath(await resolveSafe(environmentId, input)).catch((error) => {
    if (error instanceof FilesAccessError) throw error;
    throw new FilesAccessError('This file or folder does not exist.', 404);
  });
}

export async function resolveReadableFolder(environmentId: string, input: string): Promise<string> {
  const real = await resolveReadablePath(environmentId, input);
  if (!(await isExistingDirectory(real))) throw new FilesAccessError('Path is not a folder.', 400);
  return real;
}

/** True when `candidate` (already absolute) is `folder` itself or inside it. */
export function isInsideFolder(folder: string, candidate: string): boolean {
  const relative = path.relative(folder, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}
