import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Writable } from 'node:stream';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FileEntry } from '../../types';
import { ConnectionError } from '../connections/connections.service';
import { withFileSession, type FileSession, type RemoteEntry } from '../connections/file-sessions';
import { requireFileSource, type FileSource } from '../connections/file-sources';
import { STORAGE_DIR } from '../storage/paths';
import { runTar, sanitizeArchiveName, uploadName, validatePermissionsInput } from './files.shared';
import { downloadRemoteFile } from './remote-download';

/**
 * Files on the FTP, FTPS and SFTP servers of Sources, under virtual paths: /sources/<source id>/<path in the source>.
 * The folder set in the source is its root, and nothing above it can be named.
 */
export const SOURCES_PATH = '/sources';

type SourcePath = { sourceId: string; /** Segments below the source's root. */ parts: string[] };

/** Null for a path of another space. */
export function parseSourcePath(input: unknown): SourcePath | null {
  if (typeof input !== 'string' || !/^\/+sources(\/|$)/.test(input)) return null;
  const [, sourceId, ...parts] = input.split('/').filter((part) => part !== '' && part !== '.');
  if (!sourceId) throw new ConnectionError('Choose a source.');
  for (const part of parts) checkName(part);
  return { sourceId, parts };
}
function checkName(name: string): void {
  if (!name || name === '.' || name === '..' || name.length > 255 || /[/\x00-\x1f\x7f]/.test(name)) throw new ConnectionError('This name is not valid.');
}

const virtual = (source: FileSource, parts: string[]) => [SOURCES_PATH, source.id, ...parts].join('/');
const remotePath = (source: FileSource, session: FileSession, parts: string[]) => path.posix.join(source.path || session.home, ...parts);
const missing = () => new ConnectionError('This file or folder no longer exists.', 404);
const notRoot = (parts: string[]) => { if (!parts.length) throw new ConnectionError('The root of a source cannot be changed.'); };

/** Runs `work` on the source a virtual path names; `at` gives the server's path of segments below the root. */
function inSource<T>(environmentId: string, input: string, work: (context: { source: FileSource; session: FileSession; parts: string[]; at: (parts: string[]) => string }) => Promise<T>): Promise<T> {
  const parsed = parseSourcePath(input);
  if (!parsed) throw new ConnectionError('This path is not in a source.');
  const source = requireFileSource(environmentId, parsed.sourceId);
  return withFileSession(source, (session) => work({ source, session, parts: parsed.parts, at: (parts) => remotePath(source, session, parts) }));
}

async function existing(session: FileSession, target: string): Promise<RemoteEntry> {
  const entry = await session.stat(target);
  if (!entry) throw missing();
  return entry;
}

export function listSourceFolder(environmentId: string, input: string): Promise<FileEntry[]> {
  return inSource(environmentId, input, async ({ source, session, parts, at }) => (await session.list(at(parts)))
    .map(({ name, isDirectory, size, modified, permissions }): FileEntry => ({ name, path: virtual(source, [...parts, name]), isDirectory, size, modified, permissions }))
    .sort((a, b) => a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : a.name.localeCompare(b.name)));
}

/** Refuses to go past `limit` bytes, whatever size the server announced. */
function capped(limit: number, onBytes?: (bytes: number) => void): Transform {
  let received = 0;
  return new Transform({ transform(chunk: Buffer, _encoding, callback) {
    received += chunk.length;
    onBytes?.(chunk.length);
    callback(received > limit ? new ConnectionError(`This file is larger than ${Math.floor(limit / 1024 ** 2)} MB.`, 413) : null, chunk);
  } });
}
async function downloadTo(session: FileSession, target: string, localFile: string, limit: number): Promise<void> {
  const cap = capped(limit);
  const written = pipeline(cap, createWriteStream(localFile, { flags: 'wx', mode: 0o600 }));
  // The reason a transfer stopped (the limit, a full disk) is the writer's; the session only sees it stop.
  const [writer, reader] = await Promise.allSettled([written, session.download(target, cap).catch((error) => { cap.destroy(error as Error); throw error; })]);
  if (writer.status === 'rejected') throw writer.reason;
  if (reader.status === 'rejected') throw reader.reason;
}

export function readSourceFile(environmentId: string, input: string, maxBytes: number): Promise<{ content: string; encoding: string }> {
  return inSource(environmentId, input, ({ session, parts, at }) => inTemporaryFolder(async (folder) => {
    const entry = await existing(session, at(parts));
    if (entry.isDirectory) throw new ConnectionError('This is a folder.');
    if (entry.size > maxBytes) throw new ConnectionError(`File is too large to preview (> ${Math.floor(maxBytes / 1024 ** 2)} MB)`, 413);
    const file = path.join(folder, 'content');
    await downloadTo(session, at(parts), file, maxBytes);
    return { content: await fs.readFile(file, 'utf8'), encoding: 'utf-8' };
  }));
}

export function writeSourceFile(environmentId: string, input: string, content: string): Promise<void> {
  return inSource(environmentId, input, ({ session, parts, at }) => inTemporaryFolder(async (folder) => {
    notRoot(parts);
    const file = path.join(folder, 'content');
    await fs.writeFile(file, content, 'utf8');
    await session.upload(file, at(parts));
  }));
}

/** Sends a file to the browser as it arrives, without keeping it here. `start` is called once it is known to exist. */
export function streamSourceFile(environmentId: string, input: string, destination: Writable, start: (file: { name: string; size: number }) => void): Promise<void> {
  return inSource(environmentId, input, async ({ session, parts, at }) => {
    const entry = await existing(session, at(parts));
    start({ name: entry.name, size: entry.size });
    await session.download(at(parts), destination);
  });
}

export function isSourceFolder(environmentId: string, input: string): Promise<boolean> {
  return inSource(environmentId, input, async ({ session, parts, at }) => !parts.length || (await existing(session, at(parts))).isDirectory);
}

export function createSourceFolder(environmentId: string, input: string): Promise<void> {
  return inSource(environmentId, input, async ({ session, parts, at }) => {
    // Like Assets: the missing parents too, and no error for a folder already there.
    for (let depth = 1; depth <= parts.length; depth++) {
      const folder = at(parts.slice(0, depth));
      const entry = await session.stat(folder);
      if (!entry) await session.mkdir(folder);
      else if (!entry.isDirectory) throw new ConnectionError(`${entry.name} is a file.`, 409);
    }
  });
}

async function removeTree(session: FileSession, target: string, entry: RemoteEntry, depth = 0): Promise<void> {
  // A link is removed, never followed.
  if (!entry.isDirectory || entry.isLink) return session.removeFile(target);
  if (depth > 100) throw new ConnectionError('This folder is too deep.');
  for (const child of await session.list(target)) await removeTree(session, path.posix.join(target, child.name), child, depth + 1);
  await session.removeFolder(target);
}
export async function deleteSourceEntries(environmentId: string, inputs: string[]): Promise<void> {
  for (const input of inputs) {
    await inSource(environmentId, input, async ({ session, parts, at }) => {
      notRoot(parts);
      await removeTree(session, at(parts), await existing(session, at(parts)));
    });
  }
}

export function renameSourceEntry(environmentId: string, input: string, newName: string): Promise<void> {
  checkName(newName);
  return inSource(environmentId, input, async ({ session, parts, at }) => {
    notRoot(parts);
    const destination = at([...parts.slice(0, -1), newName]);
    if (await session.stat(destination)) throw new ConnectionError(`${newName} already exists.`, 409);
    await session.rename(at(parts), destination);
  });
}

export async function setSourcePermissions(environmentId: string, inputs: string[], permissions: string): Promise<void> {
  const mode = validatePermissionsInput(permissions);
  for (const input of inputs) await inSource(environmentId, input, ({ session, parts, at }) => { notRoot(parts); return session.chmod(at(parts), mode); });
}

function freeName(name: string, taken: Set<string>, numbered: (base: string, index: number, extension: string) => string): string {
  const { name: base, ext } = path.posix.parse(name);
  for (let index = 1; ; index++) {
    const candidate = index === 1 ? name : numbered(base, index, ext);
    if (!taken.has(candidate)) { taken.add(candidate); return candidate; }
  }
}
const namesIn = async (session: FileSession, folder: string) => new Set((await session.list(folder)).map((entry) => entry.name));

/** Like an upload into Assets: a name already taken gets "-2". Returns the created paths. */
export function uploadToSource(environmentId: string, input: string, uploads: { originalname: string; path: string }[]): Promise<string[]> {
  return inSource(environmentId, input, async ({ source, session, parts, at }) => {
    const taken = await namesIn(session, at(parts));
    const created: string[] = [];
    for (const upload of uploads) {
      const name = freeName(uploadName(upload.originalname), taken, (base, index, extension) => `${base}-${index}${extension}`);
      await session.upload(upload.path, at([...parts, name]));
      created.push(virtual(source, [...parts, name]));
    }
    return created;
  });
}

// ── Through this server: copies and archives, which these protocols cannot do themselves ──

const MAX_TREE_BYTES = 2 * 1024 ** 3;
const MAX_TREE_ENTRIES = 20_000;

async function inTemporaryFolder<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'serverhub-source-'));
  try { return await work(folder); } finally { await fs.rm(folder, { recursive: true, force: true }); }
}

/** Downloads a file or a whole folder at `destination`. Links inside a folder are left out: they can loop. */
async function downloadTree(session: FileSession, target: string, entry: RemoteEntry, destination: string, budget = { bytes: MAX_TREE_BYTES, entries: MAX_TREE_ENTRIES }): Promise<void> {
  if (--budget.entries < 0) throw new ConnectionError(`This selection holds more than ${MAX_TREE_ENTRIES.toLocaleString('en')} files.`, 413);
  if (!entry.isDirectory) {
    if (entry.size > budget.bytes) throw new ConnectionError(`This selection is larger than ${MAX_TREE_BYTES / 1024 ** 3} GB.`, 413);
    await downloadTo(session, target, destination, Math.max(budget.bytes, 1));
    budget.bytes -= (await fs.stat(destination)).size;
    return;
  }
  await fs.mkdir(destination);
  for (const child of await session.list(target)) {
    if (!child.isLink) await downloadTree(session, path.posix.join(target, child.name), child, path.join(destination, child.name), budget);
  }
}
async function uploadTree(session: FileSession, local: string, target: string): Promise<void> {
  if (!(await fs.lstat(local)).isDirectory()) return session.upload(local, target);
  await session.mkdir(target);
  for (const name of await fs.readdir(local)) await uploadTree(session, path.join(local, name), path.posix.join(target, name));
}

export function duplicateSourceEntry(environmentId: string, input: string): Promise<string> {
  return inSource(environmentId, input, ({ source, session, parts, at }) => inTemporaryFolder(async (folder) => {
    notRoot(parts);
    const entry = await existing(session, at(parts));
    const parent = parts.slice(0, -1);
    const { name: base, ext } = entry.isDirectory ? { name: entry.name, ext: '' } : path.posix.parse(entry.name);
    const name = freeName(`${base} copy${ext}`, await namesIn(session, at(parent)), (_base, index) => `${base} copy ${index}${ext}`);
    const local = path.join(folder, 'copy');
    await downloadTree(session, at(parts), entry, local);
    await uploadTree(session, local, at([...parent, name]));
    return virtual(source, [...parent, name]);
  }));
}

/** Archives entries of one folder into `folder` (a local one) and hands the archive over with its name. */
async function archiveSelection<T>(environmentId: string, inputs: string[], archiveName: string | undefined, folder: string,
  then: (archive: string, name: string, context: { source: FileSource; session: FileSession; parent: string[]; at: (parts: string[]) => string }) => Promise<T>): Promise<T> {
  const paths = inputs.map((input) => parseSourcePath(input));
  const first = paths[0];
  if (!first || paths.some((item) => !item || item.sourceId !== first.sourceId || item.parts.slice(0, -1).join('/') !== first.parts.slice(0, -1).join('/'))) {
    throw new ConnectionError('Select files of the same folder.');
  }
  return inSource(environmentId, inputs[0], async ({ source, session, at }) => {
    const content = path.join(folder, 'content');
    await fs.mkdir(content);
    const budget = { bytes: MAX_TREE_BYTES, entries: MAX_TREE_ENTRIES };
    const names: string[] = [];
    for (const item of paths) {
      const { parts } = item!;
      const entry = parts.length ? await existing(session, at(parts)) : { name: source.name.replace(/[/\x00-\x1f]/g, '-'), isDirectory: true, isLink: false, size: 0, modified: '', permissions: '' };
      const name = parts.at(-1) ?? 'files';
      await downloadTree(session, at(parts), entry, path.join(content, name), budget);
      names.push(name);
    }
    const name = `${sanitizeArchiveName(archiveName)}.tar.gz`;
    const archive = path.join(folder, name);
    await runTar(['-czf', archive, '-C', content, '--', ...names]);
    return then(archive, name, { source, session, parent: first.parts.slice(0, -1), at });
  });
}
export function compressSourceEntries(environmentId: string, inputs: string[], archiveName?: string): Promise<string> {
  return inTemporaryFolder((folder) => archiveSelection(environmentId, inputs, archiveName, folder, async (archive, name, { source, session, parent, at }) => {
    const free = freeName(name, await namesIn(session, at(parent)), (_base, index) => name.replace(/\.tar\.gz$/, `-${index}.tar.gz`));
    await session.upload(archive, at([...parent, free]));
    return virtual(source, [...parent, free]);
  }));
}
/** The caller removes `cleanupDir` once the archive is sent. */
export async function archiveSourceEntries(environmentId: string, inputs: string[], archiveName?: string): Promise<{ archivePath: string; fileName: string; cleanupDir: string }> {
  const cleanupDir = await fs.mkdtemp(path.join(os.tmpdir(), 'serverhub-source-'));
  try {
    return await archiveSelection(environmentId, inputs, archiveName, cleanupDir, async (archivePath, fileName) => ({ archivePath, fileName, cleanupDir }));
  } catch (error) { await fs.rm(cleanupDir, { recursive: true, force: true }); throw error; }
}

/** Downloads a web address straight into a source, without overwriting. */
export function saveUrlToSource(environmentId: string, input: string, name: string, url: string): Promise<string> {
  checkName(name);
  return inTemporaryFolder(async (folder) => {
    const file = path.join(folder, 'download');
    await downloadRemoteFile(url, file);
    return inSource(environmentId, input, async ({ source, session, parts, at }) => {
      if (await session.stat(at([...parts, name]))) throw new ConnectionError('A file already exists at this path.', 409);
      await session.upload(file, at([...parts, name]));
      return virtual(source, [...parts, name]);
    });
  });
}

// ── Local copies, for what needs a real file: the media viewer (seeking in a video) and image edits ──

const CACHE_DIR = path.join(STORAGE_DIR, 'cache', 'source-files');
const MAX_CACHED_FILE = 1024 ** 3;
const MAX_CACHE = 5 * 1024 ** 3;
/** Longer than a media link lives. */
const CACHE_TIME = 3 * 60 * 60 * 1000;
const copying = new Map<string, Promise<string>>();

async function trimCache(): Promise<void> {
  const copies = await Promise.all((await fs.readdir(CACHE_DIR).catch(() => [])).map(async (key) => {
    const folder = path.join(CACHE_DIR, key);
    const [stat, files] = await Promise.all([fs.stat(folder).catch(() => null), fs.readdir(folder).catch(() => [])]);
    const sizes = await Promise.all(files.map((file) => fs.stat(path.join(folder, file)).then((item) => item.size, () => 0)));
    return { key, folder, time: stat?.mtimeMs ?? 0, size: sizes.reduce((total, size) => total + size, 0) };
  }));
  let kept = 0;
  for (const copy of copies.sort((a, b) => b.time - a.time)) {
    if (copying.has(copy.key)) continue;
    kept += copy.size;
    if (kept > MAX_CACHE || Date.now() - copy.time > CACHE_TIME) await fs.rm(copy.folder, { recursive: true, force: true });
  }
}

/** A local copy of a file of a source, downloaded again only when the file changed. */
export function cachedSourceFile(environmentId: string, input: string): Promise<string> {
  return inSource(environmentId, input, async ({ source, session, parts, at }) => {
    const entry = await existing(session, at(parts));
    if (entry.isDirectory) throw new ConnectionError('Only files can be opened.');
    if (entry.size > MAX_CACHED_FILE) throw new ConnectionError('This file is larger than 1 GB: download it to open it.', 413);
    // Without a date, a changed file of the same size would go unnoticed: such a copy serves a minute only.
    const version = entry.modified || `minute ${Math.floor(Date.now() / 60_000)}`;
    const key = createHash('sha256').update(JSON.stringify([source.id, source.revision, parts, entry.size, version])).digest('hex');
    const folder = path.join(CACHE_DIR, key);
    const file = path.join(folder, entry.name);
    const running = copying.get(key);
    if (running) return running;
    const copy = (async () => {
      if (await fs.stat(file).catch(() => null)) { await fs.utimes(folder, new Date(), new Date()); return file; }
      await fs.rm(folder, { recursive: true, force: true });
      await fs.mkdir(folder, { recursive: true, mode: 0o700 });
      try {
        const partial = path.join(folder, '.partial');
        await downloadTo(session, at(parts), partial, MAX_CACHED_FILE);
        await fs.rename(partial, file);
      } catch (error) { await fs.rm(folder, { recursive: true, force: true }); throw error; }
      return file;
    })();
    copying.set(key, copy);
    try { return await copy; } finally { copying.delete(key); void trimCache().catch(() => undefined); }
  });
}

/** Lets `edit` write a new file next to a private copy of a source's file, then uploads it next to the original. */
export async function editSourceFile<T extends { name: string }>(environmentId: string, input: string, edit: (file: string) => Promise<T>): Promise<T & { path: string }> {
  const cached = await cachedSourceFile(environmentId, input);
  return inTemporaryFolder(async (folder) => {
    const file = path.join(folder, path.basename(cached));
    await fs.copyFile(cached, file);
    const result = await edit(file);
    const [created] = await uploadToSource(environmentId, path.posix.dirname(input), [{ originalname: result.name, path: path.join(folder, result.name) }]);
    return { ...result, name: path.posix.basename(created), path: created };
  });
}

/** Lists the root of a source: what "Test connection" checks. */
export async function testFileSession(source: FileSource, session: FileSession): Promise<{ folder: string; entries: number }> {
  const folder = remotePath(source, session, []);
  return { folder, entries: (await session.list(folder)).length };
}
