import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import { getDb } from '../storage/db';
import { downloadRemoteFile, parseRemoteUrl, RemoteFileError } from './remote-download';

export type RemoteFile = {
  url: string;
  refreshSeconds: number | null;
  lastDownloadedAt: string;
  lastError: string | null;
};
type RemoteRow = RemoteFile & { path: string; lastAttemptAt: string };
type ValidatePath = (target: string) => Promise<string>;
let initializedDb: ReturnType<typeof getDb> | undefined;
const pending = new Map<string, Promise<void>>();
const mutations = new Set<string>();
const overlaps = (left: string, right: string) => left === right || left.startsWith(`${right}${path.sep}`) || right.startsWith(`${left}${path.sep}`);
const isBlocked = (target: string) => [...mutations].some((entry) => overlaps(entry, target));

function db(): ReturnType<typeof getDb> {
  const connection = getDb();
  if (connection !== initializedDb) {
    connection.exec(`CREATE TABLE IF NOT EXISTS remote_files (
      path TEXT PRIMARY KEY, url TEXT NOT NULL, refreshSeconds INTEGER,
      lastDownloadedAt TEXT NOT NULL, lastAttemptAt TEXT NOT NULL, lastError TEXT
    )`);
    initializedDb = connection;
  }
  return connection;
}

export function parseRefreshSeconds(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 60 || value > 31_536_000) {
    throw new RemoteFileError('Refresh interval must be between 60 seconds and 365 days.');
  }
  return value;
}

export function remoteFileName(url: URL, name: unknown): string {
  let value = name;
  if (value === undefined || value === '') {
    try { value = decodeURIComponent(path.posix.basename(url.pathname)); }
    catch { throw new RemoteFileError('Invalid URL filename; specify a local filename.'); }
  }
  if (typeof value === 'string') value = value.trim();
  if (typeof value !== 'string' || !value || value.length > 255 || value === '.' || value === '..'
    || /[/\\\x00-\x1f]/.test(value) || value.startsWith('.serverhub-remote-')) {
    throw new RemoteFileError('Specify a filename without path separators.');
  }
  return value;
}

export function remoteFilesInDirectory(directory: string): Map<string, RemoteFile> {
  const result = new Map<string, RemoteFile>();
  for (const row of db().prepare('SELECT * FROM remote_files').all() as RemoteRow[]) {
    if (path.dirname(row.path) === directory) {
      const { url, refreshSeconds, lastDownloadedAt, lastError } = row;
      result.set(row.path, { url, refreshSeconds, lastDownloadedAt, lastError });
    }
  }
  return result;
}

function affectedPaths(target: string): string[] {
  return (db().prepare('SELECT path FROM remote_files').all() as { path: string }[])
    .map((row) => row.path).filter((entry) => entry === target || entry.startsWith(`${target}${path.sep}`));
}

export async function mutateRemoteFiles<T>(targets: string[], operation: () => Promise<T>): Promise<T> {
  if (targets.some(isBlocked)) throw new RemoteFileError('Another file operation is in progress.', 409);
  targets.forEach((target) => mutations.add(target));
  try {
    await Promise.allSettled([...pending].filter(([entry]) => targets.some((target) => overlaps(entry, target))).map(([, task]) => task));
    return await operation();
  } finally {
    targets.forEach((target) => mutations.delete(target));
  }
}

export function forgetRemoteFiles(target: string): void {
  const connection = db();
  connection.transaction(() => {
    const remove = connection.prepare('DELETE FROM remote_files WHERE path = ?');
    for (const entry of affectedPaths(target)) remove.run(entry);
  })();
}

export function moveRemoteFiles(source: string, destination: string): void {
  if (source === destination) return;
  const connection = db();
  connection.transaction(() => {
    const paths = affectedPaths(source);
    forgetRemoteFiles(destination);
    const move = connection.prepare('UPDATE remote_files SET path = ? WHERE path = ?');
    for (const entry of paths) move.run(destination + entry.slice(source.length), entry);
  })();
}

async function replaceRemote(row: Pick<RemoteRow, 'path' | 'url'>, initial: boolean, validate: ValidatePath): Promise<void> {
  if (await validate(row.path) !== row.path) throw new RemoteFileError('Remote file destination changed.', 409);
  const temporary = path.join(path.dirname(row.path), `.serverhub-remote-${randomUUID()}`);
  try {
    await downloadRemoteFile(row.url, temporary);
    if (await validate(row.path) !== row.path) throw new RemoteFileError('Remote file destination changed.', 409);
    const stat = await fs.lstat(row.path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (stat && (!stat.isFile() || stat.isSymbolicLink())) throw new RemoteFileError('Destination must be a regular file.', 409);
    if (initial) {
      // A hard link publishes the completed download without overwriting an existing file.
      await fs.link(temporary, row.path).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'EEXIST') throw new RemoteFileError('A file already exists at this path.', 409);
        throw error;
      });
    } else {
      if (stat) await fs.chmod(temporary, stat.mode & 0o777);
      await fs.rename(temporary, row.path);
    }
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

export async function createRemoteFile(target: string, url: string, refreshSeconds: number | null, validate: ValidatePath): Promise<RemoteFile> {
  if (isBlocked(target) || pending.has(target) || db().prepare('SELECT 1 FROM remote_files WHERE path = ?').get(target)) {
    throw new RemoteFileError('A remote file already exists at this path.', 409);
  }
  const operation = (async () => {
    await replaceRemote({ path: target, url }, true, validate);
    const now = new Date().toISOString();
    db().prepare('INSERT INTO remote_files VALUES (?, ?, ?, ?, ?, NULL)').run(target, url, refreshSeconds, now, now);
  })();
  pending.set(target, operation);
  try { await operation; }
  finally { pending.delete(target); }
  return remoteFilesInDirectory(path.dirname(target)).get(target)!;
}

export async function updateRemoteFile(target: string, url: string, refreshSeconds: number | null, validate: ValidatePath): Promise<void> {
  if (isBlocked(target) || pending.has(target)) throw new RemoteFileError('A download or file operation is already running.', 409);
  if (!db().prepare('SELECT 1 FROM remote_files WHERE path = ?').get(target)) throw new RemoteFileError('Remote file not found.', 404);
  const operation = (async () => {
    await replaceRemote({ path: target, url }, false, validate);
    const now = new Date().toISOString();
    db().prepare('UPDATE remote_files SET url = ?, refreshSeconds = ?, lastDownloadedAt = ?, lastAttemptAt = ?, lastError = NULL WHERE path = ?')
      .run(url, refreshSeconds, now, now, target);
  })();
  pending.set(target, operation);
  try { await operation; }
  finally { pending.delete(target); }
}

export async function refreshDueRemoteFiles(validate: ValidatePath, now = Date.now()): Promise<void> {
  const paths = db().prepare('SELECT path FROM remote_files WHERE refreshSeconds IS NOT NULL').all() as { path: string }[];
  for (const { path: target } of paths) {
    const row = db().prepare('SELECT * FROM remote_files WHERE path = ?').get(target) as RemoteRow | undefined;
    if (!row || row.refreshSeconds === null || isBlocked(row.path) || pending.has(row.path)
      || now - Date.parse(row.lastAttemptAt) < row.refreshSeconds * 1000) continue;
    const operation = (async () => {
      const claimed = db().prepare('UPDATE remote_files SET lastAttemptAt = ? WHERE path = ? AND lastAttemptAt = ?')
        .run(new Date(now).toISOString(), row.path, row.lastAttemptAt);
      if (!claimed.changes) return;
      try {
        parseRemoteUrl(row.url);
        await replaceRemote(row, false, validate);
        db().prepare('UPDATE remote_files SET lastDownloadedAt = ?, lastError = NULL WHERE path = ?')
          .run(new Date().toISOString(), row.path);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Remote refresh failed.';
        db().prepare('UPDATE remote_files SET lastError = ? WHERE path = ?').run(message, row.path);
        console.error('[ServerHub] Remote file refresh failed:', row.path, message);
      }
    })();
    pending.set(row.path, operation);
    try { await operation; }
    finally { pending.delete(row.path); }
  }
}

export function startRemoteFileRefresh(validate: ValidatePath): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await refreshDueRemoteFiles(validate); }
    catch (error) { console.error('[ServerHub] Remote file scheduler failed:', error); }
    finally { running = false; }
  };
  void tick();
  const timer = setInterval(() => { void tick(); }, 10_000);
  timer.unref();
  return () => clearInterval(timer);
}
