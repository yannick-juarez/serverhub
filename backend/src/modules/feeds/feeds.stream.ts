import type { Request, Response } from 'express';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { openRemote, parseRemoteUrl, RemoteFileError } from '../files/remote-download';

const MAX_BYTES = 64 * 1024 * 1024;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export async function streamFeed(req: Request, res: Response): Promise<void> {
  let url = parseRemoteUrl(req.query.url);
  const range = req.header('range');
  if (range && !/^bytes=\d+-\d*$/.test(range)) throw new RemoteFileError('Invalid byte range.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  const onClose = () => controller.abort();
  res.once('close', onClose);
  try {
    for (let redirects = 0; ; redirects++) {
      const upstream = await openRemote(url, controller.signal, range);
      const status = upstream.statusCode ?? 0;
      if (REDIRECTS.has(status)) {
        const location = upstream.headers.location;
        upstream.destroy();
        if (!location || redirects >= 5) throw new RemoteFileError('Too many redirects or missing redirect URL.', 502);
        url = parseRemoteUrl(new URL(location, url).href);
        continue;
      }
      if (status !== 200 && status !== 206) {
        upstream.destroy();
        throw new RemoteFileError(`Feed request failed (HTTP ${status}).`, 502);
      }
      if (Number(upstream.headers['content-length'] ?? 0) > MAX_BYTES) {
        upstream.destroy();
        throw new RemoteFileError('Feed resource exceeds the 64 MB limit.', 413);
      }
      res.status(status);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Feed-Source-Url', url.href);
      for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges'] as const) {
        const value = upstream.headers[header];
        if (value) res.setHeader(header, value);
      }
      let bytes = 0;
      const limiter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          callback(bytes > MAX_BYTES ? new Error('Feed resource exceeds the 64 MB limit.') : null, chunk);
        },
      });
      await pipeline(upstream, limiter, res, { signal: controller.signal });
      return;
    }
  } catch (error) {
    if (res.destroyed || res.headersSent) {
      if (!res.destroyed) res.destroy(error instanceof Error ? error : undefined);
      return;
    }
    if (error instanceof RemoteFileError) throw error;
    throw new RemoteFileError(controller.signal.aborted ? 'Feed request timed out.' : 'Unable to load the feed resource.', 502);
  } finally {
    clearTimeout(timeout);
    res.removeListener('close', onClose);
  }
}
