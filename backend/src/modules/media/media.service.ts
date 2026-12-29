import { promises as fs } from 'fs';
import path from 'path';
import { createHmac } from 'crypto';
import jwt from 'jsonwebtoken';
import { config } from '../../config/env';
import { resolveFilePath } from '../files/files.service';
import { cachedSourceFile, parseSourcePath } from '../files/source-files.service';

/**
 * Media tickets let <img>, <video> and <audio> load a file without an Authorization header:
 * a short-lived token signed for one resolved file path, checked by the stream endpoint.
 */

export type MediaSource = 'files' | 'storage';
export type MediaKind = 'image' | 'video' | 'audio' | 'pdf' | 'text';

const TICKET_TTL_SECONDS = 2 * 60 * 60;
const TICKET_PURPOSE = 'media';

/**
 * Tickets use a key derived from the session secret, never the secret itself: a ticket must not pass
 * requireAuth as a session token, and a session token must not open files through the stream endpoint.
 */
function ticketKey(): string {
  return createHmac('sha256', config.jwt.secret).update('serverhub-media-ticket').digest('hex');
}

const KIND_EXTENSIONS: Record<MediaKind, string[]> = {
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'svg', 'ico'],
  video: ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'],
  audio: ['mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus'],
  pdf: ['pdf'],
  text: ['txt', 'md', 'json', 'log', 'csv', 'xml', 'yml', 'yaml', 'ini', 'conf', 'env', 'sh', 'js', 'ts', 'tsx', 'jsx', 'css', 'html', 'sql', 'py', 'go'],
};

/** The storage tools can reach any file on the server: only media types are served from there, never text. */
const STORAGE_KINDS: MediaKind[] = ['image', 'video', 'audio', 'pdf'];

class MediaError extends Error {
  constructor(message: string, public statusCode = 400) {
    super(message);
  }
}

export function mediaKind(fileName: string): MediaKind | null {
  const extension = path.extname(fileName).slice(1).toLowerCase();
  for (const [kind, extensions] of Object.entries(KIND_EXTENSIONS)) {
    if (extensions.includes(extension)) return kind as MediaKind;
  }
  return null;
}

type TicketPayload = { purpose: typeof TICKET_PURPOSE; path: string; sub: string };

async function resolveSource(source: MediaSource, input: unknown, environmentId: string): Promise<string> {
  if (typeof input !== 'string' || !input) throw new MediaError('A file path is required.');
  // A file of an FTP or SFTP source is opened from a local copy, so that videos can seek.
  if (source === 'files') return parseSourcePath(input) ? cachedSourceFile(environmentId, input) : resolveFilePath(environmentId, input);
  if (!path.isAbsolute(input)) throw new MediaError('The path must be absolute.');
  const real = await fs.realpath(path.normalize(input)).catch(() => {
    throw new MediaError('This file no longer exists.', 404);
  });
  const kind = mediaKind(real);
  if (!kind || !STORAGE_KINDS.includes(kind)) throw new MediaError('Only images, videos, audio and PDF files can be opened from here.', 403);
  return real;
}

export async function createTicket(source: MediaSource, input: unknown, username: string, environmentId: string) {
  const resolved = await resolveSource(source, input, environmentId);
  const stat = await fs.stat(resolved).catch(() => null);
  if (!stat) throw new MediaError('This file no longer exists.', 404);
  if (!stat.isFile()) throw new MediaError('Only files can be opened.');

  const payload: TicketPayload = { purpose: TICKET_PURPOSE, path: resolved, sub: username };
  const ticket = jwt.sign(payload, ticketKey(), { expiresIn: TICKET_TTL_SECONDS });
  return {
    ticket,
    name: path.basename(resolved),
    size: stat.size,
    kind: mediaKind(resolved),
    modified: stat.mtime.toISOString(),
  };
}

export function readTicket(ticket: unknown): string {
  if (typeof ticket !== 'string' || !ticket) throw new MediaError('Missing media ticket.', 401);
  let payload: TicketPayload;
  try {
    payload = jwt.verify(ticket, ticketKey()) as TicketPayload;
  } catch {
    throw new MediaError('This media link has expired. Open the file again.', 401);
  }
  // A regular session token is not a media ticket, and vice versa.
  if (payload.purpose !== TICKET_PURPOSE || typeof payload.path !== 'string') throw new MediaError('Invalid media ticket.', 401);
  return payload.path;
}
