import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { STORAGE_DIR } from '../storage/paths';

/**
 * Reduced copies of the images graphs show (`/api/graph-photos/<token>?w=256`), kept on disk in storage/cache/thumbs:
 * a map of 150 photos would otherwise download the 150 originals.
 */
export const THUMB_SIZES = [128, 256, 512, 1024];
/** A photo of the web may change behind its URL (a webcam): its copies are made again after this. */
const URL_MAX_AGE_MS = 10 * 60_000;
const MAX_CACHE_BYTES = 512 * 1024 * 1024;
/** Copies written between two looks at the size of the cache. */
const PRUNE_EVERY = 200;
/** Images decoded at the same time: each large photo takes tens of MB of memory. */
const MAX_PARALLEL = 3;
const MAX_PIXELS = 120_000_000;
const FORMATS = new Set(['jpeg', 'png', 'gif', 'webp', 'heif']);

const directory = () => path.join(STORAGE_DIR, 'cache', 'thumbs');
const pending = new Map<string, Promise<Buffer>>();
const waiting: (() => void)[] = [];
let running = 0;
let written = 0;

/** The size asked for, or null for the original. Only a few sizes exist, so a link cannot fill the disk with copies. */
export const thumbSize = (value: unknown): number | null => THUMB_SIZES.find((size) => String(size) === value) ?? null;

async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try { return await job(); } finally {
    // The place goes straight to the next in line, or is freed.
    const next = waiting.shift();
    if (next) next(); else running--;
  }
}

async function reduce(input: string | Buffer, size: number): Promise<Buffer> {
  const image = sharp(input, { limitInputPixels: MAX_PIXELS, failOn: 'error' });
  // The content decides, not the extension: an SVG named .jpg could reach other files.
  const { format } = await image.metadata();
  if (!format || !FORMATS.has(format)) throw new Error('Not an image.');
  return image.rotate().resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
}

/** Drops the oldest copies once the cache is too large. */
async function prune(): Promise<void> {
  const names = await fs.readdir(directory()).catch(() => [] as string[]);
  const files: { file: string; size: number; time: number }[] = [];
  for (const name of names) {
    const file = path.join(directory(), name);
    const stat = await fs.stat(file).catch(() => null);
    if (stat?.isFile()) files.push({ file, size: stat.size, time: stat.mtimeMs });
  }
  let total = files.reduce((sum, item) => sum + item.size, 0);
  if (total <= MAX_CACHE_BYTES) return;
  for (const { file, size } of files.sort((a, b) => a.time - b.time)) {
    if (total <= MAX_CACHE_BYTES * 0.8) break;
    await fs.rm(file, { force: true });
    total -= size;
  }
}

/** A WebP copy that fits in `size` × `size`, upright. `version` changes with the file; without one, the copy expires. */
export function thumbnail(source: { id: string; version?: string }, size: number, load: () => Promise<string | Buffer>): Promise<Buffer> {
  const key = createHash('sha256').update(JSON.stringify([source.id, source.version ?? '', size])).digest('hex');
  const current = pending.get(key);
  if (current) return current;
  const job = (async () => {
    const file = path.join(directory(), `${key}.webp`);
    const stat = await fs.stat(file).catch(() => null);
    if (stat && (source.version !== undefined || Date.now() - stat.mtimeMs < URL_MAX_AGE_MS)) {
      const cached = await fs.readFile(file).catch(() => null);
      if (cached) return cached;
    }
    const image = await inTurn(async () => reduce(await load(), size));
    // Written aside then renamed: a reader never sees half a file. A full disk only costs the cache.
    const draft = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.mkdir(directory(), { recursive: true });
      await fs.writeFile(draft, image);
      await fs.rename(draft, file);
      if (++written % PRUNE_EVERY === 0) void prune().catch(() => undefined);
    } catch { await fs.rm(draft, { force: true }).catch(() => undefined); }
    return image;
  })().finally(() => pending.delete(key));
  pending.set(key, job);
  return job;
}
