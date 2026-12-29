import dns from 'dns/promises';
import { isIP } from 'net';
import { Readable } from 'stream';
import { hasServerAccess } from '../environments/environments.service';
import { isPublicAddress, openRemote, parseRemoteUrl, RemoteFileError } from '../files/remote-download';
import { ConnectionError } from './connections.service';

/**
 * The databases, shops and mail servers of an environment may be on this server or its local network only when a
 * platform administrator gave the environment server access. For the others, only internet addresses are reached.
 */
const refusal = (host: string) =>
  new ConnectionError(`${host} is on a private network: this environment can only reach servers on the internet. A platform administrator can give it server access.`, 403);

/** The host to connect to: as it is with server access, else its checked address, so it cannot resolve to another one afterwards. */
export async function reachableHost(environmentId: string, host: string): Promise<string> {
  if (hasServerAccess(environmentId)) return host;
  const name = host.replace(/^\[|\]$/g, '');
  const addresses = isIP(name) ? [name] : (await dns.lookup(name, { all: true })
    .catch(() => { throw new ConnectionError(`${host} was not found.`, 400); })).map((item) => item.address);
  if (!addresses.length || !addresses.every(isPublicAddress)) throw refusal(host);
  return addresses[0];
}

const MAX_REDIRECTS = 5;
const CREDENTIALS = ['authorization', 'x-api-key', 'cookie'];

/** `fetch` for the addresses members configure, within what the environment may reach. */
export async function environmentFetch(environmentId: string | null, address: string | URL, init: RequestInit = {}): Promise<Response> {
  if (environmentId === null || hasServerAccess(environmentId)) return fetch(address, init);
  let url = new URL(address);
  let method = init.method ?? 'GET';
  let body = typeof init.body === 'string' ? init.body : undefined;
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  for (let redirects = 0; ; redirects++) {
    let message;
    try { message = await openRemote(parseRemoteUrl(url.href), init.signal ?? AbortSignal.timeout(120_000), undefined, headers, { method, body }); }
    catch (error) { if (error instanceof RemoteFileError) throw refusal(url.host); throw error; }
    const status = message.statusCode ?? 502;
    const { location } = message.headers;
    if ([301, 302, 303, 307, 308].includes(status) && location && init.redirect !== 'manual') {
      message.destroy();
      if (redirects >= MAX_REDIRECTS) throw new ConnectionError('Too many redirects.', 502);
      const next = new URL(location, url);
      if (next.origin !== url.origin) for (const name of CREDENTIALS) delete headers[name];
      if (status < 307 && method !== 'GET') { method = 'GET'; body = undefined; }
      url = next;
      continue;
    }
    const received = new Headers();
    for (const [name, value] of Object.entries(message.headers)) for (const item of [value ?? []].flat()) received.append(name, item);
    const empty = [101, 204, 205, 304].includes(status);
    if (empty) message.resume();
    return new Response(empty ? null : Readable.toWeb(message) as ReadableStream, { status, statusText: message.statusMessage, headers: received });
  }
}
