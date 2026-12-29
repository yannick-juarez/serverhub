import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { getDb } from '../storage/db';
import { newId } from '../storage/ids';
import { openRemote, parseRemoteUrl } from '../files/remote-download';
import { decryptCredentials, encryptCredentials } from './credentials';
import { ConnectionError } from './connections.service';

/**
 * Generic REST APIs of an environment: a base address, how to authenticate, and how often it may be called. Graph sends
 * its requests through `callApi`, so a key never appears in a graph and every graph shares the API's rate limit.
 */
export type ApiAuth = 'none' | 'bearer' | 'header' | 'query' | 'basic';
type Config = {
  name: string;
  /** Without a trailing slash; every request stays under it. */
  baseUrl: string;
  auth: ApiAuth;
  /** Header or query parameter holding the key (`header` and `query` modes). */
  authName: string;
  username: string;
  /** Token, key or password. Never sent to the browser. */
  secret: string;
  /** Sent with every request; not secret (shown in the editor). */
  headers: Record<string, string>;
  testPath: string;
  /** Shortest time between two requests, for APIs limiting their rate. */
  minIntervalMs: number;
};
export type PublicApiConnection = Omit<Config, 'secret'> & {
  id: string; hasSecret: boolean; lastCheck: { at: string; success: boolean; error: string | null } | null; created_at: string; updated_at: string;
};
export type ApiTarget = Config & { id: string; updatedAt: string };
export type ApiResponse = { status: number; body: string };
type Row = { id: string; environment_id: string; config: string; created_at: string; updated_at: string;
  checked_at: string | null; check_success: number | null; check_error: string | null };

const AUTH_MODES: ApiAuth[] = ['none', 'bearer', 'header', 'query', 'basic'];
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
/** Set by the connection itself, or able to carry a secret that would then be readable. */
const RESERVED_HEADERS = ['authorization', 'proxy-authorization', 'cookie', 'host', 'content-length', 'transfer-encoding', 'connection', 'accept-encoding'];

let initialized: ReturnType<typeof getDb> | undefined;
function database() {
  const db = getDb();
  if (initialized !== db) {
    db.exec(`CREATE TABLE IF NOT EXISTS environment_api_connections (
      id TEXT PRIMARY KEY, environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
      config TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      checked_at TEXT, check_success INTEGER, check_error TEXT
    );
    CREATE INDEX IF NOT EXISTS environment_api_connections_scope ON environment_api_connections(environment_id);`);
    initialized = db;
  }
  return db;
}
const context = (environmentId: string, id: string) => `api:${environmentId}:${id}`;

function decode(row: Row): Config {
  try { return decryptCredentials(row.config, context(row.environment_id, row.id)) as Config; }
  catch { throw new ConnectionError('The saved credentials of this API cannot be decrypted (the credential key changed). Remove it and add it again.', 409); }
}
function toPublic(row: Row): PublicApiConnection {
  const { secret, ...config } = decode(row);
  return {
    ...config, id: row.id, hasSecret: Boolean(secret),
    lastCheck: row.checked_at ? { at: row.checked_at, success: row.check_success === 1, error: row.check_error } : null,
    created_at: row.created_at, updated_at: row.updated_at,
  };
}
function row(environmentId: string, id: string): Row {
  const found = database().prepare('SELECT * FROM environment_api_connections WHERE id = ? AND environment_id = ?').get(id, environmentId) as Row | undefined;
  if (!found) throw new ConnectionError('API not found in this environment.', 404);
  return found;
}

function publicUrl(value: string): URL {
  try { return parseRemoteUrl(value); }
  catch (error) { throw new ConnectionError((error as Error).message.replace(/^Remote files/, 'APIs').replace('remote file URL', 'address')); }
}

const FIELDS = ['name', 'baseUrl', 'auth', 'authName', 'username', 'secret', 'headers', 'testPath', 'minIntervalMs'];
function validate(value: unknown, previous?: Config): Config {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ConnectionError('The API must be an object.');
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((field) => !FIELDS.includes(field))) throw new ConnectionError('Unsupported API field.');
  const text = (field: 'name' | 'baseUrl' | 'authName' | 'username' | 'testPath', max: number): string => {
    const raw = input[field] ?? previous?.[field] ?? '';
    if (typeof raw !== 'string' || raw.length > max || /[\0\r\n]/.test(raw)) throw new ConnectionError(`Invalid ${field}.`);
    return raw.trim();
  };
  const name = text('name', 200);
  if (!name) throw new ConnectionError('Give the API a name.');
  const url = publicUrl(text('baseUrl', 2000));
  if (url.search) throw new ConnectionError('Leave the query string out of the base address: Graph adds the parameters.');
  const baseUrl = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;

  const auth = (input.auth ?? previous?.auth ?? 'none') as ApiAuth;
  if (!AUTH_MODES.includes(auth)) throw new ConnectionError('Unknown authentication mode.');
  const authName = auth === 'header' || auth === 'query' ? text('authName', 100) : '';
  if (auth === 'header' && (!HEADER_NAME.test(authName) || RESERVED_HEADERS.slice(2).includes(authName.toLowerCase()))) throw new ConnectionError('Enter the name of the header holding the key, e.g. X-API-Key.');
  if (auth === 'query' && !/^[^\s&=?#]{1,100}$/.test(authName)) throw new ConnectionError('Enter the name of the query parameter holding the key, e.g. api_key.');
  const username = auth === 'basic' ? text('username', 500) : '';
  if (auth === 'basic' && (!username || username.includes(':'))) throw new ConnectionError('Enter the username (without a colon).');
  if (input.secret !== undefined && (typeof input.secret !== 'string' || input.secret.length > 8000 || /[\0\r\n]/.test(input.secret))) throw new ConnectionError('Invalid secret.');
  let secret = '';
  if (auth !== 'none') {
    if (url.protocol !== 'https:') throw new ConnectionError('A secret is only sent over HTTPS: use an https:// address.');
    secret = typeof input.secret === 'string' && input.secret.trim() ? input.secret.trim() : '';
    if (!secret && previous?.secret) {
      // A saved secret stays with the server it was given for.
      if (new URL(previous.baseUrl).origin !== url.origin) throw new ConnectionError('The address points to another server: enter the secret again.');
      if (previous.auth !== auth) throw new ConnectionError('The authentication mode changed: enter the secret again.');
      secret = previous.secret;
    }
    if (!secret) throw new ConnectionError('Enter the token, key or password.');
    if (/[^\x20-\x7e]/.test(secret) && auth !== 'basic' && auth !== 'query') throw new ConnectionError('The key may only hold plain characters.');
  }

  const rawHeaders = input.headers ?? previous?.headers ?? {};
  if (typeof rawHeaders !== 'object' || Array.isArray(rawHeaders) || Object.keys(rawHeaders as object).length > 20) throw new ConnectionError('Invalid headers.');
  const headers: Record<string, string> = {};
  for (const [key, item] of Object.entries(rawHeaders as Record<string, unknown>)) {
    if (!HEADER_NAME.test(key) || typeof item !== 'string' || item.length > 1000 || /[^\x20-\x7e]/.test(item)) throw new ConnectionError(`Invalid header ${key}.`);
    if (RESERVED_HEADERS.includes(key.toLowerCase())) throw new ConnectionError(`The ${key} header is set by the connection: use the authentication settings.`);
    headers[key] = item;
  }
  const testPath = text('testPath', 1000);
  const minIntervalMs = Number(input.minIntervalMs ?? previous?.minIntervalMs ?? 0);
  if (!Number.isInteger(minIntervalMs) || minIntervalMs < 0 || minIntervalMs > 60_000) throw new ConnectionError('The time between requests goes from 0 to 60 seconds.');
  const config = { name, baseUrl, auth, authName, username, secret, headers, testPath, minIntervalMs };
  apiUrl(config, testPath);
  return config;
}

export function listApiConnections(environmentId: string): { apis: PublicApiConnection[]; unreadable: { id: string; created_at: string }[] } {
  const apis: PublicApiConnection[] = [];
  const unreadable: { id: string; created_at: string }[] = [];
  for (const item of database().prepare('SELECT * FROM environment_api_connections WHERE environment_id = ? ORDER BY created_at').all(environmentId) as Row[]) {
    try { apis.push(toPublic(item)); } catch { unreadable.push({ id: item.id, created_at: item.created_at }); }
  }
  return { apis, unreadable };
}
/** Secret included: for the Graph engine only, never sent to the browser. */
export function apiTarget(environmentId: string, id: string): ApiTarget {
  const found = row(environmentId, id);
  return { ...decode(found), id: found.id, updatedAt: found.updated_at };
}
export function createApiConnection(environmentId: string, input: unknown): PublicApiConnection {
  const config = validate(input);
  const id = newId();
  const now = new Date().toISOString();
  database().prepare('INSERT INTO environment_api_connections (id, environment_id, config, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, environmentId, encryptCredentials(config, context(environmentId, id)), now, now);
  return toPublic(row(environmentId, id));
}
export function updateApiConnection(environmentId: string, id: string, input: unknown): PublicApiConnection {
  const current = row(environmentId, id);
  const config = validate(input, decode(current));
  const updatedAt = new Date(Math.max(Date.now(), Date.parse(current.updated_at) + 1)).toISOString();
  database().prepare(`UPDATE environment_api_connections SET config = ?, updated_at = ?, checked_at = NULL, check_success = NULL, check_error = NULL
    WHERE id = ? AND environment_id = ?`).run(encryptCredentials(config, context(environmentId, id)), updatedAt, id, environmentId);
  return toPublic(row(environmentId, id));
}
export function deleteApiConnection(environmentId: string, id: string): void {
  row(environmentId, id);
  database().prepare('DELETE FROM environment_api_connections WHERE id = ? AND environment_id = ?').run(id, environmentId);
  lanes.delete(id);
}

// ── Requests ─────────────────────────────────────────────────────────────────────

/** Replaced in tests: opens a request on a public address, pinned to the DNS answer that was checked. */
export const transport: { open: (url: URL, signal: AbortSignal, headers: Record<string, string>) => Promise<Pick<IncomingMessage, 'statusCode' | 'headers' | 'destroy'> & AsyncIterable<Buffer | string>> } = {
  open: (url, signal, headers) => openRemote(url, signal, undefined, headers),
};

/** The address of `path` under the API's base; a path leading out of it is refused. */
export function apiUrl(config: Pick<Config, 'baseUrl'>, path: string): URL {
  const relative = path.trim();
  const url = new URL(`${config.baseUrl}${!relative || /^[/?]/.test(relative) ? relative : `/${relative}`}`);
  const base = new URL(config.baseUrl);
  const root = base.pathname.replace(/\/+$/, '');
  if (url.origin !== base.origin || (url.pathname !== root && !url.pathname.startsWith(`${root}/`))) throw new ConnectionError('The path leaves the address of this API.');
  url.hash = '';
  return url;
}

function authenticate(config: Config, url: URL): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Encoding': 'gzip', 'User-Agent': 'ServerHub', ...config.headers };
  if (config.auth === 'bearer') headers.Authorization = `Bearer ${config.secret}`;
  if (config.auth === 'basic') headers.Authorization = `Basic ${Buffer.from(`${config.username}:${config.secret}`).toString('base64')}`;
  if (config.auth === 'header') headers[config.authName] = config.secret;
  if (config.auth === 'query') url.searchParams.set(config.authName, config.secret);
  return headers;
}

function unzip(response: AsyncIterable<Buffer | string>): AsyncIterable<Buffer> {
  const source = Readable.from(response);
  const gunzip = createGunzip();
  source.on('error', (error) => gunzip.destroy(error));
  gunzip.on('close', () => source.destroy());
  return source.pipe(gunzip);
}

async function send(config: Config, path: string): Promise<ApiResponse & { retryAfterMs: number | null }> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = apiUrl(config, path);
  try {
    for (let redirects = 0; ; redirects++) {
      const headers = authenticate(config, url);
      const response = await transport.open(url, signal, headers);
      const status = response.statusCode ?? 0;
      const location = response.headers.location;
      if ([301, 302, 303, 307, 308].includes(status) && location) {
        response.destroy();
        const next = new URL(location, url);
        // The key would follow: only the same server is trusted with it.
        if (next.origin !== url.origin) throw new ConnectionError(`The API redirects to another server (${next.host}): use that address instead.`, 502);
        if (redirects >= MAX_REDIRECTS) throw new ConnectionError('The API redirects too many times.', 502);
        url = next;
        continue;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      const gzip = String(response.headers['content-encoding'] ?? '').trim().toLowerCase() === 'gzip';
      // The size limit counts what comes out: a small answer can unpack into a huge one.
      const content = gzip ? unzip(response) : response;
      for await (const chunk of content) {
        const buffer = Buffer.from(chunk);
        size += buffer.length;
        if (size > MAX_BYTES) { response.destroy(); throw new ConnectionError('The API answered more than 20 MB: ask for less at a time.', 502); }
        chunks.push(buffer);
      }
      const retryAfter = String(response.headers['retry-after'] ?? '').trim();
      const wait = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
      return { status, body: Buffer.concat(chunks).toString('utf8'), retryAfterMs: Number.isFinite(wait) ? Math.max(0, wait) : null };
    }
  } catch (error) {
    if (error instanceof ConnectionError) throw error;
    // Never the address: it may hold the key.
    throw new ConnectionError(signal.aborted ? `The API did not answer within ${TIMEOUT_MS / 1000} s.` : `The API could not be reached: ${(error as Error & { code?: string }).code ?? (error as Error).message}`, 502);
  }
}

/** One lane per API: its requests go one after the other, `minIntervalMs` apart, whichever graph sends them. */
type Lane = { tail: Promise<unknown>; nextAt: number; waiting: number; blockedUntil: number };
const lanes = new Map<string, Lane>();
const MAX_WAITING = 30;
const DEFAULT_PAUSE_MS = 30_000;
const MAX_PAUSE_MS = 15 * 60_000;

export async function callApi(target: ApiTarget, path: string): Promise<ApiResponse> {
  let lane = lanes.get(target.id);
  if (!lane) lanes.set(target.id, lane = { tail: Promise.resolve(), nextAt: 0, waiting: 0, blockedUntil: 0 });
  const current = lane;
  if (current.waiting >= MAX_WAITING) throw new ConnectionError(`${target.name} has too many requests waiting: try again in a moment.`, 429);
  const paused = () => {
    const seconds = Math.ceil((current.blockedUntil - Date.now()) / 1000);
    if (seconds > 0) throw new ConnectionError(`${target.name} asked to slow down (HTTP 429): next request in ${seconds} s.`, 429);
  };
  paused();
  current.waiting++;
  const request = async (): Promise<ApiResponse> => {
    paused();
    const { retryAfterMs, ...response } = await send(target, path);
    if (response.status === 429) current.blockedUntil = Date.now() + Math.min(MAX_PAUSE_MS, retryAfterMs ?? DEFAULT_PAUSE_MS);
    return response;
  };
  // Without a rate limit nothing has to wait for the previous answer.
  const turn = target.minIntervalMs ? current.tail.then(async () => {
    const delay = current.nextAt - Date.now();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    current.nextAt = Date.now() + target.minIntervalMs;
    return request();
  }) : request();
  current.tail = turn.catch(() => undefined);
  try { return await turn; } finally { current.waiting--; }
}

// ── Tests ────────────────────────────────────────────────────────────────────────

export type ApiTestResult = { status: number; format: 'json' | 'text'; size: number; durationMs: number };
async function test(target: ApiTarget): Promise<ApiTestResult> {
  const started = Date.now();
  const { status, body } = await callApi(target, target.testPath);
  if (status === 401 || status === 403) throw new ConnectionError(`The API refused the credentials (HTTP ${status}).`);
  if (status < 200 || status >= 300) throw new ConnectionError(`The API answered HTTP ${status}${target.testPath ? '' : ': set a test path that exists'}.`);
  let format: 'json' | 'text' = 'json';
  try { JSON.parse(body); } catch { format = 'text'; }
  return { status, format, size: Buffer.byteLength(body), durationMs: Date.now() - started };
}
/** Tests settings not saved yet; with the id of a saved API, a secret left empty is the saved one. */
export async function testApiDraft(environmentId: string, input: unknown, id?: string): Promise<ApiTestResult> {
  const config = validate(input, id ? decode(row(environmentId, id)) : undefined);
  // The saved API's lane, so that testing it respects its rate too.
  const laneId = id ?? `draft:${newId()}`;
  try { return await test({ ...config, id: laneId, updatedAt: '' }); } finally { if (!id) lanes.delete(laneId); }
}
export async function testApiConnection(environmentId: string, id: string): Promise<ApiTestResult> {
  const target = apiTarget(environmentId, id);
  const save = (error: string | null) => database().prepare('UPDATE environment_api_connections SET checked_at = ?, check_success = ?, check_error = ? WHERE id = ? AND environment_id = ? AND updated_at = ?')
    .run(new Date().toISOString(), error ? 0 : 1, error, id, environmentId, target.updatedAt);
  try {
    const result = await test(target);
    save(null);
    return result;
  } catch (error) { save((error as Error).message); throw error; }
}
