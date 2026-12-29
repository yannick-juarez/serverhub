import { newId } from '../storage/ids';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDb } from '../storage/db';
import { hasServerAccess } from '../environments/environments.service';
import { ConnectionError } from './connections.service';

/** System folders never offered as sources: they expose the machine, not data. */
const SYSTEM_FOLDERS = ['/proc', '/sys', '/dev', '/boot', '/etc', '/bin', '/sbin', '/lib', '/lib64', '/usr', '/var/lib', '/run'];
const isSystemFolder = (real: string) => real === '/' || SYSTEM_FOLDERS.some((system) => real === system || real.startsWith(`${system}/`));

/** A folder of the server's file system, registered in Sources so Graph pipelines (and later other apps) can read it. */
export type LocalFolderSource = {
  id: string; name: string; path: string; description: string;
  created_at: string; updated_at: string;
};
export type LocalFolderInput = Pick<LocalFolderSource, 'name' | 'path' | 'description'>;

let initializedDb: ReturnType<typeof getDb> | undefined;
function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`
      CREATE TABLE IF NOT EXISTS local_folder_sources (
        id TEXT PRIMARY KEY,
        environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
        name TEXT NOT NULL, path TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_local_folder_sources_env ON local_folder_sources(environment_id);
    `);
    initializedDb = connection;
  }
  return connection;
}

function text(value: unknown, field: string, max: number, required: boolean): string {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new ConnectionError(`${field} is required (maximum ${max} characters).`);
  }
  return value.trim();
}


/**
 * Folders of the server are Polarstar's, not the customers': only a platform administrator registers one, in an
 * environment that has server access. The others use Assets, or the FTP, FTPS and SFTP servers of Sources.
 */
export type FolderAccess = { isAdmin: boolean };

function assertServerAccess(environmentId: string, access: FolderAccess): void {
  if (!access.isAdmin || !hasServerAccess(environmentId)) {
    throw new ConnectionError('Only a platform administrator can use folders of the server, in an environment with server access.', 403);
  }
}

async function resolveFolder(folder: string): Promise<string> {
  if (!path.isAbsolute(folder)) throw new ConnectionError('Use the absolute path of the folder.');
  const real = await fs.realpath(path.normalize(folder)).catch(() => { throw new ConnectionError('Folder does not exist.', 400); });
  if (isSystemFolder(real)) throw new ConnectionError('System folders cannot be used as a source.', 403);
  if (!(await fs.stat(real)).isDirectory()) throw new ConnectionError('Path is not a folder.');
  return real;
}

async function validate(value: unknown): Promise<LocalFolderInput> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('A JSON object is required.');
  const body = value as Record<string, unknown>;
  const folder = text(body.path, 'Folder path', 1000, true);
  const resolved = await resolveFolder(folder);
  return { name: text(body.name, 'Name', 200, true), path: resolved, description: text(body.description, 'Description', 1000, false) };
}

/** A registered folder, checked again when read (it may have been removed or replaced since). */
export async function localFolderPath(environmentId: string, id: string): Promise<string> {
  const stored = getLocalFolder(environmentId, id).path;
  if (!hasServerAccess(environmentId)) throw new ConnectionError('This environment no longer has access to the server: its local folders cannot be read.', 403);
  const real = await fs.realpath(stored).catch(() => { throw new ConnectionError(`Folder ${stored} no longer exists.`, 404); });
  if (real !== stored || !(await fs.stat(real)).isDirectory()) throw new ConnectionError(`Folder ${stored} has changed: edit the source to register it again.`, 409);
  return real;
}

export function listLocalFolders(environmentId: string): LocalFolderSource[] {
  return db().prepare(`SELECT id, name, path, description, created_at, updated_at FROM local_folder_sources
    WHERE environment_id = ? ORDER BY created_at`).all(environmentId) as LocalFolderSource[];
}

/** Real paths of the registered folders that still exist; none without server access. */
export async function localFolderRoots(environmentId: string): Promise<string[]> {
  if (!hasServerAccess(environmentId)) return [];
  const folders = await Promise.all(listLocalFolders(environmentId).map((folder) => fs.realpath(folder.path).catch(() => null)));
  return folders.filter((folder): folder is string => !!folder);
}

export function getLocalFolder(environmentId: string, id: string): LocalFolderSource {
  const row = db().prepare(`SELECT id, name, path, description, created_at, updated_at FROM local_folder_sources
    WHERE environment_id = ? AND id = ?`).get(environmentId, id) as LocalFolderSource | undefined;
  if (!row) throw new ConnectionError('Local folder source not found in this environment.', 404);
  return row;
}

export async function createLocalFolder(environmentId: string, payload: unknown, access: FolderAccess): Promise<LocalFolderSource> {
  assertServerAccess(environmentId, access);
  const input = await validate(payload);
  const now = new Date().toISOString();
  const created: LocalFolderSource = { id: newId(), ...input, created_at: now, updated_at: now };
  db().prepare(`INSERT INTO local_folder_sources (id, environment_id, name, path, description, created_at, updated_at)
    VALUES (@id, @environmentId, @name, @path, @description, @created_at, @updated_at)`).run({ ...created, environmentId });
  return created;
}

export async function updateLocalFolder(environmentId: string, id: string, payload: unknown, access: FolderAccess): Promise<LocalFolderSource> {
  const previous = getLocalFolder(environmentId, id);
  const body = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  // Renaming a registered folder does not need administrator rights, pointing it elsewhere does.
  const samePath = body.path === undefined || body.path === previous.path;
  if (!samePath) assertServerAccess(environmentId, access);
  const input = samePath
    ? { ...(await validate({ ...previous, ...body, path: previous.path })), path: previous.path }
    : await validate({ ...previous, ...body });
  const updated = { ...previous, ...input, updated_at: new Date().toISOString() };
  db().prepare(`UPDATE local_folder_sources SET name = @name, path = @path, description = @description, updated_at = @updated_at
    WHERE id = @id AND environment_id = @environmentId`).run({ ...updated, environmentId });
  return updated;
}

export function deleteLocalFolder(environmentId: string, id: string): void {
  getLocalFolder(environmentId, id);
  db().prepare('DELETE FROM local_folder_sources WHERE id = ? AND environment_id = ?').run(id, environmentId);
}

/** Checks a draft or saved folder; returns how many entries it holds. */
export async function testLocalFolder(environmentId: string, id: string | undefined, payload: unknown, access: FolderAccess): Promise<{ path: string; entries: number }> {
  if (!id) assertServerAccess(environmentId, access);
  const real = id ? await localFolderPath(environmentId, id) : (await validate({ name: 'test', ...(payload as object) })).path;
  return { path: real, entries: (await fs.readdir(real)).length };
}
