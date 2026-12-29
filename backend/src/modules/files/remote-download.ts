import dns from 'dns/promises';
import http from 'http';
import https from 'https';
import { BlockList, isIP } from 'net';
import { createWriteStream } from 'fs';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';

export class RemoteFileError extends Error {
  constructor(message: string, public readonly statusCode = 400) { super(message); }
}

const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) blocked.addSubnet(address, prefix, 'ipv4');
for (const [address, prefix] of [['2001::', 32], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  blocked.addSubnet(address, prefix, 'ipv6');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  return family === 4 ? !blocked.check(address, 'ipv4')
    : family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

export function parseRemoteUrl(value: unknown): URL {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) throw new RemoteFileError('An HTTP(S) URL is required.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new RemoteFileError('Invalid remote file URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new RemoteFileError('Use an HTTP(S) URL without embedded credentials.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && !isPublicAddress(host)) throw new RemoteFileError('Remote files must use a public internet address.');
  url.hash = '';
  return url;
}

export async function openRemote(url: URL, signal: AbortSignal, range?: string, headers: Record<string, string> = {},
  { method = 'GET', body }: { method?: string; body?: string } = {}): Promise<http.IncomingMessage> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }]
    : await dns.lookup(hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new RemoteFileError('Remote files must use a public internet address.');
  }
  const { address, family } = addresses[0];
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      signal, method,
      agent: false,
      // Pin the validated DNS answer rather than resolving again when connecting.
      lookup: (_host, options, callback) => {
        if (options.all) callback(null, [{ address, family }]);
        else callback(null, address, family);
      },
      headers: { 'User-Agent': 'ServerHub/remote-file', 'Accept-Encoding': 'identity', ...(range ? { Range: range } : {}), ...headers },
    }, resolve);
    request.on('error', reject);
    request.end(body);
  });
}

export async function downloadRemoteFile(urlValue: string, destination: string): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  const maxBytes = 300 * 1024 * 1024;
  try {
    let url = parseRemoteUrl(urlValue);
    for (let redirects = 0; ; redirects++) {
      const response = await openRemote(url, controller.signal);
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.location;
        response.destroy();
        if (!location || redirects >= 5) throw new RemoteFileError('Too many redirects or missing redirect URL.', 502);
        url = parseRemoteUrl(new URL(location, url).href);
        continue;
      }
      if (status < 200 || status >= 300 || status === 204 || status === 206) {
        response.destroy();
        throw new RemoteFileError(`Remote download failed (HTTP ${status}).`, 502);
      }
      const length = Number(response.headers['content-length']);
      if (Number.isFinite(length) && length > maxBytes) {
        response.destroy();
        throw new RemoteFileError('Remote file exceeds the 300 MB limit.', 413);
      }
      let bytes = 0;
      const limiter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytes += chunk.length;
          callback(bytes > maxBytes ? new RemoteFileError('Remote file exceeds the 300 MB limit.', 413) : null, chunk);
        },
      });
      await pipeline(response, limiter, createWriteStream(destination, { flags: 'wx', mode: 0o600 }), { signal: controller.signal });
      return;
    }
  } catch (error) {
    if (error instanceof RemoteFileError) throw error;
    throw new RemoteFileError(controller.signal.aborted ? 'Remote download timed out.' : `Remote download failed: ${error instanceof Error ? error.message : 'Network error'}`, 502);
  } finally {
    clearTimeout(timer);
  }
}
