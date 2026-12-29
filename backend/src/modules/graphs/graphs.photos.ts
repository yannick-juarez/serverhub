import { createHmac, timingSafeEqual } from 'crypto';
import { promises as dns } from 'dns';
import { createReadStream, promises as fs } from 'fs';
import net from 'net';
import path from 'path';
import { Router, type Request, type Response } from 'express';
import { config } from '../../config/env';
import { asyncHandler } from '../../middleware/asyncHandler';
import { thumbnail, thumbSize } from './graphs.thumbs';

/**
 * Contact photos bound by a graph (a URL prefix + column, or a local folder + column) are served through
 * capability links: `/api/graph-photos/<payload>.<signature>`. Only the engine signs them, for one file
 * it already confined to a folder or one http(s) URL, so <img> tags load them without a session header
 * and they stay valid once synced into a contact.
 */

export const PHOTO_PREFIX = '/api/graph-photos/';
export const PHOTO_PATTERN = /^\/api\/graph-photos\/[A-Za-z0-9_-]{1,4000}\.[A-Za-z0-9_-]{43}$/;
const IMAGE_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
};
const MAX_BYTES = 10 * 1024 * 1024;
/** Photos of a phone or a camera pass the limit above: they are still reduced, never sent whole. */
const MAX_REDUCED_BYTES = 80 * 1024 * 1024;

type PhotoRef = { k: 'file' | 'url'; v: string };

/** A key derived from the session secret: a photo link is never a session token, nor the reverse. */
const key = (): string => createHmac('sha256', config.jwt.secret).update('serverhub-graph-photo').digest('hex');
const sign = (payload: string): string => createHmac('sha256', key()).update(payload).digest('base64url');

export function signPhoto(kind: PhotoRef['k'], value: string): string {
  const payload = Buffer.from(JSON.stringify({ k: kind, v: value } satisfies PhotoRef)).toString('base64url');
  return `${PHOTO_PREFIX}${payload}.${sign(payload)}`;
}

export function readPhoto(token: string): PhotoRef | null {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const ref = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as PhotoRef;
    return (ref.k === 'file' || ref.k === 'url') && typeof ref.v === 'string' ? ref : null;
  } catch { return null; }
}

export const isImageFile = (file: string): boolean => path.extname(file).toLowerCase() in IMAGE_TYPES;

/** Loopback, private, link-local and other non-public addresses: a graph must not reach the server's own network. */
function isPrivateAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224;
  }
  const lower = address.toLowerCase();
  if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7));
  return lower === '::' || lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80');
}

async function assertPublicUrl(url: URL): Promise<void> {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public http(s) images are loaded.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((item) => item.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error('This image host is not reachable from the server.');
}

async function fetchImage(source: string): Promise<{ type: string; body: Buffer }> {
  let url = new URL(source);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicUrl(url);
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Accept: 'image/*' } });
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      url = new URL(response.headers.get('location')!, url);
      continue;
    }
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!response.ok || !/^image\/(jpeg|png|gif|webp|avif)$/.test(type)) throw new Error('Not an image.');
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('Image too large.');
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > MAX_BYTES) throw new Error('Image too large.');
    return { type, body };
  }
  throw new Error('Too many redirects.');
}

async function servePhoto(req: Request, res: Response): Promise<void> {
  const ref = readPhoto(req.params.token);
  if (!ref) { res.status(404).end(); return; }
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const size = thumbSize(req.query.w);
  if (ref.k === 'file') {
    const stat = await fs.stat(ref.v).catch(() => null);
    if (!stat?.isFile() || stat.size > (size ? MAX_REDUCED_BYTES : MAX_BYTES) || !isImageFile(ref.v)) { res.status(404).end(); return; }
    if (size) {
      const reduced = await thumbnail({ id: `file:${ref.v}`, version: `${stat.size}:${stat.mtimeMs}` }, size, async () => ref.v).catch(() => null);
      if (reduced) res.type('image/webp').send(reduced); else res.status(404).end();
      return;
    }
    res.type(IMAGE_TYPES[path.extname(ref.v).toLowerCase()]);
    createReadStream(ref.v).on('error', () => res.destroy()).pipe(res);
    return;
  }
  try {
    if (size) {
      const reduced = await thumbnail({ id: `url:${ref.v}` }, size, async () => (await fetchImage(ref.v)).body);
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.type('image/webp').send(reduced);
      return;
    }
    const image = await fetchImage(ref.v);
    res.type(image.type).send(image.body);
  } catch {
    res.status(404).end();
  }
}

/** GET /api/graph-photos/:token – no session header: the signed link is the credential. */
export const graphPhotosRouter = Router().get('/:token', asyncHandler(servePhoto));
