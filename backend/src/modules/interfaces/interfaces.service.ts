import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';
import { Transform, type Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { assetUrl } from '../assets/assets.service';
import { isInsideFolder, MAX_OWN_BYTES } from '../files/files.service';
import { hasServerAccess } from '../environments/environments.service';
import { forgetHistory } from '../history/history.service';
import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import { ASSETS_DIR } from '../storage/paths';

/**
 * Table files (CSV, TSV, Excel) of an environment. Their content is a real file of Assets, `<destination>/<name>`, so
 * it shows in Files and has no size limit; the database keeps which environment uses it and its revision. Files saved
 * before that keep their content in the `data` column until their next save.
 */

export class InterfacesError extends Error {
  constructor(message: string, public readonly statusCode = 400, public readonly code?: string) { super(message); }
}

export type InterfaceFile = { id: string; name: string; destination: string; size: number; /** Goes up by one at each save. */ revision: number; /** Signed link to the content, for downloads of any size; null for a file kept in the database. */ url: string | null };
type FileRow = Omit<InterfaceFile, 'url'> & { in_assets: number };
type UploadRow = { id: string; name: string; destination: string; size: number; file_id: string | null; revision: number | null };

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS interface_files (
        id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        name TEXT NOT NULL, destination TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL,
        UNIQUE(environment_id, destination, name)
      );
      CREATE TABLE IF NOT EXISTS interface_uploads (
        id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        name TEXT NOT NULL, destination TEXT NOT NULL, size INTEGER NOT NULL, file_id TEXT, revision INTEGER
      );
    `);
    const columns = connection.prepare('PRAGMA table_info(interface_files)').all() as { name: string }[];
    if (!columns.some((column) => column.name === 'revision')) {
      connection.exec('ALTER TABLE interface_files ADD COLUMN revision INTEGER NOT NULL DEFAULT 1');
    }
    if (!columns.some((column) => column.name === 'in_assets')) {
      connection.exec('ALTER TABLE interface_files ADD COLUMN in_assets INTEGER NOT NULL DEFAULT 0');
    }
    initializedDb = connection;
  }
  return connection;
}

const EXTENSION = /\.(csv|tsv|xlsx)$/i;

function cleanName(input: string): string {
  const name = path.posix.basename(input.replace(/\\/g, '/')).replace(/[\x00-\x1f\x7f<>:"/\\|?*]/g, '_').trim();
  if (!name || name.startsWith('.') || Buffer.byteLength(name) > 255 || !EXTENSION.test(name)) {
    throw new InterfacesError('Only CSV, TSV and Excel (.xlsx) files are supported.');
  }
  return name;
}

/** An .xlsx file is a ZIP archive: refuses anything else saved under that extension (an old .xls renamed, a web page…). */
function checkContent(name: string, file: string): void {
  if (!/\.xlsx$/i.test(name)) return;
  const head = Buffer.alloc(4);
  const handle = fs.openSync(file, 'r');
  try { fs.readSync(handle, head, 0, 4, 0); } finally { fs.closeSync(handle); }
  if (!head.equals(Buffer.from('PK\x03\x04', 'latin1'))) throw new InterfacesError(`${name} is not a valid Excel (.xlsx) file.`);
}

// ── Folders of Assets ──

const MAX_FOLDERS = 1000;
const MAX_FOLDER_DEPTH = 8;

function assetsFolder(): string {
  fs.mkdirSync(ASSETS_DIR, { recursive: true });
  return fs.realpathSync(ASSETS_DIR);
}

/**
 * Assets is shared by the whole platform, and the link of a file opens its folder: an environment without server access
 * keeps its files in a folder of its own.
 */
const ownFolder = (environmentId: string): string | null => hasServerAccess(environmentId) ? null : `/environments/${environmentId}`;

function checkOwnSpace(environmentId: string, added: number): void {
  if (hasServerAccess(environmentId)) return;
  const { used } = db().prepare(`SELECT (SELECT COALESCE(SUM(size), 0) FROM interface_files WHERE environment_id = @id)
    + (SELECT COALESCE(SUM(size), 0) FROM interface_uploads WHERE environment_id = @id) AS used`).get({ id: environmentId }) as { used: number };
  if (used + added > MAX_OWN_BYTES) throw new InterfacesError(`The files of this environment are limited to ${gigabytes(MAX_OWN_BYTES)}.`, 507);
}

/** A folder of Assets, `/` being Assets itself. */
function cleanDestination(environmentId: string, input: unknown): string {
  const own = ownFolder(environmentId);
  if (own) return own;
  if (input !== undefined && typeof input !== 'string') throw new InterfacesError('Invalid destination.');
  const segments = (input ?? '/').trim().replace(/\\/g, '/').split('/').map((segment) => segment.trim()).filter(Boolean);
  if (segments.length > MAX_FOLDER_DEPTH || segments.join('/').length > 500 ||
      segments.some((segment) => segment.startsWith('.') || /[\x00-\x1f\x7f]/.test(segment) || Buffer.byteLength(segment) > 255)) {
    throw new InterfacesError('Invalid destination.');
  }
  return `/${segments.join('/')}`;
}

/** Creates a destination folder one level at a time: a symbolic link never leads outside Assets. */
function openDestination(destination: string): string {
  const root = assetsFolder();
  let folder = root;
  for (const segment of destination.split('/').filter(Boolean)) {
    const next = path.join(folder, segment);
    if (!fs.existsSync(next)) fs.mkdirSync(next);
    folder = fs.realpathSync(next);
    if (!isInsideFolder(root, folder) || !fs.statSync(folder).isDirectory()) throw new InterfacesError('This destination is not a folder of Assets.');
  }
  return folder;
}

/** The folders of Assets a file can go to, `/` first. */
export function listFolders(environmentId: string): string[] {
  const own = ownFolder(environmentId);
  if (own) return [own];
  const root = assetsFolder();
  const folders = ['/'];
  const walk = (folder: string, depth: number): void => {
    if (depth > MAX_FOLDER_DEPTH) return;
    const entries = fs.readdirSync(path.join(root, folder), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (folders.length >= MAX_FOLDERS) return;
      const child = `${folder === '/' ? '' : folder}/${entry.name}`;
      folders.push(child);
      try { walk(child, depth + 1); } catch { /* unreadable folder */ }
    }
  };
  walk('/', 1);
  return folders;
}

// ── Files ──

const COLUMNS = 'id, name, destination, size, revision, in_assets';

function info(environmentId: string, id: string): FileRow {
  const file = db().prepare(`SELECT ${COLUMNS} FROM interface_files WHERE environment_id = ? AND id = ?`).get(environmentId, id) as FileRow | undefined;
  if (!file) throw new InterfacesError('File not found.', 404);
  return file;
}

const diskPath = (file: Pick<FileRow, 'name' | 'destination'>): string => path.join(ASSETS_DIR, file.destination, file.name);

function publicFile({ in_assets: inAssets, ...file }: FileRow): InterfaceFile {
  if (!inAssets) return { ...file, url: null };
  // Files can change the content too: the size is the one on the disk.
  const size = fs.statSync(diskPath(file), { throwIfNoEntry: false })?.size ?? file.size;
  return { ...file, size, url: assetUrl(file.destination.slice(1), file.name) };
}

/** Both throw a 404 when the environment has no such file. */
export const nameOf = (environmentId: string, id: string): string => info(environmentId, id).name;
export const assertExists = (environmentId: string, id: string): void => { info(environmentId, id); };

export function list(environmentId: string): InterfaceFile[] {
  return (db().prepare(`SELECT ${COLUMNS} FROM interface_files WHERE environment_id = ? ORDER BY rowid DESC`).all(environmentId) as FileRow[]).map(publicFile);
}

/** A file and where its content is: `path` in Assets, or `data` when the database holds it. */
export function get(environmentId: string, id: string): { name: string; path: string; data: null } | { name: string; path: null; data: Buffer } {
  const file = info(environmentId, id);
  if (!file.in_assets) {
    const { data } = db().prepare('SELECT data FROM interface_files WHERE id = ?').get(id) as { data: Buffer };
    return { name: file.name, path: null, data };
  }
  let real: string | null = null;
  try { real = fs.realpathSync(diskPath(file)); } catch { /* moved or deleted */ }
  if (!real || !isInsideFolder(assetsFolder(), real)) throw new InterfacesError(`${file.name} is no longer in Assets${file.destination === '/' ? '' : file.destination}: it was moved or deleted in Files.`, 404);
  return { name: file.name, path: real, data: null };
}

/** Moves a received file into Assets under a free name and records it. Call it in a transaction. */
function place(environmentId: string, name: string, destination: string, temporary: string): InterfaceFile {
  const connection = db();
  const folder = openDestination(destination);
  const extension = path.extname(name);
  const recorded = connection.prepare('SELECT 1 FROM interface_files WHERE environment_id = ? AND destination = ? AND name = ?');
  let uniqueName = name;
  for (let index = 1; recorded.get(environmentId, destination, uniqueName) || fs.existsSync(path.join(folder, uniqueName)); index++) {
    uniqueName = `${name.slice(0, -extension.length)}-${index}${extension}`;
  }
  const id = newId();
  connection.prepare("INSERT INTO interface_files (id, environment_id, name, destination, size, data, in_assets) VALUES (?, ?, ?, ?, ?, x'', 1)")
    .run(id, environmentId, uniqueName, destination, fs.statSync(temporary).size);
  fs.renameSync(temporary, path.join(folder, uniqueName));
  return publicFile(info(environmentId, id));
}

/** Replaces the content of a file. `revision` is the one the edits started from: a newer save is never overwritten. */
function replace(environmentId: string, id: string, revision: unknown, temporary: string): InterfaceFile {
  const file = info(environmentId, id);
  checkContent(file.name, temporary);
  return db().transaction(() => {
    const { changes } = db().prepare(`
      UPDATE interface_files SET data = x'', in_assets = 1, size = ?, revision = revision + 1 WHERE environment_id = ? AND id = ? AND revision = ?
    `).run(fs.statSync(temporary).size, environmentId, id, Number(revision) || 0);
    if (!changes) throw new InterfacesError('This file was changed elsewhere since you opened it.', 409);
    const target = path.join(openDestination(file.destination), file.name);
    if (!file.in_assets && fs.existsSync(target)) throw new InterfacesError(`Assets already has a file named ${file.name}: rename this one first.`, 409);
    fs.renameSync(temporary, target);
    return publicFile(info(environmentId, id));
  })();
}

/** Small files received in memory, all or none. */
export function upload(environmentId: string, destinationInput: unknown, files: Express.Multer.File[]): InterfaceFile[] {
  if (!files.length) throw new InterfacesError('Choose at least one file.');
  const destination = cleanDestination(environmentId, destinationInput);
  checkOwnSpace(environmentId, files.reduce((sum, file) => sum + file.size, 0));
  const received = files.map((file) => ({ name: cleanName(file.originalname), buffer: file.buffer, temporary: temporaryPath(newToken()) }));
  const placed: string[] = [];
  try {
    for (const file of received) {
      fs.writeFileSync(file.temporary, file.buffer);
      checkContent(file.name, file.temporary);
    }
    return db().transaction(() => received.map((file) => {
      const result = place(environmentId, file.name, destination, file.temporary);
      placed.push(diskPath(result));
      return result;
    }))();
  } catch (error) {
    for (const file of placed) fs.rmSync(file, { force: true });
    throw error;
  } finally {
    for (const file of received) fs.rmSync(file.temporary, { force: true });
  }
}

export function save(environmentId: string, id: string, revision: unknown, file: Express.Multer.File | undefined): InterfaceFile {
  if (!file) throw new InterfacesError('The file content is missing.');
  const temporary = temporaryPath(newToken());
  try {
    fs.writeFileSync(temporary, file.buffer);
    return replace(environmentId, id, revision, temporary);
  } finally { fs.rmSync(temporary, { force: true }); }
}

/** Renames a file; its extension, which tells its format, stays. */
export function rename(environmentId: string, id: string, input: unknown): InterfaceFile {
  if (typeof input !== 'string' || !input.trim()) throw new InterfacesError('Enter a file name.');
  const current = info(environmentId, id);
  const extension = path.extname(current.name);
  const wanted = input.trim();
  const name = cleanName(wanted.toLowerCase().endsWith(extension.toLowerCase()) ? wanted : `${wanted}${extension}`);
  if (name === current.name) return publicFile(current);
  const taken = db().prepare('SELECT 1 FROM interface_files WHERE environment_id = ? AND destination = ? AND name = ? AND id <> ?')
    .get(environmentId, current.destination, name, id);
  if (taken || (current.in_assets && fs.existsSync(diskPath({ ...current, name })))) throw new InterfacesError(`A file named ${name} already exists.`, 409);
  const source = get(environmentId, id).path;
  db().transaction(() => {
    db().prepare('UPDATE interface_files SET name = ? WHERE environment_id = ? AND id = ?').run(name, environmentId, id);
    if (source) fs.renameSync(diskPath(current), diskPath({ ...current, name }));
  })();
  return publicFile(info(environmentId, id));
}

export function remove(environmentId: string, id: string): void {
  const file = info(environmentId, id);
  db().transaction(() => {
    forgetHistory('table', id);
    db().prepare('DELETE FROM interface_files WHERE environment_id = ? AND id = ?').run(environmentId, id);
    if (file.in_assets) fs.rmSync(diskPath(file), { force: true });
  })();
}

// ── Uploads in parts: any size, small requests, nothing held in memory ──

/** Largest part of an upload; the web server in front may refuse bigger requests. */
const MAX_PART = 32 * 1024 * 1024;
/** Disk space an upload must leave free, so that it never stops the server. */
const FREE_SPACE_KEPT = 1024 ** 3;
const ABANDONED_AFTER = 24 * 60 * 60 * 1000;
const receiving = new Set<string>();

const newToken = (): string => randomBytes(16).toString('hex');

/** Received content waits in a hidden folder of Assets: on the same disk, moving it into place is instant. */
function temporaryPath(token: string): string {
  const folder = path.join(assetsFolder(), '.uploads');
  fs.mkdirSync(folder, { recursive: true });
  return path.join(folder, `${token}.part`);
}

const gigabytes = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

function uploadRow(environmentId: string, id: string): UploadRow {
  const row = db().prepare('SELECT id, name, destination, size, file_id, revision FROM interface_uploads WHERE environment_id = ? AND id = ?')
    .get(environmentId, id) as UploadRow | undefined;
  if (!row) throw new InterfacesError('This upload no longer exists.', 404);
  return row;
}

function removeAbandonedUploads(): void {
  const folder = path.dirname(temporaryPath(''));
  for (const name of fs.readdirSync(folder)) {
    const file = path.join(folder, name);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat || Date.now() - stat.mtimeMs < ABANDONED_AFTER) continue;
    fs.rmSync(file, { force: true });
    db().prepare('DELETE FROM interface_uploads WHERE id = ?').run(path.basename(name, '.part'));
  }
}

/** Starts an upload: a new file (`name`, `destination`), or new content for an existing one (`fileId`, `revision`). */
export function startUpload(environmentId: string, body: { name?: unknown; destination?: unknown; size?: unknown; fileId?: unknown; revision?: unknown }): { id: string } {
  const size = body.size;
  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw new InterfacesError('Invalid file size.');
  const replaced = typeof body.fileId === 'string' ? info(environmentId, body.fileId) : null;
  if (!replaced && typeof body.name !== 'string') throw new InterfacesError('Enter a file name.');
  const name = replaced?.name ?? cleanName(body.name as string);
  const destination = replaced?.destination ?? cleanDestination(environmentId, body.destination);
  removeAbandonedUploads();
  checkOwnSpace(environmentId, size);
  const disk = fs.statfsSync(assetsFolder());
  const free = Math.max(0, disk.bavail * disk.bsize - FREE_SPACE_KEPT);
  if (size > free) throw new InterfacesError(`Not enough disk space on the server: the file needs ${gigabytes(size)}, ${gigabytes(free)} can be used.`, 507);
  const id = newToken();
  fs.writeFileSync(temporaryPath(id), '');
  db().prepare('INSERT INTO interface_uploads (id, environment_id, name, destination, size, file_id, revision) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, environmentId, name, destination, size, replaced?.id ?? null, replaced ? Number(body.revision) || 0 : null);
  return { id };
}

/** Writes one part at `offset`. Sending a part again replaces it, so a cut request is simply repeated. */
export async function receivePart(environmentId: string, id: string, offset: number, content: Readable): Promise<void> {
  const row = uploadRow(environmentId, id);
  if (receiving.has(id)) throw new InterfacesError('A part of this file is still being received.', 409, 'UPLOAD_BUSY');
  receiving.add(id);
  try {
    const file = temporaryPath(id);
    const received = (await fs.promises.stat(file)).size;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > received) throw new InterfacesError('This part does not follow the previous one.', 409);
    await fs.promises.truncate(file, offset);
    const allowed = Math.min(MAX_PART, row.size - offset);
    let length = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        length += chunk.length;
        callback(length > allowed ? new InterfacesError('This part is too large.', 413) : null, chunk);
      },
    });
    await pipeline(content, limit, fs.createWriteStream(file, { flags: 'r+', start: offset }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new InterfacesError('The disk of the server is full.', 507);
    throw error;
  } finally { receiving.delete(id); }
}

export function completeUpload(environmentId: string, id: string): InterfaceFile {
  const row = uploadRow(environmentId, id);
  const temporary = temporaryPath(id);
  if (receiving.has(id) || fs.statSync(temporary).size !== row.size) throw new InterfacesError('The file is incomplete.', 409);
  try {
    checkContent(row.name, temporary);
    return row.file_id ? replace(environmentId, row.file_id, row.revision, temporary)
      : db().transaction(() => place(environmentId, row.name, row.destination, temporary))();
  } finally { cancelUpload(environmentId, id); }
}

export function cancelUpload(environmentId: string, id: string): void {
  uploadRow(environmentId, id);
  db().prepare('DELETE FROM interface_uploads WHERE id = ?').run(id);
  fs.rmSync(temporaryPath(id), { force: true });
}
