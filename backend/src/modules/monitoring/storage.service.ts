import { copyName } from '../files/files.service';
import si from 'systeminformation';
import { execFile } from 'child_process';
import { existsSync, readFileSync, promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { STORAGE_DIR } from '../storage/paths';

/** Virtual or ephemeral filesystems that never hold user data worth analysing. */
const PSEUDO_FS = new Set(['tmpfs', 'devtmpfs', 'squashfs', 'overlay', 'proc', 'sysfs', 'cgroup', 'cgroup2', 'efivarfs', 'ramfs']);

/** Paths that must never be deleted from the storage tools, even by an admin. */
const PROTECTED_PREFIXES = ['/bin', '/boot', '/dev', '/etc', '/lib', '/lib32', '/lib64', '/proc', '/run', '/sbin', '/sys', '/usr'];

/** Past this age a cached scan is still served at once, but a new scan starts in the background. */
const SCAN_FRESH_MS = 10 * 60_000;
const MAX_CACHED_SCANS = 200;
const SCAN_CACHE_FILE = path.join(STORAGE_DIR, 'storage-scan-cache.json');
const SCAN_TIMEOUT = 10 * 60_000;
const MAX_CHILDREN = 150;
const MAX_LARGE_FILES = 300;

class StorageError extends Error {
  constructor(message: string, public statusCode = 400) {
    super(message);
  }
}

type ExecResult = { stdout: string; stderr: string };

/** Runs a binary without a shell. Exit code 1 with output is tolerated: du/find report unreadable entries that way. */
const HAS_IONICE = existsSync('/usr/bin/ionice') || existsSync('/bin/ionice');

function run(file: string, args: string[], timeout = SCAN_TIMEOUT, lowPriority = false): Promise<ExecResult> {
  // Background rescans yield CPU and disk to everything else on the server.
  if (lowPriority) {
    args = HAS_IONICE ? ['-n', '15', 'ionice', '-c2', '-n7', file, ...args] : ['-n', '15', file, ...args];
    file = 'nice';
  }
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, maxBuffer: 128 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error && !(error.code === 1 && stdout)) {
        if (error.killed) reject(new StorageError('The scan took too long. Try a smaller folder.', 504));
        else reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function resolveDirectory(input: unknown): Promise<string> {
  if (typeof input !== 'string' || !input.trim()) throw new StorageError('A path is required.');
  if (!path.isAbsolute(input)) throw new StorageError('The path must be absolute.');
  let real: string;
  try {
    real = await fs.realpath(path.normalize(input));
  } catch {
    throw new StorageError('This folder does not exist.', 404);
  }
  const stat = await fs.stat(real);
  if (!stat.isDirectory()) throw new StorageError('This path is not a folder.');
  return real;
}

/** True for system locations the storage tools never write to (exported for the media editor). */
export function isProtectedPath(target: string): boolean {
  return isProtected(target);
}

function isProtected(target: string): boolean {
  return target === '/' || PROTECTED_PREFIXES.some((prefix) => target === prefix || target.startsWith(prefix + '/'));
}

// ── Volumes ──────────────────────────────────────────────────────────────

export async function getVolumes() {
  const [sizes, layout, blocks, io] = await Promise.all([
    si.fsSize(),
    si.diskLayout().catch(() => []),
    si.blockDevices().catch(() => []),
    si.disksIO().catch(() => null),
  ]);

  const seen = new Set<string>();
  const volumes = sizes
    .filter((d) => d.size > 0 && !PSEUDO_FS.has(d.type) && !d.mount.startsWith('/snap/'))
    .sort((a, b) => a.mount.length - b.mount.length)
    .filter((d) => {
      // Bind mounts report the same device several times: keep the shortest mount point.
      if (seen.has(d.fs)) return false;
      seen.add(d.fs);
      return true;
    })
    .map((d) => {
      const block = blocks.find((b) => d.fs.endsWith(`/${b.name}`));
      return {
        device: d.fs,
        mount: d.mount,
        type: d.type,
        size: d.size,
        used: d.used,
        available: d.available,
        use: d.use,
        label: block?.label || null,
        removable: block?.removable ?? false,
      };
    });

  return {
    volumes,
    disks: layout.map((d) => ({
      device: d.device,
      name: d.name,
      vendor: d.vendor,
      type: d.type,
      interfaceType: d.interfaceType,
      size: d.size,
      smartStatus: d.smartStatus,
      temperature: d.temperature ?? null,
    })),
    io: io ? { readSec: io.rIO_sec ?? 0, writeSec: io.wIO_sec ?? 0 } : null,
    home: os.homedir(),
  };
}

// ── Folder tree ──────────────────────────────────────────────────────────

export interface TreeEntry {
  name: string;
  path: string;
  size: number;
  kind: 'directory' | 'file' | 'other';
}

export interface TreeResult {
  path: string;
  parent: string | null;
  size: number;
  entries: TreeEntry[];
  otherSize: number;
  otherCount: number;
  scannedAt: string;
  cached: boolean;
}


/** du lines are "<bytes>\t<path>"; paths may contain tabs but never newlines in practice. */
export function parseDuOutput(stdout: string): Array<{ size: number; path: string }> {
  return stdout.split('\n').flatMap((line) => {
    const tab = line.indexOf('\t');
    if (tab <= 0) return [];
    const size = Number(line.slice(0, tab));
    return Number.isFinite(size) ? [{ size, path: line.slice(tab + 1) }] : [];
  });
}

/**
 * One `du` without a depth limit measures every folder below its root in the same time a depth-1
 * pass takes (du has to walk everything anyway). The explorer then opens any folder inside from this
 * index plus a readdir of that folder, instead of walking its whole subtree again.
 */
interface DirIndex {
  root: string;
  at: number;
  stale: boolean;
  sizes: Map<string, number>;
}

const INDEX_FRESH_MS = 30 * 60_000;
const INDEX_FILE = path.join(STORAGE_DIR, 'storage-dir-index.tsv');
const LSTAT_BATCH = 256;

let dirIndexes: DirIndex[] = [];
const indexScans = new Map<string, Promise<DirIndex>>();
let indexGeneration = 0;
/** Time of the last change through the storage tools: a scan started before it is born stale. */
let lastInvalidation = 0;

function isInside(target: string, root: string): boolean {
  return target === root || target.startsWith(root === '/' ? '/' : `${root}/`);
}

function coveringIndexes(target: string): DirIndex[] {
  return dirIndexes.filter((index) => isInside(target, index.root) && index.sizes.has(target));
}

async function scanDirSizes(target: string, lowPriority: boolean): Promise<Map<string, number>> {
  // -x stays on the folder's filesystem; folders only, at every depth.
  const { stdout } = await run('du', ['-x', '-b', '--', target], SCAN_TIMEOUT, lowPriority);
  const sizes = new Map<string, number>();
  for (const row of parseDuOutput(stdout)) sizes.set(row.path, row.size);
  return sizes;
}

/** Measures a folder's whole subtree and makes it an index, replacing indexes it contains. Deduplicated per folder. */
function buildIndex(root: string, lowPriority: boolean): Promise<DirIndex> {
  const running = indexScans.get(root);
  if (running) return running;
  const startedAt = Date.now();
  const generation = indexGeneration;
  const promise = scanDirSizes(root, lowPriority).then((sizes) => {
    if (generation !== indexGeneration) throw new StorageError('The index cache was cleared. Please rescan.', 409);
    const index: DirIndex = { root, at: Date.now(), stale: lastInvalidation > startedAt, sizes };
    dirIndexes = [...dirIndexes.filter((other) => !isInside(other.root, root)), index];
    scheduleIndexPersist();
    return index;
  }).finally(() => {
    if (indexScans.get(root) === promise) indexScans.delete(root);
  });
  indexScans.set(root, promise);
  return promise;
}

/** Rescans one folder and splices it into every index that holds it, carrying the size change up to each root. */
async function rescanInto(target: string): Promise<void> {
  const covering = coveringIndexes(target);
  if (covering.length === 0) {
    await buildIndex(target, false);
    return;
  }
  const startedAt = Date.now();
  const generation = indexGeneration;
  const fresh = await scanDirSizes(target, false);
  if (generation !== indexGeneration) throw new StorageError('The index cache was cleared. Please rescan.', 409);
  for (const index of covering) {
    if (index.root === target) {
      Object.assign(index, { sizes: new Map(fresh), at: Date.now(), stale: lastInvalidation > startedAt });
      continue;
    }
    const delta = (fresh.get(target) ?? 0) - (index.sizes.get(target) ?? 0);
    for (const key of [...index.sizes.keys()]) if (isInside(key, target)) index.sizes.delete(key);
    for (const [key, size] of fresh) index.sizes.set(key, size);
    for (let parent = path.dirname(target); ; parent = path.dirname(parent)) {
      index.sizes.set(parent, (index.sizes.get(parent) ?? 0) + delta);
      if (parent === index.root || parent === '/') break;
    }
  }
  scheduleIndexPersist();
}

async function treeFromIndex(target: string, index: DirIndex, cached: boolean): Promise<TreeResult> {
  const dirents = await fs.readdir(target, { withFileTypes: true }).catch(() => []);
  const rows: Array<{ size: number; path: string; kind: TreeEntry['kind'] }> = [];
  const toStat: string[] = [];
  for (const dirent of dirents) {
    const child = path.join(target, dirent.name);
    if (dirent.isDirectory()) {
      // A folder du did not report is another filesystem's mount point: du -x leaves those out.
      const size = index.sizes.get(child);
      if (size !== undefined) rows.push({ size, path: child, kind: 'directory' });
    } else {
      toStat.push(child);
    }
  }
  for (let i = 0; i < toStat.length; i += LSTAT_BATCH) {
    await Promise.all(toStat.slice(i, i + LSTAT_BATCH).map(async (child) => {
      const stat = await fs.lstat(child).catch(() => null);
      if (stat) rows.push({ size: stat.size, path: child, kind: stat.isFile() ? 'file' : 'other' });
    }));
  }
  rows.sort((a, b) => b.size - a.size);
  const kept = rows.slice(0, MAX_CHILDREN);
  const rest = rows.slice(MAX_CHILDREN);
  return {
    path: target,
    parent: target === '/' ? null : path.dirname(target),
    size: index.sizes.get(target) ?? rows.reduce((sum, row) => sum + row.size, 0),
    entries: kept.map((row) => ({ name: path.basename(row.path), path: row.path, size: row.size, kind: row.kind })),
    otherSize: rest.reduce((sum, row) => sum + row.size, 0),
    otherCount: rest.length,
    scannedAt: new Date(index.at).toISOString(),
    cached,
  };
}

/**
 * refresh: rescan this folder now (Rescan button, after a change). Otherwise a known index answers at once,
 * and an old or stale one is rebuilt in the background at low priority.
 * warm: on a cold index, scan at low priority (server start-up) instead of at full speed.
 */
export async function getFolderTree(input: unknown, refresh = false, warm = false): Promise<TreeResult> {
  const target = await resolveDirectory(input);
  if (refresh) {
    await rescanInto(target);
  } else {
    // The widest index is the one a background rebuild refreshes for the most folders at once.
    const known = coveringIndexes(target).sort((a, b) => a.root.length - b.root.length)[0];
    if (known) {
      if (known.stale || Date.now() - known.at > INDEX_FRESH_MS) buildIndex(known.root, true).catch(() => undefined);
      return treeFromIndex(target, known, true);
    }
    await buildIndex(target, warm);
  }
  const index = coveringIndexes(target).sort((a, b) => b.at - a.at)[0];
  if (!index) throw new StorageError('This folder could not be measured.', 500);
  return treeFromIndex(target, index, false);
}

let indexPersistTimer: NodeJS.Timeout | null = null;
let indexPersistOperation: Promise<void> = Promise.resolve();
function scheduleIndexPersist(): void {
  if (indexPersistTimer) return;
  indexPersistTimer = setTimeout(() => {
    indexPersistTimer = null;
    // "#" lines open an index with its metadata; the rows below are du's "<bytes>\t<path>".
    const chunks: string[] = [];
    for (const index of dirIndexes) {
      chunks.push(`#${JSON.stringify({ root: index.root, at: index.at, stale: index.stale })}\n`);
      for (const [key, size] of index.sizes) chunks.push(`${size}\t${key}\n`);
    }
    indexPersistOperation = indexPersistOperation.then(async () => {
      await fs.mkdir(STORAGE_DIR, { recursive: true });
      await fs.writeFile(`${INDEX_FILE}.tmp`, chunks.join(''));
      await fs.rename(`${INDEX_FILE}.tmp`, INDEX_FILE);
    }).catch((error) => console.warn('[storage] Could not save the folder index:', error));
  }, 5_000);
  indexPersistTimer.unref();
}

export async function getIndexCacheSize(): Promise<{ size: number }> {
  try {
    return { size: (await fs.stat(INDEX_FILE)).size };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { size: 0 };
    throw error;
  }
}

export async function clearIndexCache(): Promise<{ size: number }> {
  indexGeneration += 1;
  dirIndexes = [];
  indexScans.clear();
  if (indexPersistTimer) {
    clearTimeout(indexPersistTimer);
    indexPersistTimer = null;
  }
  const clearing = indexPersistOperation.then(async () => {
    await fs.rm(INDEX_FILE, { force: true });
    await fs.rm(`${INDEX_FILE}.tmp`, { force: true });
  });
  indexPersistOperation = clearing.catch(() => undefined);
  await clearing;
  return { size: 0 };
}

try {
  let current: DirIndex | null = null;
  for (const line of readFileSync(INDEX_FILE, 'utf8').split('\n')) {
    if (line.startsWith('#')) {
      const meta = JSON.parse(line.slice(1));
      current = { root: String(meta.root), at: Number(meta.at) || 0, stale: Boolean(meta.stale), sizes: new Map() };
      dirIndexes.push(current);
    } else if (current) {
      const tab = line.indexOf('\t');
      if (tab > 0) current.sizes.set(line.slice(tab + 1), Number(line.slice(0, tab)));
    }
  }
} catch {
  dirIndexes = [];
}

// ── Large files ──────────────────────────────────────────────────────────

export interface LargeFile {
  path: string;
  name: string;
  size: number;
  modified: string;
  owner: string;
  category: FileCategory;
}

export type FileCategory = 'video' | 'audio' | 'image' | 'archive' | 'disk-image' | 'database' | 'log' | 'backup' | 'code' | 'document' | 'other';

const CATEGORY_EXTENSIONS: Record<Exclude<FileCategory, 'other'>, string[]> = {
  video: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'ts'],
  audio: ['mp3', 'flac', 'wav', 'aac', 'ogg', 'm4a', 'opus'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'tif', 'tiff', 'raw', 'cr2', 'nef', 'heic', 'psd'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst', '7z', 'rar', 'deb', 'rpm'],
  'disk-image': ['iso', 'img', 'qcow2', 'vmdk', 'vdi', 'vhd', 'vhdx', 'dmg'],
  database: ['db', 'sqlite', 'sqlite3', 'sql', 'mdb', 'ibd', 'wal'],
  log: ['log', 'journal', 'out'],
  backup: ['bak', 'backup', 'old', 'swp', 'dump'],
  code: ['js', 'map', 'wasm', 'so', 'node', 'bin', 'jar', 'pyc'],
  document: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'json', 'txt'],
};

export function categorize(fileName: string): FileCategory {
  const lower = fileName.toLowerCase();
  if (/\.log(\.\d+)?(\.gz)?$/.test(lower)) return 'log';
  const extension = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  for (const [category, extensions] of Object.entries(CATEGORY_EXTENSIONS)) {
    if (extensions.includes(extension)) return category as FileCategory;
  }
  return 'other';
}

/** find -printf lines are "<bytes>\t<mtime epoch>\t<owner>\t<path>". */
export function parseFindOutput(stdout: string): LargeFile[] {
  return stdout.split('\n').flatMap((line) => {
    const parts = line.split('\t');
    if (parts.length < 4) return [];
    const [size, mtime, owner, ...rest] = parts;
    const filePath = rest.join('\t');
    const bytes = Number(size);
    const seconds = Number(mtime);
    if (!Number.isFinite(bytes) || !filePath) return [];
    return [{
      path: filePath,
      name: path.basename(filePath),
      size: bytes,
      modified: new Date((Number.isFinite(seconds) ? seconds : 0) * 1000).toISOString(),
      owner,
      category: categorize(path.basename(filePath)),
    }];
  });
}


export interface LargeFilesResult {
  path: string;
  minSizeMb: number;
  total: number;
  count: number;
  files: LargeFile[];
  scannedAt: string;
  cached: boolean;
}

export async function findLargeFiles(input: unknown, minSizeMb: unknown, refresh = false, warm = false): Promise<LargeFilesResult> {
  const target = await resolveDirectory(input);
  const min = Math.min(Math.max(Math.round(Number(minSizeMb) || DEFAULT_LARGE_MIN_MB), 1), 1024 * 1024);
  const key = `${min}:${target}`;
  if (warm && !refresh && !largeFilesCache.has(key)) return largeFilesCache.get(key, () => scanLargeFiles(target, min, true), true);
  return largeFilesCache.get(key, (lowPriority) => scanLargeFiles(target, min, lowPriority), refresh);
}

async function scanLargeFiles(target: string, min: number, lowPriority: boolean): Promise<LargeFilesResult> {
  const { stdout } = await run('find', [target, '-xdev', '-type', 'f', '-size', `+${min}M`, '-printf', '%s\\t%T@\\t%u\\t%p\\n'], SCAN_TIMEOUT, lowPriority);
  const files = parseFindOutput(stdout).sort((a, b) => b.size - a.size);
  const result: LargeFilesResult = {
    path: target,
    minSizeMb: min,
    total: files.reduce((sum, file) => sum + file.size, 0),
    count: files.length,
    files: files.slice(0, MAX_LARGE_FILES),
    scannedAt: new Date().toISOString(),
    cached: false,
  };
  return result;
}

/** Any change makes cached sizes wrong: they are rescanned on next read (forced reads wait for it). */
export function invalidateCaches(): void {
  lastInvalidation = Date.now();
  for (const index of dirIndexes) index.stale = true;
  scheduleIndexPersist();
  largeFilesCache.markStale();
}

// ── Scan cache ───────────────────────────────────────────────────────────
// Walking a whole disk takes tens of seconds, so scans are served stale-while-revalidate:
// a known result comes back at once and a low-priority rescan refreshes it in the background.
// Results are kept on disk so a backend restart does not start from nothing.

class ScanCache<T extends { cached: boolean }> {
  private entries = new Map<string, { at: number; stale: boolean; result: T }>();
  private inflight = new Map<string, Promise<T>>();
  /** Bumped by markStale: a scan started before a change must not overwrite fresher knowledge. */
  private generation = 0;

  constructor(private onChange: () => void) {}

  async get(key: string, scan: (lowPriority: boolean) => Promise<T>, refresh: boolean): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && !refresh) {
      if (hit.stale || Date.now() - hit.at > SCAN_FRESH_MS) this.load(key, scan, true).catch(() => undefined);
      return { ...hit.result, cached: true };
    }
    return this.load(key, scan, false);
  }

  has(key: string): boolean {
    const hit = this.entries.get(key);
    return Boolean(hit && !hit.stale && Date.now() - hit.at <= SCAN_FRESH_MS);
  }

  private load(key: string, scan: (lowPriority: boolean) => Promise<T>, lowPriority: boolean): Promise<T> {
    const running = this.inflight.get(key);
    if (running) return running;
    const generation = this.generation;
    const promise = scan(lowPriority).then((result) => {
      if (generation === this.generation) {
        this.entries.delete(key);
        this.entries.set(key, { at: Date.now(), stale: false, result });
        while (this.entries.size > MAX_CACHED_SCANS) this.entries.delete(this.entries.keys().next().value as string);
        this.onChange();
      }
      return result;
    }).finally(() => {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    });
    this.inflight.set(key, promise);
    return promise;
  }

  /** Sizes changed: keep showing the old numbers, but rescan before trusting them again. */
  markStale(): void {
    this.generation += 1;
    this.inflight.clear();
    for (const entry of this.entries.values()) entry.stale = true;
    this.onChange();
  }

  toJSON() {
    return [...this.entries.entries()];
  }

  restore(rows: unknown): void {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[1]?.result) continue;
      this.entries.set(row[0], { at: Number(row[1].at) || 0, stale: Boolean(row[1].stale), result: row[1].result });
    }
  }
}

let persistTimer: NodeJS.Timeout | null = null;
function schedulePersist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const data = JSON.stringify({ large: largeFilesCache.toJSON() });
    fs.mkdir(STORAGE_DIR, { recursive: true })
      .then(() => fs.writeFile(`${SCAN_CACHE_FILE}.tmp`, data))
      .then(() => fs.rename(`${SCAN_CACHE_FILE}.tmp`, SCAN_CACHE_FILE))
      .catch((error) => console.warn('[storage] Could not save the scan cache:', error));
  }, 2_000);
  persistTimer.unref();
}

const largeFilesCache = new ScanCache<LargeFilesResult>(schedulePersist);

try {
  const saved = JSON.parse(readFileSync(SCAN_CACHE_FILE, 'utf8'));
  largeFilesCache.restore(saved.large);
} catch {
  // No cache yet, or an unreadable one: the first scans rebuild it.
}

const DEFAULT_LARGE_MIN_MB = 100;

/** Scans what the storage overview shows first, one after the other, so the first visit is instant. */
export async function warmStorageCache(): Promise<void> {
  const root = dirIndexes.find((index) => index.root === '/');
  if (!root || root.stale || Date.now() - root.at > INDEX_FRESH_MS) await buildIndex('/', true).catch(() => undefined);
  if (!largeFilesCache.has(`${DEFAULT_LARGE_MIN_MB}:/`)) await findLargeFiles('/', DEFAULT_LARGE_MIN_MB, false, true).catch(() => undefined);
}


export async function deleteFile(input: unknown) {
  if (typeof input !== 'string' || !path.isAbsolute(input)) throw new StorageError('An absolute file path is required.');
  const target = path.normalize(input);
  if (isProtected(target)) throw new StorageError('System files cannot be deleted from here.', 403);
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat) throw new StorageError('This file no longer exists.', 404);
  if (!stat.isFile()) throw new StorageError('Only regular files can be deleted from here.');
  await fs.unlink(target);
  invalidateCaches();
  return { path: target, freed: stat.size };
}

// ── File operations (explorer toolbar) ───────────────────────────────────

const MAX_BATCH = 500;
const COMPRESS_TIMEOUT = 15 * 60_000;

function absoluteTarget(input: unknown): string {
  if (typeof input !== 'string' || !path.isAbsolute(input) || input.includes('\0')) throw new StorageError('An absolute path is required.');
  return path.normalize(input).replace(/(.)\/+$/, '$1');
}

function absoluteTargets(input: unknown): string[] {
  if (!Array.isArray(input) || input.length === 0) throw new StorageError('Select at least one item.');
  if (input.length > MAX_BATCH) throw new StorageError(`Select at most ${MAX_BATCH} items at once.`);
  return [...new Set(input.map(absoluteTarget))];
}

/**
 * Folders too structural to delete or rename, even outside the system prefixes:
 * top-level folders (/var, /home, /opt…), the server user's home and anything containing it.
 */
function isStructural(target: string): boolean {
  const home = os.homedir();
  return target.split('/').filter(Boolean).length < 2 || target === home || home.startsWith(`${target}/`);
}

function assertModifiable(target: string): void {
  if (isProtected(target)) throw new StorageError('System files cannot be changed from here.', 403);
  if (isStructural(target)) throw new StorageError('Top-level folders and the home folder cannot be changed from here.', 403);
}

/** A folder on another device than its parent is a mount point: never remove or rename one. */
async function isMountPoint(target: string): Promise<boolean> {
  const [self, parent] = await Promise.all([fs.lstat(target), fs.lstat(path.dirname(target))]);
  return self.isDirectory() && self.dev !== parent.dev;
}

function validName(input: unknown): string {
  const name = typeof input === 'string' ? input.trim() : '';
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\0') || Buffer.byteLength(name) > 255) {
    throw new StorageError('Enter a valid name, without "/".');
  }
  return name;
}

export async function deleteEntries(input: unknown) {
  const targets = absoluteTargets(input);
  const deleted: string[] = [];
  const failed: Array<{ path: string; error: string }> = [];
  let freed = 0;
  for (const target of targets) {
    try {
      assertModifiable(target);
      const stat = await fs.lstat(target).catch(() => null);
      if (!stat) throw new StorageError('It no longer exists.', 404);
      if (stat.isDirectory()) {
        if (await isMountPoint(target)) throw new StorageError('Mount points cannot be deleted.', 403);
        const size = await duSize([target]);
        await fs.rm(target, { recursive: true });
        freed += size;
      } else {
        await fs.unlink(target);
        freed += stat.size;
      }
      deleted.push(target);
    } catch (error) {
      failed.push({ path: target, error: error instanceof Error ? error.message : 'Could not delete.' });
    }
  }
  if (deleted.length) invalidateCaches();
  return { deleted, failed, freed };
}

/** Copies each item next to itself ("name copy.ext") and returns the copies' paths. */
export async function duplicateEntries(input: unknown) {
  const targets = absoluteTargets(input);
  const created: string[] = [];
  const failed: Array<{ path: string; error: string }> = [];
  for (const target of targets) {
    try {
      if (isProtected(target) || isProtected(path.dirname(target)) || path.dirname(target) === '/') {
        throw new StorageError('Copies cannot be written in system or top-level folders.', 403);
      }
      const stat = await fs.lstat(target).catch(() => null);
      if (!stat) throw new StorageError('It no longer exists.', 404);
      if (stat.isDirectory() && await isMountPoint(target)) throw new StorageError('Mount points cannot be duplicated.', 403);
      const name = await copyName(path.dirname(target), path.basename(target), stat.isDirectory());
      const destination = path.join(path.dirname(target), name);
      await fs.cp(target, destination, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, preserveTimestamps: true });
      created.push(destination);
    } catch (error) {
      failed.push({ path: target, error: error instanceof Error ? error.message : 'Could not duplicate.' });
    }
  }
  if (created.length) invalidateCaches();
  return { created, failed };
}

export async function renameEntry(input: unknown, newName: unknown) {
  const target = absoluteTarget(input);
  assertModifiable(target);
  const name = validName(newName);
  const stat = await fs.lstat(target).catch(() => null);
  if (!stat) throw new StorageError('This item no longer exists.', 404);
  if (stat.isDirectory() && await isMountPoint(target)) throw new StorageError('Mount points cannot be renamed.', 403);
  const destination = path.join(path.dirname(target), name);
  if (destination === target) return { path: target };
  if (await fs.lstat(destination).catch(() => null)) throw new StorageError(`"${name}" already exists in this folder.`, 409);
  await fs.rename(target, destination);
  invalidateCaches();
  return { path: destination };
}

export async function compressEntries(input: unknown, archiveName: unknown) {
  const targets = absoluteTargets(input);
  const parent = path.dirname(targets[0]);
  if (targets.some((target) => path.dirname(target) !== parent)) throw new StorageError('Items to compress must be in the same folder.');
  if (isProtected(parent) || parent === '/') throw new StorageError('Archives cannot be written in system folders.', 403);
  for (const target of targets) {
    if (!(await fs.lstat(target).catch(() => null))) throw new StorageError(`${path.basename(target)} no longer exists.`, 404);
  }

  const fallback = targets.length === 1 ? path.basename(targets[0]) : path.basename(parent) || 'archive';
  let name = typeof archiveName === 'string' && archiveName.trim() ? validName(archiveName) : `${fallback}.tar.gz`;
  if (!/\.(tar\.gz|tgz)$/i.test(name)) name += '.tar.gz';
  const destination = path.join(parent, name);
  if (await fs.lstat(destination).catch(() => null)) throw new StorageError(`"${name}" already exists in this folder.`, 409);

  // "./name" keeps tar from reading a leading "-" in a file name as an option.
  await run('tar', ['-czf', destination, '-C', parent, ...targets.map((target) => `./${path.basename(target)}`)], COMPRESS_TIMEOUT);
  const stat = await fs.stat(destination);
  invalidateCaches();
  return { path: destination, size: stat.size };
}

// ── Cleanup suggestions ──────────────────────────────────────────────────

type CleanupTarget = {
  id: string;
  label: string;
  description: string;
  risk: 'safe' | 'review';
  measure: () => Promise<{ size: number; items: number }>;
  clean: () => Promise<void>;
};

async function duSize(paths: string[]): Promise<number> {
  const existing = (await Promise.all(paths.map(async (p) => (await fs.stat(p).catch(() => null)) ? p : null)))
    .filter((p): p is string => p !== null);
  if (existing.length === 0) return 0;
  const { stdout } = await run('du', ['-s', '-b', '-c', '--', ...existing], 60_000);
  return parseDuOutput(stdout).find((row) => row.path === 'total')?.size ?? 0;
}

/** Lists regular files under `roots` matching find predicates, with their sizes. */
async function findFiles(roots: string[], predicates: string[]): Promise<Array<{ path: string; size: number }>> {
  const existing = (await Promise.all(roots.map(async (p) => (await fs.stat(p).catch(() => null)) ? p : null)))
    .filter((p): p is string => p !== null);
  if (existing.length === 0) return [];
  const { stdout } = await run('find', [...existing, '-xdev', '-type', 'f', ...predicates, '-printf', '%s\\t%p\\n'], 60_000);
  return stdout.split('\n').flatMap((line) => {
    const tab = line.indexOf('\t');
    return tab > 0 ? [{ size: Number(line.slice(0, tab)) || 0, path: line.slice(tab + 1) }] : [];
  });
}

async function emptyDirectory(directory: string): Promise<void> {
  const entries = await fs.readdir(directory).catch(() => []);
  await Promise.all(entries.map((entry) => fs.rm(path.join(directory, entry), { recursive: true, force: true })));
}

const home = os.homedir();
const ROTATED_LOG_PREDICATES = ['(', '-name', '*.gz', '-o', '-name', '*.[0-9]', '-o', '-name', '*.old', ')'];
const OLD_TMP_PREDICATES = ['-mtime', '+7'];

const CLEANUP_TARGETS: CleanupTarget[] = [
  {
    id: 'apt-cache', label: 'Package cache', risk: 'safe',
    description: 'Downloaded .deb packages kept by apt after installation.',
    measure: async () => {
      const files = await findFiles(['/var/cache/apt/archives'], ['-name', '*.deb']);
      return { size: files.reduce((s, f) => s + f.size, 0), items: files.length };
    },
    clean: async () => { await run('apt-get', ['clean'], 120_000); },
  },
  {
    id: 'journal', label: 'System journal', risk: 'safe',
    description: 'systemd journal entries older than 7 days.',
    measure: async () => ({ size: await duSize(['/var/log/journal', '/run/log/journal']), items: 0 }),
    clean: async () => { await run('journalctl', ['--vacuum-time=7d'], 120_000); },
  },
  {
    id: 'rotated-logs', label: 'Rotated logs', risk: 'safe',
    description: 'Compressed and numbered log archives in /var/log (*.gz, *.1, *.old).',
    measure: async () => {
      const files = await findFiles(['/var/log'], ROTATED_LOG_PREDICATES);
      return { size: files.reduce((s, f) => s + f.size, 0), items: files.length };
    },
    clean: async () => {
      const files = await findFiles(['/var/log'], ROTATED_LOG_PREDICATES);
      await Promise.all(files.map((f) => fs.unlink(f.path).catch(() => undefined)));
    },
  },
  {
    id: 'tmp', label: 'Old temporary files', risk: 'review',
    description: 'Files in /tmp and /var/tmp untouched for more than 7 days.',
    measure: async () => {
      const files = await findFiles(['/tmp', '/var/tmp'], OLD_TMP_PREDICATES);
      return { size: files.reduce((s, f) => s + f.size, 0), items: files.length };
    },
    clean: async () => {
      const files = await findFiles(['/tmp', '/var/tmp'], OLD_TMP_PREDICATES);
      await Promise.all(files.map((f) => fs.unlink(f.path).catch(() => undefined)));
    },
  },
  {
    id: 'coredumps', label: 'Crash dumps', risk: 'safe',
    description: 'Core dumps written by systemd-coredump after a program crashed.',
    measure: async () => ({ size: await duSize(['/var/lib/systemd/coredump', '/var/crash']), items: 0 }),
    clean: async () => { await emptyDirectory('/var/lib/systemd/coredump'); await emptyDirectory('/var/crash'); },
  },
  {
    id: 'dev-caches', label: 'Developer caches', risk: 'safe',
    description: 'npm, yarn and pip download caches. They are rebuilt on the next install.',
    measure: async () => ({ size: await duSize([path.join(home, '.npm/_cacache'), path.join(home, '.cache/yarn'), path.join(home, '.cache/pip')]), items: 0 }),
    clean: async () => {
      await Promise.all([path.join(home, '.npm/_cacache'), path.join(home, '.cache/yarn'), path.join(home, '.cache/pip')]
        .map((p) => fs.rm(p, { recursive: true, force: true })));
    },
  },
  {
    id: 'pm2-logs', label: 'PM2 logs', risk: 'review',
    description: 'Output logs of PM2-managed apps in ~/.pm2/logs. Files are emptied, not removed.',
    measure: async () => {
      const files = await findFiles([path.join(home, '.pm2/logs')], ['-name', '*.log']);
      return { size: files.reduce((s, f) => s + f.size, 0), items: files.length };
    },
    clean: async () => {
      const files = await findFiles([path.join(home, '.pm2/logs')], ['-name', '*.log']);
      await Promise.all(files.map((f) => fs.truncate(f.path, 0).catch(() => undefined)));
    },
  },
  {
    id: 'trash', label: 'Trash', risk: 'review',
    description: 'Files moved to the desktop trash of the server user.',
    measure: async () => ({ size: await duSize([path.join(home, '.local/share/Trash')]), items: 0 }),
    clean: async () => {
      await emptyDirectory(path.join(home, '.local/share/Trash/files'));
      await emptyDirectory(path.join(home, '.local/share/Trash/info'));
    },
  },
];

export async function getCleanupSuggestions() {
  const items = await Promise.all(CLEANUP_TARGETS.map(async (target) => {
    try {
      const measured = await target.measure();
      return { id: target.id, label: target.label, description: target.description, risk: target.risk, ...measured, error: null };
    } catch (error) {
      return { id: target.id, label: target.label, description: target.description, risk: target.risk, size: 0, items: 0,
        error: error instanceof Error ? error.message : 'Could not measure' };
    }
  }));
  return { items, total: items.reduce((sum, item) => sum + item.size, 0) };
}

export async function runCleanup(id: unknown) {
  const target = CLEANUP_TARGETS.find((t) => t.id === id);
  if (!target) throw new StorageError('Unknown cleanup target.', 404);
  const before = await target.measure();
  await target.clean();
  const after = await target.measure().catch(() => ({ size: 0, items: 0 }));
  invalidateCaches();
  return { id: target.id, freed: Math.max(0, before.size - after.size) };
}
