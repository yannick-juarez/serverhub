import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { runReadOnlySql } from '../database/database.service';
import { requireDbConnection } from '../connections/connections.service';
import { localFolderPath } from '../connections/local-folders';
import { getShopifyConnection } from '../connections/shopify';
import { getPrestashopConnection } from '../connections/prestashop';
import { PrestashopNodeError, prestashopCustomers, prestashopOrders, prestashopProducts } from './graphs.prestashop';
import { buildDates } from './graphs.dates';
import { addUniqueKeys } from './graphs.keys';
import { ShopifyNodeError, shopifyCustomers, shopifyOrders, shopifyProducts, shopifyRequest } from './graphs.shopify';
import { MAIL_COLUMNS, MailNodeError, mailAccountInfo, mailMessages } from './graphs.mail';
import { get as getCsvFile } from '../interfaces/interfaces.service';
import { filesLocationOf, isEnvironmentsFolder, isInsideFolder, readableLocations, resolveReadableFolder, resolveReadablePath } from '../files/files.service';
import { isAppEnabled } from '../environments/environments.service';
import { environmentFetch } from '../connections/network';
import {
  configValue,
  definitionsByKind, pinAccepts, schemas, type NodeDefinition, type PinType, type RowPinType, type SchemaId,
} from './graphs.catalog';
import { GraphError, type GraphDocument, type GraphNode } from './graphs.store';
import { isImageFile, PHOTO_PATTERN, PHOTO_PREFIX, readPhoto, signPhoto } from './graphs.photos';
import { PHOTO_COLUMNS, photoRows } from './graphs.exif';
import { STORAGE_DIR } from '../storage/paths';
import { completeOrbit, parseUtc, ORBIT_DERIVED } from './graphs.orbits';
import { attachModel, MODEL_COLUMNS, TRAJECTORY_MODEL_COLUMNS } from './graphs.models';
import { bindLayer, buildLayer, layerStyle, LAYER_COLUMNS } from './graphs.layers';
import { apiRows } from './graphs.api';
import { SEARCH_COLUMNS, searchRows } from './graphs.search';
import { bindTracks, TRACK_COLUMNS } from './graphs.tracks';
import { destinationOf, DETAIL_COLUMNS, detailRows, factsOf, MAX_DETAILS, pathDetails } from './graphs.details';
import { bindTrajectories, TRAJECTORY_COLUMNS } from './graphs.trajectories';
import { apiTarget } from '../connections/api';
import { withVariants } from './graphs.products';
import { taskNode, type Automation } from './graphs.tasks';
import { ACTION_KINDS, actionNode } from './graphs.actions';
import { agentNode, type AgentTest } from './graphs.agents';
import { claimRow, pruneRows, rowKey, settledRows, settleRow } from './graphs.loops';

export type Row = Record<string, unknown>;
/**
 * `pool` carries contacts reached through Link contacts nodes (other sets than `rows`), by reference:
 * a row's `links` maps a dimension name to refs, `#<key>` for a row of `rows` itself, `<node>:<key>` for a pool entry.
 */
export type RowSet = { type: RowPinType; columns: string[]; rows: Row[]; pool?: Record<string, Row> };
export type Value =
  | { type: 'database'; connectionId: string; name: string; engine: 'mysql' | 'postgresql'; database?: string }
  | { type: 'shopify'; connectionId: string; name: string; shop: string }
  | { type: 'prestashop'; connectionId: string; name: string; mode: 'api' | 'database' }
  | { type: 'mailaccount'; accountId: string; name: string; email: string }
  | { type: 'api'; connectionId: string; name: string; host: string }
  | { type: 'folder'; path: string }
  | RowSet;

export type NodeStatus = 'ok' | 'error' | 'skipped' | 'idle';
export type NodePreview =
  | { type: 'database'; label: string }
  | { type: 'shopify'; label: string }
  | { type: 'prestashop'; label: string }
  | { type: 'mailaccount'; label: string }
  | { type: 'api'; label: string }
  | { type: 'folder'; path: string; listing?: FolderListing }
  | { type: RowPinType; columns: string[]; rows: Row[]; total: number; files?: { count: number; size: number } };
/** What a folder holds at its top level: the first entries (folders first) and how many there are in all. */
export type FolderListing = {
  entries: { name: string; isDirectory: boolean; kind: string; size: number | null; modified: string | null }[];
  folders: number;
  files: number;
};

export type NodeResult = { status: NodeStatus; error?: string; warnings?: string[]; durationMs: number; output?: NodePreview };
/** How the rows of a "For each row" node went in this run. `skipped`: handled by an earlier run. */
export type LoopReport = { total: number; done: number; failed: number; skipped: number; left: number; errors: { label: string; error: string }[] };
export type RunResult = { nodes: Record<string, NodeResult>; durationMs: number; loops?: Record<string, LoopReport> };

export type RunContext = {
  environmentId: string;
  /** Apps enabled in the active environment (`null` = all). */
  apps: string[] | null;
  /** The apps the run may change; absent: the same as `apps`. */
  writableApps?: string[] | null;
  /** What is typed in Globe's search bar, for Searchable locations nodes; undefined: their default search. */
  search?: string;
  /** Runs for an object opened in Globe: On details nodes let it through instead of an example. */
  details?: boolean;
  /** Set in a real run (a Tasks trigger, "Run for real", a loop running by itself): only then do actions write and agents get asked. */
  automation?: Automation;
  /** The editor's preview: loops show their first rows only, agents a placeholder. */
  editor?: boolean;
  /** Asks one agent node, for one row, during a preview. */
  agentTest?: AgentTest;
  username?: string;
  /** Administrators see what a provider answers when an agent fails. */
  canManage?: boolean;
  signal?: AbortSignal;
};
/** Tells how much of a measurable load is done, from 0 to 1. */
export type LoadProgress = (fraction: number) => void;

const PREVIEW_ROWS = 200;
const MAX_ROWS = 10_000;
const MAX_FILES = 5_000;
const MAX_INDEXED_FILES = 20_000;
/** With "Allow more" on List files and Find files. */
const MAX_FILES_ALLOWED = 1_000_000;
const ALLOW_MORE_HINT = ': turn on "Allow more" to go further';

/** Maps in batches, so a large folder never has thousands of files open at once. */
async function mapBatched<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let index = 0; index < items.length; index += size) out.push(...await Promise.all(items.slice(index, index + size).map(fn)));
  return out;
}
const MAX_DEPTH = 8;

export class NodeError extends Error {}
class Skip extends Error {}

/** Whether a run may change an app; `apps` says what it may read. */
export const canWrite = (context: RunContext, app: string) => isAppEnabled({ apps: context.writableApps === undefined ? context.apps : context.writableApps }, app);
const appEnabled = (context: RunContext, app: string) => isAppEnabled({ apps: context.apps }, app);
function requireApp(context: RunContext, app: string, label: string): void {
  if (!appEnabled(context, app)) throw new NodeError(`${label} is disabled in this environment.`);
}

// ── SQL guard ──────────────────────────────────────────────────────────────────

const READ_STATEMENTS = new Set(['select', 'with', 'show', 'explain', 'values', 'table', 'describe', 'desc']);

/**
 * Early, friendly check: graph queries re-run unattended, so only reads are accepted. The real guarantee is
 * `runReadOnlySql`, which executes a single statement inside a READ ONLY transaction.
 */
export function assertReadOnlySql(sql: string): string {
  const statement = sql.trim().replace(/;\s*$/, '');
  const code = statement.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*(--[^\n]*\n\s*)*/g, '').trim();
  if (!code) throw new NodeError('The query is empty.');
  const first = code.split(/[\s(]+/)[0].toLowerCase();
  if (!READ_STATEMENTS.has(first)) throw new NodeError('Graph queries are read-only: use SELECT, WITH, SHOW or EXPLAIN.');
  return statement;
}

/**
 * A SELECT / WITH query that does not end with its own LIMIT or FETCH gets `LIMIT max + 1`, on a new line so a
 * trailing `--` comment cannot swallow it: the database sends no more than the node keeps (plus one row, to tell
 * that rows were left out). Other statements (SHOW, EXPLAIN…) are returned unchanged.
 */
export function limitedSql(sql: string, max: number): string {
  const code = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ').trim();
  const first = code.split(/[\s(]+/)[0].toLowerCase();
  if (first !== 'select' && first !== 'with') return sql;
  if (/\blimit\s+(\d+|all)(\s*,\s*\d+)?(\s+offset\s+\d+)?\s*$/i.test(code)
    || /\boffset\s+\d+\s*(rows?)?\s*$/i.test(code)
    || /\bfetch\s+(first|next)\b[\s\S]*$/i.test(code.slice(-200))) return sql;
  return `${sql}\nLIMIT ${max + 1}`;
}

// ── Values ─────────────────────────────────────────────────────────────────────

function toPlain(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  if (Buffer.isBuffer(value)) return `\\x${value.toString('hex').slice(0, 2048)}`;
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(toPlain);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value as object).map(([key, item]) => [key, toPlain(item)]));
  return value;
}

export function asText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(asText).filter(Boolean).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function asList(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) return value.flatMap(asList);
  const text = asText(value).trim();
  // PostgreSQL array literal returned as text: {a,b}
  const inner = /^\{(.*)\}$/s.exec(text)?.[1] ?? text;
  return inner.split(/[,;\n]/).map((item) => item.trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
}

const columnsOf = (rows: Row[]): string[] => [...new Set(rows.flatMap((row) => Object.keys(row)))];

function rowSet(type: RowPinType, rows: Row[], columns?: string[]): RowSet {
  return { type, rows, columns: columns ?? columnsOf(rows.slice(0, 500)) };
}

// ── Generic HTTP and remote-file sources ────────────────────────────────────
//
// Both caches live on disk only (storage/cache/http and storage/cache/remote-files) and are keyed by the request
// itself, never by the graph: every graph making the same request reads and refreshes the same file. Each node applies
// its own refresh interval to that shared download (its age is counted from fetchedAt), so a graph refreshing every
// hour and one refreshing every day can share it. A refresh that fails, or brings back a response that does not pass
// the node's checks (status, format, columns), never replaces the cached data: the node keeps serving the last good
// download and reports it as stale.

type HttpSnapshot = { fetchedAt: string; status: number; statusText: string; headers: Record<string, string>; body: string };
type FailedAttempt = { at: string; error: string };
type HttpCacheFile = { data: HttpSnapshot | null; lastFailure: FailedAttempt | null; refreshRequested: boolean };
type CacheStatus = 'hit' | 'miss' | 'stale';

/** After a failed refresh, the next try waits this long (or the refresh interval, if shorter): a failing or throttling server is not hammered. */
const RETRY_AFTER_FAILURE_MS = 15 * 60 * 1000;
const inflightHttp = new Map<string, Promise<{ file: HttpCacheFile; writeError?: string }>>();
const inflightFiles = new Map<string, Promise<{ meta: RemoteFileMeta | null; failure: FailedAttempt | null }>>();

function publicHttpUrl(value: unknown): URL {
  if (typeof value !== 'string' || !value.trim()) throw new NodeError('Enter an HTTP(S) URL.');
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new NodeError('Enter a valid HTTP(S) URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new NodeError('Only public HTTP(S) URLs without embedded credentials are accepted.');
  }
  if (['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(url.hostname.toLowerCase())
    || /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url.hostname)) {
    throw new NodeError('Private and loopback URLs are not accepted.');
  }
  return url;
}

function requestHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'string' || !value.trim()) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new NodeError('Headers must be a JSON object.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new NodeError('Headers must be a JSON object.');
  return Object.fromEntries(Object.entries(parsed).map(([key, item]) => [key, asText(item)]));
}

function httpCacheKey(url: URL, method: string, headers: Record<string, string>, body: string): string {
  return createHash('sha1').update(JSON.stringify([url.toString(), method, headers, body])).digest('hex');
}

/** Seconds a download is reused; 0 downloads on every run. Nodes saved with the former "Always download" policy count as 0. */
function refreshInterval(config: Record<string, unknown>, fallback: number): number {
  if (config.refresh === 'always') return 0;
  const value = Number(config.cacheTtl);
  return config.cacheTtl !== undefined && config.cacheTtl !== '' && Number.isFinite(value) && value >= 0 ? Math.round(value) : fallback;
}

const utc = (time: string | number) => `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const excerpt = (text: string) => {
  const flat = text.trim().replace(/\s+/g, ' ');
  return flat.length > 160 ? `${flat.slice(0, 160)}…` : flat;
};

/** Whether the next try after a failed refresh must still wait, and until when. */
function retryAt(fetchedAt: string, failure: FailedAttempt | null, ttl: number): number | null {
  if (!failure) return null;
  const failedAt = Date.parse(failure.at);
  if (!(failedAt > Date.parse(fetchedAt))) return null;
  const next = failedAt + Math.min(ttl * 1000, RETRY_AFTER_FAILURE_MS);
  return next > Date.now() ? next : null;
}

function staleWarning(fetchedAt: string, failure: FailedAttempt, next: number | null): string {
  return `Data health: stale. The last refresh failed (${utc(failure.at)}): ${failure.error} `
    + `Showing the download of ${utc(fetchedAt)}${next ? `; next try after ${utc(next)}` : ''}.`;
}

// ── Response checks ──

type HttpFormat = 'any' | 'json' | 'csv' | 'xml';
type Expectation = { status: string; format: HttpFormat; columns: string[] };

const STATUS_TOKEN = /^([1-5]xx|\d{3}|\d{3}-\d{3})$/i;

/** `200`, `2xx`, `200-299`, or several of them separated by commas or spaces. */
export function statusMatches(rule: string, status: number): boolean {
  return rule.split(/[\s,;]+/).filter(Boolean).some((token) => {
    const lower = token.toLowerCase();
    if (/^[1-5]xx$/.test(lower)) return Math.floor(status / 100) === Number(lower[0]);
    const range = /^(\d{3})-(\d{3})$/.exec(lower);
    if (range) return status >= Number(range[1]) && status <= Number(range[2]);
    return /^\d{3}$/.test(lower) && Number(lower) === status;
  });
}

function expectationOf(config: Record<string, unknown>): Expectation {
  const status = typeof config.expectStatus === 'string' && config.expectStatus.trim() ? config.expectStatus.trim() : '2xx';
  const tokens = status.split(/[\s,;]+/).filter(Boolean);
  if (!tokens.length || tokens.some((token) => !STATUS_TOKEN.test(token))) {
    throw new NodeError(`Expected status "${status}" is not valid: use 200, 2xx or 200-299 (several separated by commas).`);
  }
  const format = (['json', 'csv', 'xml'] as const).find((item) => item === config.expectFormat) ?? 'any';
  return { status, format, columns: format === 'json' || format === 'csv' ? asList(config.expectColumns) : [] };
}

const missingColumns = (expected: string[], present: string[]) => {
  const names = new Set(present.map((name) => name.trim()));
  return expected.filter((name) => !names.has(name));
};

/** Why a response does not pass the node's checks, or null when it does. */
export function responseProblem(snapshot: Pick<HttpSnapshot, 'status' | 'statusText' | 'body'>, expected: Expectation): string | null {
  if (!statusMatches(expected.status, snapshot.status)) {
    const text = excerpt(snapshot.body);
    return `HTTP ${snapshot.status}${snapshot.statusText ? ` ${snapshot.statusText}` : ''} instead of ${expected.status}${text ? `: "${text}"` : '.'}`;
  }
  if (expected.format === 'any') return null;
  const body = snapshot.body.replace(/^\uFEFF/, '').trim();
  if (!body) return `The response is empty instead of ${expected.format.toUpperCase()}.`;
  if (expected.format === 'json') {
    let document: unknown;
    try { document = JSON.parse(body); } catch { return `The response is not valid JSON: "${excerpt(body)}"`; }
    if (!expected.columns.length) return null;
    const first = Array.isArray(document) ? document[0] : document;
    if (!first || typeof first !== 'object' || Array.isArray(first)) return 'The JSON holds no object to find the expected columns in.';
    const missing = missingColumns(expected.columns, Object.keys(first));
    return missing.length ? `The JSON lacks the expected column${missing.length > 1 ? 's' : ''} ${missing.join(', ')}.` : null;
  }
  if (expected.format === 'csv') {
    const [header = [], first] = csvRecords(body, 2);
    if (expected.columns.length) {
      const missing = missingColumns(expected.columns, header);
      if (missing.length) return `The CSV lacks the expected column${missing.length > 1 ? 's' : ''} ${missing.join(', ')}: "${excerpt(body)}"`;
    } else if (header.length < 2) return `The response is not a CSV table: "${excerpt(body)}"`;
    if (!first) return 'The CSV has a header but no rows.';
    if (first.length !== header.length) return `The CSV's first row has ${first.length} fields for ${header.length} columns.`;
    return null;
  }
  if (!body.startsWith('<') || /^<(!doctype\s+html|html)\b/i.test(body)) return `The response is not XML: "${excerpt(body)}"`;
  return null;
}

// ── HTTP request ──

const httpCachePath = (key: string) => path.join(STORAGE_DIR, 'cache', 'http', `${key}.json`);

async function readHttpCache(key: string): Promise<HttpCacheFile> {
  try {
    const raw = JSON.parse(await fs.readFile(httpCachePath(key), 'utf8')) as Record<string, unknown>;
    // Files written before the response checks held the response itself, unchecked, at the top level.
    if (typeof raw.body === 'string' && typeof raw.fetchedAt === 'string') {
      return {
        data: { fetchedAt: raw.fetchedAt, status: Number(raw.status), statusText: asText(raw.statusText), headers: (raw.headers ?? {}) as Record<string, string>, body: raw.body },
        lastFailure: null, refreshRequested: false,
      };
    }
    return {
      data: (raw.data ?? null) as HttpSnapshot | null,
      lastFailure: (raw.lastFailure ?? null) as FailedAttempt | null,
      refreshRequested: raw.refreshRequested === true,
    };
  } catch { return { data: null, lastFailure: null, refreshRequested: false }; }
}

/** Written to a temporary file, then renamed: a reader never sees half a file. */
async function writeJsonAtomic(target: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(value), 'utf8');
  await fs.rename(temporary, target);
}

/** Reads a response body whole, telling its progress when the server gave its size (a compressed body has no usable one). */
export async function readBody(response: Response, progress?: LoadProgress): Promise<Buffer> {
  const total = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length')) || 0;
  if (!progress || !total || !response.body) return Buffer.from(await response.arrayBuffer());
  const chunks: Uint8Array[] = [];
  let read = 0;
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
    read += chunk.length;
    progress(read / total);
  }
  return Buffer.concat(chunks);
}

type HttpRequest = { environmentId: string; url: URL; method: string; headers: Record<string, string>; body: string; timeout: number };

async function downloadHttp(request: HttpRequest, progress?: LoadProgress): Promise<HttpSnapshot> {
  let response: Response;
  let text: string;
  try {
    response = await environmentFetch(request.environmentId, request.url, {
      method: request.method, headers: request.headers, body: request.method === 'POST' ? request.body : undefined,
      signal: AbortSignal.timeout(request.timeout),
    });
    text = new TextDecoder().decode(await readBody(response, progress));
  } catch {
    throw new Error(`The request failed or timed out after ${request.timeout} ms.`);
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => { headers[name] = value; });
  return { fetchedAt: new Date().toISOString(), status: response.status, statusText: response.statusText, headers, body: text };
}

/**
 * Downloads once for every node asking at the same time, and writes the result: the new response if it passes the
 * checks, otherwise the previous data kept as it was, with the failure noted.
 */
function refreshHttp(key: string, request: HttpRequest, expected: Expectation, progress?: LoadProgress): Promise<{ file: HttpCacheFile; writeError?: string }> {
  const running = inflightHttp.get(key);
  if (running) return running;
  const task = (async () => {
    const previous = await readHttpCache(key);
    let snapshot: HttpSnapshot | null = null;
    let problem: string | null;
    try {
      snapshot = await downloadHttp(request, progress);
      problem = responseProblem(snapshot, expected);
    } catch (error) {
      problem = (error as Error).message;
    }
    const file: HttpCacheFile = problem || !snapshot
      ? { data: previous.data, lastFailure: { at: new Date().toISOString(), error: problem ?? 'The request failed.' }, refreshRequested: false }
      : { data: snapshot, lastFailure: null, refreshRequested: false };
    try {
      await writeJsonAtomic(httpCachePath(key), file);
      return { file };
    } catch (error) {
      return { file, writeError: (error as Error).message };
    }
  })().finally(() => inflightHttp.delete(key));
  inflightHttp.set(key, task);
  return task;
}

async function httpSource(environmentId: string, config: Record<string, unknown>, warnings: string[], progress?: LoadProgress): Promise<RowSet> {
  const url = publicHttpUrl(config.url);
  const method = config.method === 'POST' ? 'POST' : 'GET';
  const headers = requestHeaders(config.headers);
  const body = method === 'POST' && typeof config.body === 'string' ? config.body : '';
  const ttl = refreshInterval(config, 300);
  const timeout = Math.max(100, Math.min(120000, Math.round(Number(config.timeout) || 12000)));
  const expected = expectationOf(config);
  const key = httpCacheKey(url, method, headers, body);

  // Only data passing this node's own checks counts: another graph, or a version without checks, may have written it.
  const accept = (data: HttpSnapshot | null) => data && !responseProblem(data, expected) ? data : null;
  const cached = await readHttpCache(key);
  const usable = accept(cached.data);
  let snapshot: HttpSnapshot;
  let cacheStatus: CacheStatus;
  let failure: FailedAttempt | null = null;
  let next: number | null = null;

  if (usable && !cached.refreshRequested && Date.now() - Date.parse(usable.fetchedAt) < ttl * 1000) {
    snapshot = usable;
    cacheStatus = 'hit';
  } else if (usable && !cached.refreshRequested && (next = retryAt(usable.fetchedAt, cached.lastFailure, ttl))) {
    snapshot = usable;
    cacheStatus = 'stale';
    failure = cached.lastFailure;
  } else {
    const { file, writeError } = await refreshHttp(key, { environmentId, url, method, headers, body, timeout }, expected);
    if (writeError) warnings.push(`The download could not be written to the cache: ${writeError}`);
    const data = accept(file.data);
    if (!data) {
      const reason = file.lastFailure?.error ?? (file.data ? responseProblem(file.data, expected) : null) ?? 'The request failed.';
      throw new NodeError(`${reason} No cached data to fall back on.`);
    }
    snapshot = data;
    failure = file.lastFailure;
    cacheStatus = failure ? 'stale' : 'miss';
    if (failure) next = retryAt(data.fetchedAt, failure, ttl);
  }
  if (failure) warnings.push(staleWarning(snapshot.fetchedAt, failure, next));

  return rowSet('table', [{
    url: url.toString(),
    method,
    status: snapshot.status,
    statusText: snapshot.statusText,
    contentType: snapshot.headers['content-type'] ?? '',
    headers: snapshot.headers,
    body: snapshot.body,
    bodySize: Buffer.byteLength(snapshot.body),
    fetchedAt: snapshot.fetchedAt,
    expiresAt: new Date(Date.parse(snapshot.fetchedAt) + ttl * 1000).toISOString(),
    cacheStatus,
    health: failure ? 'stale' : 'fresh',
    lastError: failure?.error ?? null,
    lastFailureAt: failure?.at ?? null,
  }], ['url', 'method', 'status', 'statusText', 'contentType', 'headers', 'body', 'bodySize', 'fetchedAt', 'expiresAt', 'cacheStatus', 'health', 'lastError', 'lastFailureAt']);
}

// ── Remote file ──

type RemoteFileMeta = {
  fetchedAt: string; name: string; path: string; size: number; mime: string;
  lastFailure?: FailedAttempt | null; refreshRequested?: boolean;
};

function safeFileName(value: unknown, url: URL): string {
  const fromUrl = path.basename(url.pathname) || 'download';
  const name = typeof value === 'string' && value.trim() ? value.trim() : decodeURIComponent(fromUrl);
  const safe = path.basename(name).replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '');
  return safe || 'download';
}

const remoteFileDirectory = (key: string) => path.join(STORAGE_DIR, 'cache', 'remote-files', key);

async function readRemoteFileMeta(key: string): Promise<RemoteFileMeta | null> {
  const meta = await fs.readFile(path.join(remoteFileDirectory(key), 'metadata.json'), 'utf8')
    .then((text) => JSON.parse(text) as RemoteFileMeta).catch(() => null);
  if (!meta || typeof meta.fetchedAt !== 'string') return null;
  return await fs.stat(meta.path).then((stat) => stat.isFile()).catch(() => false) ? meta : null;
}

/** Downloads once for every node asking at the same time; the cached file is replaced only by a complete, successful download. */
function refreshRemoteFile(environmentId: string, key: string, url: URL, name: string, timeout: number, progress?: LoadProgress) {
  const running = inflightFiles.get(key);
  if (running) return running;
  const task = (async () => {
    const directory = remoteFileDirectory(key);
    const previous = await readRemoteFileMeta(key);
    try {
      let response: Response;
      let body: Buffer;
      try {
        response = await environmentFetch(environmentId, url, { signal: AbortSignal.timeout(timeout) });
        body = await readBody(response, progress);
      } catch {
        throw new Error(`The download failed or timed out after ${timeout} ms.`);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}.`);
      await fs.mkdir(directory, { recursive: true });
      const target = path.join(directory, name);
      const temporary = `${target}.${process.pid}.${Date.now()}.download`;
      await fs.writeFile(temporary, body);
      await fs.rename(temporary, target);
      const meta: RemoteFileMeta = {
        fetchedAt: new Date().toISOString(), name, path: target, size: body.length,
        mime: response.headers.get('content-type') ?? 'application/octet-stream', lastFailure: null, refreshRequested: false,
      };
      await writeJsonAtomic(path.join(directory, 'metadata.json'), meta);
      return { meta, failure: null };
    } catch (error) {
      const failure = { at: new Date().toISOString(), error: (error as Error).message };
      if (previous) await writeJsonAtomic(path.join(directory, 'metadata.json'), { ...previous, lastFailure: failure, refreshRequested: false }).catch(() => undefined);
      return { meta: previous, failure };
    }
  })().finally(() => inflightFiles.delete(key));
  inflightFiles.set(key, task);
  return task;
}

async function remoteFileSource(environmentId: string, config: Record<string, unknown>, warnings: string[], progress?: LoadProgress): Promise<RowSet> {
  const url = publicHttpUrl(config.url);
  const name = safeFileName(config.fileName, url);
  const ttl = refreshInterval(config, 3600);
  const timeout = Math.max(100, Math.min(120000, Math.round(Number(config.timeout) || 12000)));
  const key = createHash('sha1').update(url.toString()).digest('hex');

  const cached = await readRemoteFileMeta(key);
  let meta: RemoteFileMeta;
  let cacheStatus: CacheStatus;
  let failure: FailedAttempt | null = null;
  let next: number | null = null;

  if (cached && !cached.refreshRequested && Date.now() - Date.parse(cached.fetchedAt) < ttl * 1000) {
    meta = cached;
    cacheStatus = 'hit';
  } else if (cached && !cached.refreshRequested && (next = retryAt(cached.fetchedAt, cached.lastFailure ?? null, ttl))) {
    meta = cached;
    cacheStatus = 'stale';
    failure = cached.lastFailure ?? null;
  } else {
    const result = await refreshRemoteFile(environmentId, key, url, name, timeout, progress);
    if (!result.meta) throw new NodeError(`${result.failure?.error ?? 'The download failed.'} No cached file to fall back on.`);
    meta = result.meta;
    failure = result.failure;
    cacheStatus = failure ? 'stale' : 'miss';
    if (failure) next = retryAt(meta.fetchedAt, failure, ttl);
  }
  if (failure) warnings.push(staleWarning(meta.fetchedAt, failure, next));

  const extension = path.extname(meta.name).slice(1).toLowerCase();
  const row: Row = {
    name: meta.name, path: meta.path, relativePath: meta.name, extension,
    kind: KINDS[extension] ?? 'other', size: meta.size,
    modified: meta.fetchedAt, mime: meta.mime, url: url.toString(), cacheStatus,
    health: failure ? 'stale' : 'fresh', lastError: failure?.error ?? null,
  };
  return rowSet('files', [row], ['name', 'path', 'relativePath', 'extension', 'kind', 'size', 'modified', 'mime', 'url', 'cacheStatus', 'health', 'lastError']);
}

function parseJsonRows(config: Record<string, unknown>, input: RowSet): RowSet {
  const column = typeof config.column === 'string' ? config.column : '';
  if (!column) throw new NodeError('Choose the JSON column.');
  const rootPath = typeof config.path === 'string' ? config.path.trim() : '';
  const rows: Row[] = [];
  for (const inputRow of input.rows) {
    const text = asText(inputRow[column]).trim();
    if (!text) continue;
    let document: unknown;
    try { document = JSON.parse(text); } catch { throw new NodeError(`Row could not be parsed as JSON: ${text.slice(0, 80)}${text.length > 80 ? '…' : ''}`); }
    let root = document;
    for (const segment of rootPath.split('.').map((item) => item.trim()).filter(Boolean)) {
      if (!root || typeof root !== 'object') { root = undefined; break; }
      root = (root as Record<string, unknown>)[segment];
    }
    if (root === undefined) throw new NodeError(rootPath ? `JSON path "${rootPath}" was not found.` : 'JSON document is empty.');
    const additions = Array.isArray(root) ? root : [root];
    for (const item of additions) {
      if (item && typeof item === 'object' && !Array.isArray(item)) rows.push(toPlain(item) as Row);
      else rows.push({ value: toPlain(item) });
    }
  }
  return rowSet('table', rows);
}

/** A cell that reads as a plain number; codes with a leading zero (007, 01234) stay text. */
const NUMERIC = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
const asNumber = (cell: string): string | number => NUMERIC.test(cell) && !/^[+-]?0\d/.test(cell) ? Number(cell) : cell;

/** Parses the CSV text of a column (e.g. an HTTP body) into rows, one table per input row, end to end. */
function parseCsvRows(config: Record<string, unknown>, input: RowSet, warnings: string[]): RowSet {
  const column = typeof config.column === 'string' ? config.column : '';
  if (!column) throw new NodeError('Choose the CSV column.');
  const cap = tableRowCap(config);
  const numbers = config.convertNumbers !== false;
  const rows: Row[] = [];
  let truncated = false;
  for (const inputRow of input.rows) {
    const text = asText(inputRow[column]);
    if (!text.trim()) continue;
    const parsed = parseCsv(text, cap - rows.length + 1);
    for (const row of parsed) {
      if (rows.length >= cap) { truncated = true; break; }
      rows.push(numbers ? Object.fromEntries(Object.entries(row).map(([key, cell]) => [key, asNumber(String(cell).trim())])) : row);
    }
    if (truncated) break;
  }
  if (truncated) warnings.push(`Only the first ${cap.toLocaleString('en')} rows were kept${cap === TABLE_ROWS ? ': turn on "Allow more than 10,000 rows" to read more' : ' (the maximum)'}.`);
  return rowSet('table', rows);
}

/**
 * Deletes a cached download, or (with `refresh`) asks for a new one at the next run while keeping the current data:
 * if that refresh fails, the node still has something to show.
 */
export async function clearGraphHttpCache(kind: 'source.http' | 'source.remote-file', config: Record<string, unknown>, action: 'delete' | 'refresh' = 'delete'): Promise<void> {
  if (kind === 'source.http') {
    const url = publicHttpUrl(config.url);
    const method = config.method === 'POST' ? 'POST' : 'GET';
    const headers = requestHeaders(config.headers);
    const body = method === 'POST' && typeof config.body === 'string' ? config.body : '';
    const key = httpCacheKey(url, method, headers, body);
    if (action === 'refresh') {
      const file = await readHttpCache(key);
      if (file.data) await writeJsonAtomic(httpCachePath(key), { ...file, refreshRequested: true });
      return;
    }
    await fs.rm(httpCachePath(key), { force: true });
    return;
  }

  const url = publicHttpUrl(config.url);
  const key = createHash('sha1').update(url.toString()).digest('hex');
  if (action === 'refresh') {
    const meta = await readRemoteFileMeta(key);
    if (meta) await writeJsonAtomic(path.join(remoteFileDirectory(key), 'metadata.json'), { ...meta, refreshRequested: true });
    return;
  }
  await fs.rm(remoteFileDirectory(key), { recursive: true, force: true });
}

// ── CSV ────────────────────────────────────────────────────────────────────────

/** Parses a CSV text: the header names the columns; at most `max` rows are kept. */
export function parseCsv(text: string, max = MAX_ROWS): Row[] {
  return namedRows(csvRecords(text, max + 1));
}

/** Reads a CSV file of any size, only as far as its first `max` rows. */
export async function readCsvFile(file: string, max: number, progress?: LoadProgress): Promise<Row[]> {
  const reader = csvReader(max + 1);
  const size = progress ? (await fs.stat(file)).size : 0;
  let read = 0;
  for await (const chunk of createReadStream(file, { encoding: 'utf8', highWaterMark: 1024 * 1024 })) {
    if (reader.push(chunk as string)) break;
    read += Buffer.byteLength(chunk as string);
    // Reading ends with the file or at `max` rows, whichever comes first.
    if (size) progress?.(Math.max(read / size, reader.count() / max));
  }
  return namedRows(reader.end());
}

function namedRows([header = [], ...body]: string[][]): Row[] {
  const names = header.map((name, index) => name.trim() || `column_${index + 1}`);
  return body.map((cells) => Object.fromEntries(names.map((name, index) => [name, cells[index] ?? ''])));
}

/** The non-empty records of a CSV text, header first: at most `max` records are read. */
function csvRecords(text: string, max: number): string[][] {
  const reader = csvReader(max);
  reader.push(text);
  return reader.end();
}

/** Longest cell accepted: past it, a quote was most likely never closed. */
const MAX_CSV_CELL = 64 * 1024 * 1024;

/** Reads CSV text given in pieces; `push` returns true once `max` records are read. */
function csvReader(max: number): { push: (text: string) => boolean; count: () => number; end: () => string[][] } {
  const records: string[][] = [];
  let delimiter: string | null = null;
  let pending = '';
  let field = '';
  let record: string[] = [];
  let quoted = false;
  let done = false;

  const consume = (content: string, final: boolean): void => {
    for (let index = 0; index < content.length; index++) {
      const char = content[index];
      // What a quote or a CR means depends on the next character, which may be in the next piece.
      if (!final && index === content.length - 1 && (char === '"' || char === '\r')) { pending = char; return; }
      if (quoted) {
        if (char === '"' && content[index + 1] === '"') { field += '"'; index++; }
        else if (char === '"') quoted = false;
        else field += char;
      } else if (char === '"' && field === '') quoted = true;
      else if (char === delimiter) { record.push(field); field = ''; }
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && content[index + 1] === '\n') index++;
        record.push(field); field = '';
        if (record.some((cell) => cell !== '')) records.push(record);
        record = [];
        if (records.length >= max) { done = true; return; }
      } else field += char;
    }
    if (field.length > MAX_CSV_CELL) throw new NodeError('This CSV has a cell over 64 MB: a quote (") is probably never closed.');
  };

  const push = (text: string, final = false): boolean => {
    if (done) return true;
    let content = pending + text;
    pending = '';
    if (delimiter === null) {
      // The first line tells the delimiter: wait until it is whole.
      if (!final && !content.includes('\n')) {
        if (content.length > MAX_CSV_CELL) throw new NodeError('The first line of this CSV is over 64 MB.');
        pending = content;
        return false;
      }
      content = content.replace(/^\uFEFF/, '');
      const firstLine = content.split(/\r?\n/, 1)[0] ?? '';
      delimiter = [',', ';', '\t', '|'].map((candidate) => ({ candidate, count: firstLine.split(candidate).length }))
        .sort((a, b) => b.count - a.count)[0].candidate;
    }
    consume(content, final);
    return done;
  };

  return {
    push: (text) => push(text),
    count: () => records.length,
    end: () => {
      if (!push('', true)) {
        record.push(field);
        if (record.some((cell) => cell !== '')) records.push(record);
      }
      return records.slice(0, max);
    },
  };
}

// ── Files ──────────────────────────────────────────────────────────────────────

const KINDS: Record<string, string> = {
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', avif: 'image', heic: 'image',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video', avi: 'video',
  mp3: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', m4a: 'audio',
  pdf: 'document', doc: 'document', docx: 'document', txt: 'document', md: 'document', csv: 'document', xlsx: 'document', odt: 'document',
};

async function fileRow(absolute: string, base: string): Promise<Row | null> {
  const stat = await fs.stat(absolute).catch(() => null);
  if (!stat?.isFile()) return null;
  const name = path.basename(absolute);
  const extension = path.extname(name).slice(1).toLowerCase();
  return {
    name, path: absolute.replace(/\\/g, '/'), relativePath: path.relative(base, absolute).replace(/\\/g, '/'),
    extension, kind: KINDS[extension] ?? 'other', size: stat.size, modified: stat.mtime.toISOString(),
  };
}

const FILE_COLUMNS = ['name', 'path', 'relativePath', 'extension', 'kind', 'size', 'modified'];

/** Walks a folder breadth-first; never follows directory symlinks out of the folder. */
async function walk(folder: string, options: { recursive: boolean; hidden: boolean; limit: number; accept?: (name: string) => boolean; hint?: string }, warnings: string[]): Promise<string[]> {
  const found: string[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: folder, depth: 0 }];
  while (queue.length) {
    const { dir, depth } = queue.shift()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!options.hidden && entry.name.startsWith('.')) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (await isEnvironmentsFolder(absolute)) continue;
        if (options.recursive && depth < MAX_DEPTH) queue.push({ dir: absolute, depth: depth + 1 });
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        if (options.accept && !options.accept(entry.name)) continue;
        if (entry.isSymbolicLink()) {
          const real = await fs.realpath(absolute).catch(() => null);
          if (!real || !isInsideFolder(folder, real)) continue;
        }
        found.push(absolute);
        if (found.length >= options.limit) {
          warnings.push(`Stopped after ${options.limit.toLocaleString('en')} files${options.hint ?? ''}.`);
          return found;
        }
      }
    }
  }
  return found;
}

// ── Bindings ───────────────────────────────────────────────────────────────────

export type Binding =
  | { mode: 'column'; column: string }
  | { mode: 'columns'; columns: string[] }
  | { mode: 'template'; template: string }
  | { mode: 'constant'; value: string }
  | { mode: 'image'; source: 'url' | 'folder'; prefix: string; folderId: string; column: string }
  | { mode: 'duration'; column: string; unit: DurationUnit };

const DURATION_UNITS = { milliseconds: 1, seconds: 1000, minutes: 60_000, hours: 3_600_000, days: 86_400_000, weeks: 604_800_000 } as const;
type DurationUnit = keyof typeof DURATION_UNITS;
const isDurationUnit = (value: unknown): value is DurationUnit => typeof value === 'string' && Object.hasOwn(DURATION_UNITS, value);

function readBinding(binding: unknown): Binding | null {
  if (!binding || typeof binding !== 'object') return null;
  const value = binding as Record<string, unknown>;
  if (value.mode === 'column' && typeof value.column === 'string' && value.column) return { mode: 'column', column: value.column };
  if (value.mode === 'columns' && Array.isArray(value.columns)) {
    const columns = value.columns.filter((item): item is string => typeof item === 'string' && !!item);
    return columns.length ? { mode: 'columns', columns } : null;
  }
  if (value.mode === 'duration' && typeof value.column === 'string' && value.column) {
    return { mode: 'duration', column: value.column, unit: isDurationUnit(value.unit) ? value.unit : 'seconds' };
  }
  if (value.mode === 'template' && typeof value.template === 'string' && value.template) return { mode: 'template', template: value.template };
  if (value.mode === 'constant' && typeof value.value === 'string') return { mode: 'constant', value: value.value };
  if (value.mode === 'image' && typeof value.column === 'string' && value.column) {
    return { mode: 'image', source: value.source === 'folder' ? 'folder' : 'url', column: value.column,
      prefix: typeof value.prefix === 'string' ? value.prefix : '', folderId: typeof value.folderId === 'string' ? value.folderId : '' };
  }
  return null;
}

/** A column, or a value inside an object column with a dotted path (customer.first_name) when no column has that name. */
export function cell(row: Row, column: string): unknown {
  if (column in row || !column.includes('.')) return row[column];
  let value: unknown = row;
  for (const segment of column.split('.')) {
    if (!value || typeof value !== 'object') return undefined;
    value = (value as Record<string, unknown>)[segment];
  }
  return value;
}

function resolveBinding(binding: Binding, row: Row): unknown {
  switch (binding.mode) {
    case 'column': return row[binding.column];
    case 'columns': return binding.columns.map((column) => row[column]);
    case 'template': return binding.template.replace(/\{([^{}]+)\}/g, (_, column: string) => asText(cell(row, column.trim())));
    case 'constant': return binding.value;
    case 'image': return row[binding.column];
    // Not a value by itself: `durationEnd` adds it to the record's start.
    case 'duration': return undefined;
  }
}

/** The start plus the row's duration, as an ISO time. Null without a readable start or a positive duration. */
function durationEnd(binding: Extract<Binding, { mode: 'duration' }>, row: Row, start: string | null): string | null {
  const text = asText(row[binding.column]).trim().replace(',', '.');
  const count = text ? Number(text) : NaN;
  if (!start || !(count > 0)) return null;
  const end = new Date(Date.parse(start) + count * DURATION_UNITS[binding.unit]);
  return Number.isFinite(end.getTime()) ? end.toISOString() : null;
}

/** Turns bound photo values into signed links: http(s) URLs, or files confined to a local folder source. */
async function resolvePhotos(rows: Row[], binding: Binding | null, environmentId: string, warnings: string[], field = 'photo'): Promise<void> {
  if (!binding) return;
  let folder = '';
  if (binding.mode === 'image' && binding.source === 'folder') {
    if (!binding.folderId) throw new NodeError('Photo: choose the local folder holding the images.');
    folder = await localFolderPath(environmentId, binding.folderId).catch((error: Error) => { throw new NodeError(`Photo: ${error.message}`); });
  }
  let missing = 0;
  let invalid = 0;
  for (let index = 0; index < rows.length; index++) {
    const value = asText(rows[index][field]).trim();
    rows[index][field] = '';
    if (!value) continue;
    if (binding.mode === 'image' && binding.source === 'folder') {
      const target = await fs.realpath(path.resolve(folder, value.replace(/^[\\/]+/, ''))).catch(() => null);
      if (!target || !isInsideFolder(folder, target) || !isImageFile(target)) { missing++; continue; }
      rows[index][field] = signPhoto('file', target);
      continue;
    }
    const full = binding.mode === 'image' ? `${binding.prefix}${value}` : value;
    if (full.startsWith('data:image/')) { rows[index][field] = full; continue; }
    // Already a link this server signed (Photo metadata, a contact's photo).
    if (PHOTO_PATTERN.test(full) && readPhoto(full.slice(PHOTO_PREFIX.length))) { rows[index][field] = full; continue; }
    try {
      const url = new URL(full);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
      rows[index][field] = signPhoto('url', url.href);
    } catch { invalid++; }
  }
  if (missing) warnings.push(`${missing} photo${missing > 1 ? 's' : ''} not found in the folder (or not an image).`);
  if (invalid) warnings.push(`${invalid} photo${invalid > 1 ? 's are not' : ' is not an'} http(s) URL${invalid > 1 ? 's' : ''}: add a URL prefix or use a local folder.`);
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Credits often come as HTML (Wikimedia Commons links the author): Globe shows text. */
const plainText = (html: string) => html.replace(/<\/?[a-z][^>]*>/gi, '').replace(/&(#\d{1,6}|[a-z]+);/gi, (entity, name: string) =>
  name.startsWith('#') ? String.fromCodePoint(Math.min(0x10ffff, Number(name.slice(1)))) : ENTITIES[name.toLowerCase()] ?? entity).replace(/\s+/g, ' ').trim();

/** What a Details output shows. Images keep their address unless they go through this server, or come from it. */
async function detailItems(config: Record<string, unknown>, throughServer: boolean, input: RowSet, environmentId: string, warnings: string[]): Promise<Row[]> {
  if (!input.rows.length) return [];
  const bindings = resolveBindings('detail', config, input);
  const read = (field: string, row: Row) => bindings[field] ? asText(resolveBinding(bindings[field]!, row)).trim() : '';
  const rows: Row[] = input.rows.map((row) => ({
    image: read('image', row), title: read('title', row), description: read('description', row), url: read('url', row), credit: plainText(read('credit', row)), facts: factsOf(config.facts, row), path: [], to: destinationOf(read('toLatitude', row), read('toLongitude', row)),
  }));
  const image = bindings.image;
  if (throughServer || (image?.mode === 'image' && image.source === 'folder')) await resolvePhotos(rows, image, environmentId, warnings, 'image');
  else for (const row of rows) {
    if (!row.image) continue;
    const address = image?.mode === 'image' ? `${image.prefix}${row.image}` : asText(row.image);
    const url = URL.canParse(address) ? new URL(address) : null;
    // A signed link of this server stays as it is.
    if (PHOTO_PATTERN.test(address)) row.image = address;
    else if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) row.image = url.href;
    else { row.image = ''; warnings.push('The image is not an http(s) address: add a URL prefix, or use a local folder.'); }
  }
  return rows.filter((row) => row.image || row.title || row.description || (row.facts as unknown[]).length || row.to);
}

/** Binding fields left unset take the column whose name matches one of the field's aliases. */
export function automaticBindings(schemaId: SchemaId, columns: string[]): Record<string, Binding> {
  const normalized = new Map(columns.map((column) => [column.toLowerCase().replace(/[\s.-]+/g, '_'), column]));
  const result: Record<string, Binding> = {};
  for (const field of schemas[schemaId].fields) {
    if (field.manual) continue;
    for (const alias of [field.key.toLowerCase(), ...(field.aliases ?? [])]) {
      const column = normalized.get(alias);
      if (!column) continue;
      if (!field.fallback) { result[field.key] = { mode: 'column', column }; break; }
      const found = result[field.key];
      if (found?.mode === 'columns') { if (!found.columns.includes(column)) found.columns.push(column); }
      else result[field.key] = { mode: 'columns', columns: [column] };
    }
  }
  return result;
}

export function parseDate(value: unknown, withTime: boolean): string | null {
  const text = asText(value).trim();
  if (!text) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) && withTime ? new Date(`${text}T00:00:00`) : new Date(/^\d+$/.test(text) ? Number(text) * (text.length <= 10 ? 1000 : 1) : text);
  if (!Number.isFinite(date.getTime())) return null;
  return withTime ? date.toISOString() : date.toISOString().slice(0, 10);
}

const isDateOnly = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(asText(value).trim());
const nextDay = (iso: string) => { const date = new Date(iso); date.setDate(date.getDate() + 1); return date.toISOString(); };

/** When something takes place, as ISO times (end excluded). A date without a time covers its whole day. Null without a readable start. */
function periodOf(rawStart: unknown, rawEnd: unknown, durationMs: number): { start: string; end: string } | null {
  const start = parseDate(rawStart, true);
  if (!start) return null;
  const parsedEnd = parseDate(rawEnd, true);
  const end = parsedEnd && isDateOnly(rawEnd) ? nextDay(parsedEnd) : parsedEnd;
  if (end && end > start) return { start, end };
  return { start, end: isDateOnly(rawStart) ? nextDay(start) : new Date(Date.parse(start) + durationMs).toISOString() };
}

function parseBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'y', 'oui', 'on', 't'].includes(asText(value).trim().toLowerCase());
}

const stableKey = (parts: unknown[]): string => createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 16);

/** A shop's orders as rows and lines, plus the same orders bound automatically (the "Orders" pin, ready for the Orders output). */
async function shopOrderOutputs(environmentId: string, orders: RowSet, lines: RowSet, warnings: string[]): Promise<Map<string, Value>> {
  return new Map<string, Value>([['orders', orders], ['ready', await boundOrEmpty(environmentId, 'order', orders, warnings)], ['lines', lines]]);
}
/** The automatic binding of shop rows; if it cannot bind, the row outputs still work and the typed one is empty. */
async function boundOrEmpty(environmentId: string, schemaId: 'order' | 'contact', rows: RowSet, warnings: string[]): Promise<RowSet> {
  try { return await bindRows(environmentId, schemaId, {}, rows, warnings); }
  catch (error) {
    if (!(error instanceof NodeError)) throw error;
    warnings.push(`${schemaId === 'order' ? 'Orders' : 'Contacts'} output: ${error.message}`);
    return rowSet(schemaId === 'order' ? 'orders' : 'contacts', [], []);
  }
}
/** A shop's products and variants as rows, plus the products with their variants nested (the "Products" pin, ready for the Orders output). */
function shopProductOutputs(products: { rows: Row[]; columns: string[] }, variants: { rows: Row[]; columns: string[] }): Map<string, Value> {
  return new Map<string, Value>([
    ['products', rowSet('table', products.rows, products.columns)],
    ['ready', rowSet('products', withVariants(products.rows, variants.rows), [...products.columns.filter((column) => column !== 'variants'), 'variants'])],
    ['variants', rowSet('table', variants.rows, variants.columns)],
  ]);
}
/** A shop's customers as rows, plus the same bound as contacts (the "Contacts" pin, ready for the Contacts output). */
async function shopCustomerOutputs(environmentId: string, customers: RowSet, warnings: string[]): Promise<Map<string, Value>> {
  return new Map<string, Value>([['customers', customers], ['contacts', await boundOrEmpty(environmentId, 'contact', customers, warnings)]]);
}

const HOUR_MS = 3_600_000;

/** Puts dated rows on the location they name: one location per event, holding the event's title, start and end. */
function locationsByTime(config: Record<string, unknown>, events: RowSet, places: RowSet, warnings: string[]): RowSet {
  const setting = (key: string) => typeof config[key] === 'string' ? (config[key] as string).trim() : '';
  const automatic = automaticBindings('event', events.columns);
  const eventColumn = (key: 'key' | 'title' | 'start' | 'end') => {
    const binding = automatic[key];
    return setting(key) || (binding?.mode === 'column' ? binding.column : '');
  };
  const eventKey = setting('eventKey');
  const locationKey = setting('locationKey') || 'key';
  if (!eventKey) throw new NodeError('Choose the event column naming the location.');
  const [titleColumn, startColumn, endColumn] = [eventColumn('title'), eventColumn('start'), eventColumn('end')];
  if (!startColumn && events.rows.length) throw new NodeError('Choose the Start column of the events.');
  const missing = events.rows.length ? [eventKey, startColumn, titleColumn, endColumn].filter((column) => column && !events.columns.includes(column)) : [];
  if (missing.length) throw new NodeError(`Not in the events: ${missing.join(', ')}.`);
  if (places.rows.length && !places.columns.includes(locationKey)) throw new NodeError(`Not in the locations: ${locationKey}.`);
  const duration = Number(config.durationMinutes);
  const durationMs = Number.isFinite(duration) && duration > 0 ? duration * 60_000 : HOUR_MS;

  const index = new Map<string, Row>();
  let repeated = 0;
  for (const place of places.rows) {
    const key = joinKey(place[locationKey]);
    if (key === null) continue;
    if (index.has(key)) repeated++; else index.set(key, place);
  }
  const idColumn = eventColumn('key');
  const rows: Row[] = [];
  let unplaced = 0;
  let undated = 0;
  for (const event of events.rows) {
    const key = joinKey(event[eventKey]);
    const place = key === null ? undefined : index.get(key);
    if (!place) { unplaced++; continue; }
    const period = periodOf(event[startColumn], endColumn ? event[endColumn] : null, durationMs);
    if (!period) { undated++; continue; }
    const title = titleColumn ? asText(event[titleColumn]).trim() : '';
    const own = Object.fromEntries(['color', 'category', 'description'].flatMap((column) => {
      const value = asText(event[column]).trim();
      return value ? [[column, value]] : [];
    }));
    rows.push({
      ...place, ...own, ...period, label: title || place.label, place: place.label,
      key: (idColumn && asText(event[idColumn]).trim()) || stableKey([title, period.start, place.key]),
    });
  }
  const count = (value: number, text: string) => { if (value) warnings.push(`${value} event${value > 1 ? 's' : ''} ${text}`); };
  count(unplaced, 'without a matching location left out.');
  count(undated, 'without a readable start left out.');
  if (repeated) warnings.push(`${repeated} location${repeated > 1 ? 's share' : ' shares'} the ${locationKey} of another: the first one is used.`);
  return rowSet('locations', rows, [...new Set([...schemas.location.fields.map((field) => field.key), ...places.columns, 'place'])]);
}

/** The binding of every field of a schema: the one set in the node, else the column recognised by its name. Required ones must exist. */
function resolveBindings(schemaId: SchemaId, config: Record<string, unknown>, input: RowSet): Record<string, Binding | null> {
  const schema = schemas[schemaId];
  const raw = (config.bindings && typeof config.bindings === 'object' ? config.bindings : {}) as Record<string, unknown>;
  const configured = Object.fromEntries(schema.fields.map((field) => [field.key, readBinding(raw[field.key])]));
  const automatic = automaticBindings(schemaId, input.columns);
  const bindings = Object.fromEntries(schema.fields.map((field) => [field.key, configured[field.key] ?? (raw[field.key] === undefined ? automatic[field.key] : null) ?? null]));
  // A contact's name defaults to "first name last name" when only those are bound.
  const derivedName = schemaId === 'contact' && !bindings.name && (bindings.givenName || bindings.familyName);
  const missing = schema.fields.filter((field) => field.required && !bindings[field.key] && !(field.key === 'name' && derivedName));
  if (missing.length) {
    throw new NodeError(`Bind the ${missing.map((field) => field.label).join(' and ')} field${missing.length > 1 ? 's' : ''}${schemaId === 'contact' ? ' (or first and last name)' : ''}.`);
  }
  return bindings;
}

async function bindRows(environmentId: string, schemaId: SchemaId, config: Record<string, unknown>, input: RowSet, warnings: string[]): Promise<RowSet> {
  const schema = schemas[schemaId];
  const bindings = resolveBindings(schemaId, config, input);
  const derivedName = schemaId === 'contact' && !bindings.name && (bindings.givenName || bindings.familyName);

  const locations = schemaId === 'file' ? await readableLocations(environmentId) : [];
  const rows: Row[] = [];
  let dropped = 0;
  let invalidCoordinates = 0;
  let undated = 0;
  let withoutDuration = 0;
  const invalidOrbits = new Map<string, number>();
  for (const source of input.rows) {
    const record: Row = {};
    for (const field of schema.fields) {
      const binding = bindings[field.key];
      const value = binding ? resolveBinding(binding, source) : undefined;
      if (field.kind === 'json') record[field.key] = value === undefined ? null : toPlain(value);
      // Order line lists stay aligned (no dedup, no split on commas): the Orders sink pairs them up.
      else if (field.list && schemaId === 'order') record[field.key] = Array.isArray(value) ? value.map(asText) : asText(value).trim();
      else if (field.list) record[field.key] = [...new Set(asList(value))];
      else if (field.kind === 'boolean') record[field.key] = parseBoolean(value);
      else if (schemaId === 'orbit' && field.key === 'epoch') record[field.key] = parseUtc(asText(value));
      else if (field.kind === 'date' || field.kind === 'datetime') record[field.key] = parseDate(value, field.kind === 'datetime');
      else if (field.kind === 'number') {
        const text = typeof value === 'number' ? '' : asText(value).trim().replace(',', '.');
        const number = typeof value === 'number' ? value : text ? Number(text) : NaN;
        record[field.key] = Number.isFinite(number) ? number : null;
      }
      else if (field.kind === 'image') record[field.key] = asText(value).trim();
      else record[field.key] = asText(value).trim();
    }
    if (derivedName && !record.name) record.name = [record.givenName, record.familyName].filter(Boolean).join(' ');
    if (schema.fields.some((field) => field.required && !record[field.key])) { dropped++; continue; }
    if (schemaId === 'event' && bindings.end?.mode === 'duration') {
      const end = durationEnd(bindings.end, source, record.start as string);
      if (!end) withoutDuration++;
      // All-day events end within their last day: 1 day must not reach into the next one.
      record.end = end && record.allDay ? new Date(Date.parse(end) - 1).toISOString() : end;
    }
    if (schemaId === 'location') {
      const number = (value: unknown) => Number(asText(value).replace(',', '.'));
      const latitude = number(record.latitude);
      const longitude = number(record.longitude);
      const altitude = record.altitude ? number(record.altitude) : null;
      if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180 || (altitude !== null && !Number.isFinite(altitude))) {
        invalidCoordinates++;
        continue;
      }
      record.latitude = latitude;
      record.longitude = longitude;
      record.altitude = altitude;
      if (bindings.start) {
        const rawStart = resolveBinding(bindings.start, source);
        const rawEnd = bindings.end?.mode === 'duration' ? durationEnd(bindings.end, source, parseDate(rawStart, true))
          : bindings.end ? resolveBinding(bindings.end, source) : null;
        const period = periodOf(rawStart, rawEnd, HOUR_MS);
        if (!period) undated++;
        else if (bindings.end?.mode === 'duration' && !rawEnd) withoutDuration++;
        record.start = period?.start ?? null;
        record.end = period?.end ?? null;
      } else {
        record.start = null;
        record.end = null;
      }
    }
    if (schemaId === 'orbit') {
      const problem = completeOrbit(record);
      if (problem) { invalidOrbits.set(problem, (invalidOrbits.get(problem) ?? 0) + 1); continue; }
    }
    if (schemaId === 'file') {
      const resolved = await resolveReadablePath(environmentId, String(record.path)).catch(() => null);
      const location = resolved ? filesLocationOf(resolved, locations) : null;
      const file = resolved && location ? await fileRow(resolved, location) : null;
      if (!file) { dropped++; continue; }
      rows.push({ ...source, ...file });
      continue;
    }
    if (!record.key) {
      record.key = schemaId === 'contact' ? stableKey([record.name, record.emails])
        : schemaId === 'location' ? stableKey([record.label, record.latitude, record.longitude])
          : schemaId === 'orbit' ? (asText(record.noradId) || stableKey([record.name, record.epoch]))
          : schemaId === 'order' ? (asText(record.reference) ? `ref:${asText(record.channel)}:${asText(record.reference)}` : stableKey([record.placedAt, record.customerEmail, record.total]))
          : schemaId === 'mail' ? stableKey([record.from, record.date, record.subject, asText(record.text).slice(0, 200)])
          : stableKey([record.title, record.start]);
    }
    rows.push(record);
  }
  if (dropped) {
    warnings.push(schemaId === 'file'
      ? `${dropped} row${dropped > 1 ? 's' : ''} without an existing file in Assets or in a local folder of Sources were left out.`
      : `${dropped} row${dropped > 1 ? 's' : ''} missing ${schema.fields.filter((field) => field.required).map((field) => field.label.toLowerCase()).join(' or ')} were left out.`);
  }
  if (invalidCoordinates) warnings.push(`${invalidCoordinates} location${invalidCoordinates > 1 ? 's were' : ' was'} left out due to invalid coordinates or altitude.`);
  if (undated) warnings.push(`${undated} location${undated > 1 ? 's have' : ' has'} no readable start: always shown.`);
  if (withoutDuration) warnings.push(`${withoutDuration} ${schemaId}${withoutDuration > 1 ? 's have' : ' has'} no readable duration: the default end is used.`);
  for (const [problem, count] of invalidOrbits) warnings.push(`${count} object${count > 1 ? 's were' : ' was'} left out: ${problem}.`);
  if (schemaId === 'file') return rowSet('files', rows, [...FILE_COLUMNS, ...input.columns.filter((column) => !FILE_COLUMNS.includes(column))]);
  return rowSet(schema.pin, rows, [...schema.fields.map((field) => field.key), ...(schemaId === 'orbit' ? ORBIT_DERIVED : [])]);
}

// ── Filters ────────────────────────────────────────────────────────────────────

function compare(a: unknown, b: unknown): number {
  const left = typeof a === 'number' ? a : Number(asText(a));
  const right = typeof b === 'number' ? b : Number(asText(b));
  if (asText(a) !== '' && asText(b) !== '' && Number.isFinite(left) && Number.isFinite(right)) return left - right;
  const leftDate = Date.parse(asText(a));
  const rightDate = Date.parse(asText(b));
  if (/\d{4}-\d{2}-\d{2}/.test(asText(a)) && Number.isFinite(leftDate) && Number.isFinite(rightDate)) return leftDate - rightDate;
  return asText(a).localeCompare(asText(b), undefined, { sensitivity: 'base', numeric: true });
}

function filterRows(config: Record<string, unknown>, input: RowSet): RowSet {
  const column = typeof config.column === 'string' ? config.column : '';
  if (!column) throw new NodeError('Choose a column.');
  if (!input.columns.includes(column) && input.rows.length) throw new NodeError(`Column "${column}" is not in the input.`);
  const operator = typeof config.operator === 'string' ? config.operator : 'equals';
  const sensitive = config.caseSensitive === true;
  const fold = (text: string) => sensitive ? text : text.toLocaleLowerCase();
  const expected = fold(asText(config.value));
  let pattern: RegExp | null = null;
  if (operator === 'regex') {
    try { pattern = new RegExp(asText(config.value), sensitive ? '' : 'i'); } catch { throw new NodeError('Invalid regular expression.'); }
  }
  const test = (raw: unknown): boolean => {
    const values = Array.isArray(raw) ? raw : [raw];
    const texts = values.map((value) => fold(asText(value)));
    switch (operator) {
      case 'equals': return texts.some((text) => text === expected);
      case 'not_equals': return texts.every((text) => text !== expected);
      case 'contains': return texts.some((text) => text.includes(expected));
      case 'not_contains': return texts.every((text) => !text.includes(expected));
      case 'starts_with': return texts.some((text) => text.startsWith(expected));
      case 'ends_with': return texts.some((text) => text.endsWith(expected));
      case 'gt': return values.some((value) => compare(value, config.value) > 0);
      case 'lt': return values.some((value) => compare(value, config.value) < 0);
      case 'empty': return texts.every((text) => text === '');
      case 'not_empty': return texts.some((text) => text !== '');
      case 'regex': return values.some((value) => pattern!.test(asText(value)));
      default: throw new NodeError(`Unknown condition: ${operator}.`);
    }
  };
  return { ...input, rows: input.rows.filter((row) => test(row[column])) };
}

/** Columns read as a creation date, then as a change date, in order of preference. */
const NEWEST_COLUMNS = ['created_at', 'createdat', 'date_add', 'created', 'created_on', 'creation_date', 'date_created', 'inserted_at', 'date', 'datetime',
  'timestamp', 'sent_at', 'received_at', 'published_at', 'updated_at', 'updatedat', 'date_upd', 'modified_at', 'modified', 'updated'];
/**
 * The column a "newest first" order uses when none is chosen: a date column (created_at, date…, or any *_at / *_date),
 * else the id (`id`, or a first column named like `id_order` / `order_id`). Null when the rows have neither.
 */
export function newestColumn(columns: string[]): string | null {
  const byName = new Map(columns.map((column) => [column.toLowerCase(), column]));
  for (const name of NEWEST_COLUMNS) if (byName.has(name)) return byName.get(name)!;
  const dated = columns.find((column) => /(_at|_on|_date|_time|timestamp)$/i.test(column) || /^(date|time)_/i.test(column) || /[a-z](At|Date)$/.test(column));
  if (dated) return dated;
  if (byName.has('id')) return byName.get('id')!;
  return columns[0] && /^id_|_id$|[a-z]Id$/i.test(columns[0]) ? columns[0] : null;
}

function sortRows(config: Record<string, unknown>, input: RowSet): RowSet {
  // No column chosen: newest first, by a date column or else the id.
  const chosen = typeof config.column === 'string' ? config.column.trim() : '';
  const column = chosen || newestColumn(input.columns) || '';
  const direction = !chosen || config.direction === 'desc' ? -1 : 1;
  const rows = column ? [...input.rows].sort((a, b) => direction * compare(a[column], b[column])) : input.rows;
  const limit = Number(config.limit);
  return { ...input, rows: Number.isInteger(limit) && limit > 0 ? rows.slice(0, limit) : rows };
}

// ── Tables and joins ───────────────────────────────────────────────────────────

const MAX_JOIN_ROWS = 50_000;

/** Quotes a possibly qualified name (`schema.table`) for the engine; quotes inside names are escaped. */
export function quoteIdentifier(engine: 'mysql' | 'postgresql', name: string): string {
  const parts = name.trim().split('.').map((part) => part.trim());
  if (!parts.length || parts.length > 3 || parts.some((part) => !part)) throw new NodeError(`Invalid name: ${name}.`);
  return parts.map((part) => engine === 'mysql' ? `\`${part.replace(/`/g, '``')}\`` : `"${part.replace(/"/g, '""')}"`).join('.');
}

/** Rows a Table node may read: 10,000, or 1,000,000 with "Allow more than 10,000 rows". */
export const TABLE_ROWS = 10_000;
export const TABLE_ROWS_ALLOWED = 1_000_000;
export const tableRowCap = (config: Record<string, unknown>) => config.allowMore === true ? TABLE_ROWS_ALLOWED : TABLE_ROWS;

/**
 * The SELECT of a Table node. It always carries a LIMIT, so the database never sends more than the node keeps:
 * the requested count, or one row past the maximum to tell that rows were left out.
 */
export function tableQuery(engine: 'mysql' | 'postgresql', config: Record<string, unknown>, automatic: string | null = null): string {
  const table = asText(config.table).trim();
  if (!table) throw new NodeError('Choose a table.');
  if (Array.isArray(config.columns) && config.columns.length === 0) throw new NodeError('Check at least one column (or All).');
  const columns = asList(config.columns);
  const select = columns.length ? columns.map((column) => quoteIdentifier(engine, column)).join(', ') : '*';
  // No column chosen: the automatic column (a date, else the id) found by the caller, newest first.
  const orderBy = asText(config.orderBy).trim();
  const order = orderBy ? ` ORDER BY ${quoteIdentifier(engine, orderBy)} ${config.direction === 'desc' ? 'DESC' : 'ASC'}`
    : automatic ? ` ORDER BY ${quoteIdentifier(engine, automatic)} DESC` : '';
  const cap = tableRowCap(config);
  const limit = Number(config.limit);
  const rows = Number.isInteger(limit) && limit > 0 ? Math.min(limit, cap) : cap + 1;
  return `SELECT ${select} FROM ${quoteIdentifier(engine, table)}${order} LIMIT ${rows}`;
}

const joinKey = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const text = asText(value).trim();
  return text === '' ? null : text;
};

/** Time of a cell for ordering: dates, ISO strings and Unix timestamps (s or ms) become milliseconds. */
function timeOf(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  const iso = parseDate(value, true);
  return iso === null ? null : Date.parse(iso);
}

/**
 * The most recent (or oldest) row by `column`. Rows without a value lose against any dated row; ties and an
 * all-empty column keep the first match, so the result stays stable from one run to the next.
 */
function pickByDate(matches: Row[], column: string, latest: boolean): Row {
  let best = matches[0];
  for (const row of matches.slice(1)) {
    const candidate = row[column];
    const current = best[column];
    if (joinKey(candidate) === null) continue;
    if (joinKey(current) === null) { best = row; continue; }
    const a = timeOf(candidate);
    const b = timeOf(current);
    const order = a !== null && b !== null ? a - b : compare(candidate, current);
    if (latest ? order > 0 : order < 0) best = row;
  }
  return best;
}

/**
 * Joins two row sets on key columns. The joined (right) columns are either added next to the left key
 * (`keyMode: keep`) or take the place of the left key column, which is then dropped (`keyMode: replace`).
 */
function joinRows(config: Record<string, unknown>, left: RowSet, right: RowSet, warnings: string[]): RowSet {
  const leftKey = asText(config.leftKey).trim();
  const rightKey = asText(config.rightKey).trim();
  if (!leftKey || !rightKey) throw new NodeError('Choose the left and right key columns.');
  if (left.rows.length && !left.columns.includes(leftKey)) throw new NodeError(`Column "${leftKey}" is not in the left input.`);
  if (right.rows.length && !right.columns.includes(rightKey)) throw new NodeError(`Column "${rightKey}" is not in the right input.`);
  const type = ['inner', 'right', 'full'].includes(String(config.joinType)) ? String(config.joinType) : 'left';
  const multiple = ['list', 'first', 'latest', 'earliest'].includes(String(config.multiple)) ? String(config.multiple) : 'rows';
  const orderBy = asText(config.orderBy).trim();
  if ((multiple === 'latest' || multiple === 'earliest') && !orderBy) throw new NodeError('Choose the date column that orders the matches.');
  if (orderBy && multiple !== 'rows' && right.rows.length && !right.columns.includes(orderBy)) throw new NodeError(`Column "${orderBy}" is not in the right input.`);
  const prefix = asText(config.prefix).trim();

  // Graphs saved before keyMode existed used `replaceWith: <right column>`.
  const legacy = asText(config.replaceWith).trim();
  const replace = config.keyMode === 'replace' || (config.keyMode === undefined && !!legacy);
  const chosen = asList(config.columns).length ? asList(config.columns) : legacy ? [legacy] : [];
  const missing = chosen.filter((column) => right.rows.length && !right.columns.includes(column));
  if (missing.length) throw new NodeError(`Not in the right input: ${missing.join(', ')}.`);
  const added = chosen.length ? chosen : right.columns.filter((column) => column !== rightKey);
  if (!added.length) throw new NodeError('Choose the right columns to add.');

  // Names already used on the left (minus the key when it is replaced) get a "right_" prefix.
  const taken = new Set(left.columns.filter((column) => !(replace && column === leftKey)));
  const names = new Map<string, string>();
  for (const column of added) {
    let name = `${prefix}${column}`;
    if (taken.has(name)) name = `right_${name}`;
    taken.add(name);
    names.set(column, name);
  }
  const keyIndex = left.columns.indexOf(leftKey);
  const columns = replace
    ? [...left.columns.slice(0, Math.max(0, keyIndex)), ...names.values(), ...left.columns.slice(keyIndex + 1)]
    : [...left.columns, ...names.values()];

  const index = new Map<string, Row[]>();
  for (const row of right.rows) {
    const key = joinKey(row[rightKey]);
    if (key === null) continue;
    const list = index.get(key) ?? [];
    list.push(row);
    index.set(key, list);
  }

  /** Rebuilds a row in the output column order so a replaced key keeps its position. */
  const shape = (base: Row, joined: Row): Row => {
    const out: Row = {};
    for (const column of columns) out[column] = column in joined ? joined[column] : base[column] ?? null;
    for (const [column, value] of Object.entries(base)) if (!(column in out) && !(replace && column === leftKey)) out[column] = value;
    return out;
  };
  const merge = (base: Row, matches: Row[]): Row[] => {
    if (multiple === 'list') {
      return [shape(base, Object.fromEntries([...names].map(([column, name]) => [name, matches.map((row) => row[column] ?? null)])))];
    }
    const candidates = !matches.length ? [undefined]
      : multiple === 'first' ? matches.slice(0, 1)
      : multiple === 'latest' || multiple === 'earliest' ? [pickByDate(matches, orderBy, multiple === 'latest')]
      : matches;
    return candidates.map((match) => shape(base, Object.fromEntries([...names].map(([column, name]) => [name, match ? match[column] ?? null : null]))));
  };

  // Guards against a key mistake multiplying rows; inputs larger than the default (Table "Allow more") raise it.
  const maxRows = Math.max(MAX_JOIN_ROWS, (left.rows.length + right.rows.length) * 2);
  const matchedRight = new Set<Row>();
  const rows: Row[] = [];
  for (const row of left.rows) {
    const key = joinKey(row[leftKey]);
    const matches = key === null ? [] : index.get(key) ?? [];
    matches.forEach((match) => matchedRight.add(match));
    if (!matches.length && (type === 'inner' || type === 'right')) continue;
    rows.push(...merge(row, matches));
    if (rows.length > maxRows) break;
  }
  if (type === 'right' || type === 'full') {
    const empty = Object.fromEntries(left.columns.map((column) => [column, null]));
    for (const row of right.rows) {
      if (matchedRight.has(row) || rows.length > maxRows) continue;
      rows.push(...merge({ ...empty, [leftKey]: row[rightKey] }, [row]));
    }
  }
  if (rows.length > maxRows) {
    rows.length = maxRows;
    warnings.push(`Stopped after ${maxRows.toLocaleString('en')} rows: check the join keys.`);
  }
  const unmatched = type === 'left' || type === 'full'
    ? left.rows.filter((row) => { const key = joinKey(row[leftKey]); return key === null || !index.has(key); }).length : 0;
  if (unmatched) warnings.push(`${unmatched} left row${unmatched > 1 ? 's' : ''} had no match.`);
  return rowSet('table', rows, columns);
}

// ── Contact dimensions ──────────────────────────────────────────────────────────

const MAX_LINKS_PER_CONTACT = 5000;

/** Re-points `#key` refs of a set moved into the pool under `prefix`. */
function rehome(row: Row, prefix: string): Row {
  const links = row.links as Record<string, string[]> | undefined;
  if (!links) return row;
  return { ...row, links: Object.fromEntries(Object.entries(links).map(([label, refs]) => [label, refs.map((ref) => ref.startsWith('#') ? `${prefix}${ref.slice(1)}` : ref)])) };
}

function linkContacts(nodeId: string, config: Record<string, unknown>, parents: RowSet, links: RowSet, related: RowSet | undefined, warnings: string[]): RowSet {
  const label = asText(config.label).trim().slice(0, 60);
  const from = asText(config.fromColumn).trim();
  const to = asText(config.toColumn).trim();
  if (!label) throw new NodeError('Name the dimension (Friends, Followers…).');
  if (!from || !to) throw new NodeError('Choose the two link columns.');
  for (const column of [from, to]) if (links.rows.length && !links.columns.includes(column)) throw new NodeError(`Column "${column}" is not in the links.`);
  const children = related ?? parents;
  const prefix = related ? `${nodeId}:` : '#';
  const known = new Set(children.rows.map((row) => asText(row.key)));
  const byParent = new Map<string, Set<string>>();
  let unknown = 0;
  let capped = 0;
  for (const link of links.rows) {
    const parent = joinKey(link[from]);
    const child = joinKey(link[to]);
    if (parent === null || child === null) continue;
    if (!known.has(child)) { unknown++; continue; }
    const refs = byParent.get(parent) ?? new Set<string>();
    if (refs.size >= MAX_LINKS_PER_CONTACT) { capped++; continue; }
    refs.add(`${prefix}${child}`);
    byParent.set(parent, refs);
  }
  const pool: Record<string, Row> = { ...(parents.pool ?? {}) };
  if (related) {
    for (const row of related.rows) pool[`${prefix}${asText(row.key)}`] = rehome(row, prefix);
    for (const [ref, row] of Object.entries(related.pool ?? {})) pool[ref] = row;
  }
  const rows = parents.rows.map((row) => ({
    ...row, links: { ...((row.links as Record<string, string[]>) ?? {}), [label]: [...(byParent.get(asText(row.key)) ?? [])] },
  }));
  if (unknown) warnings.push(`${unknown} link${unknown > 1 ? 's' : ''} point to a contact that is not in ${related ? 'Related' : 'the contacts'}.`);
  if (capped) warnings.push(`Kept ${MAX_LINKS_PER_CONTACT.toLocaleString('en')} ${label} per contact at most.`);
  const linked = rows.filter((row) => (row.links as Record<string, string[]>)[label].length).length;
  if (rows.length && !linked) warnings.push(`No contact got any ${label}: check the link columns.`);
  return { type: 'contacts', rows, columns: parents.columns.includes('links') ? parents.columns : [...parents.columns, 'links'], pool };
}

// ── Execution ──────────────────────────────────────────────────────────────────

function outputType(definition: NodeDefinition, pin: string, inputs: Map<string, Value>): PinType {
  const declared = definition.outputs.find((output) => output.id === pin)?.type;
  if (!declared) throw new NodeError(`Unknown output pin ${pin}.`);
  return declared === 'inherit' ? (inputs.get('rows')?.type ?? 'table') as PinType : declared;
}

async function folderOf(context: RunContext, config: Record<string, unknown>): Promise<Value> {
  requireApp(context, 'folders', 'Files');
  const id = typeof config.folderId === 'string' ? config.folderId : '';
  // A saved source was registered by an administrator; a typed path stays inside Assets or one of those.
  if (id) return { type: 'folder', path: await localFolderPath(context.environmentId, id).catch((error: Error) => { throw new NodeError(error.message); }) };
  const raw = typeof config.path === 'string' ? config.path.trim() : '';
  if (!raw) throw new NodeError('Choose a saved folder or enter a path.');
  const folder = await resolveReadableFolder(context.environmentId, raw).catch((error: Error) => { throw new NodeError(error.message); });
  return { type: 'folder', path: folder };
}

async function matchFiles(config: Record<string, unknown>, rows: RowSet, folder: string, warnings: string[]): Promise<RowSet> {
  const column = typeof config.column === 'string' ? config.column : '';
  if (!column) throw new NodeError('Choose the column holding file names.');
  const mode = typeof config.match === 'string' ? config.match : 'auto';
  const more = config.allowMore === true;
  const files = await walk(folder, { recursive: true, hidden: false, limit: more ? MAX_FILES_ALLOWED : MAX_INDEXED_FILES, hint: more ? undefined : ALLOW_MORE_HINT }, warnings);
  const byRelative = new Map<string, string>();
  const byName = new Map<string, string>();
  const byStem = new Map<string, string>();
  for (const file of files) {
    const relative = path.relative(folder, file).replace(/\\/g, '/');
    const name = path.basename(file).toLowerCase();
    byRelative.set(relative.toLowerCase(), file);
    if (!byName.has(name)) byName.set(name, file);
    const stem = name.replace(/\.[^.]+$/, '');
    if (!byStem.has(stem)) byStem.set(stem, file);
  }
  const result: Row[] = [];
  let unmatched = 0;
  const maxMatches = more ? MAX_FILES_ALLOWED : MAX_FILES;
  for (const row of rows.rows) {
    if (result.length > maxMatches) break;
    const references = asList(row[column]);
    let matched = false;
    for (const reference of references) {
      const cleaned = reference.replace(/\\/g, '/').replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/[?#].*$/, '').replace(/^\.?\/+/, '').toLowerCase();
      const base = path.posix.basename(cleaned);
      const stem = base.replace(/\.[^.]+$/, '');
      const candidates = mode === 'path' ? [byRelative.get(cleaned)]
        : mode === 'name' ? [byName.get(base)]
          : mode === 'stem' ? [byStem.get(stem)]
            : [byRelative.get(cleaned), byName.get(base), byStem.get(stem)];
      const file = candidates.find(Boolean);
      if (!file) continue;
      const details = await fileRow(file, folder);
      if (details) { result.push({ ...row, ...details }); matched = true; }
    }
    if (!matched) unmatched++;
  }
  if (unmatched) warnings.push(`${unmatched} row${unmatched > 1 ? 's' : ''} had no matching file.`);
  if (result.length > maxMatches) warnings.push(`Only the first ${maxMatches.toLocaleString('en')} matches were kept${more ? '' : ALLOW_MORE_HINT}.`);
  return rowSet('files', result.slice(0, maxMatches), [...FILE_COLUMNS, ...rows.columns.filter((name) => !FILE_COLUMNS.includes(name))]);
}

async function evaluate(node: GraphNode, definition: NodeDefinition, inputs: Map<string, Value>, context: RunContext, warnings: string[], progress?: LoadProgress): Promise<Map<string, Value>> {
  const config = node.config;
  const rowsInput = (): RowSet => {
    const value = inputs.get('rows') ?? inputs.get('contacts') ?? inputs.get('events') ?? inputs.get('files') ?? inputs.get('locations') ?? inputs.get('orbits') ?? inputs.get('tracks') ?? inputs.get('trajectories') ?? inputs.get('layers') ?? inputs.get('orders') ?? inputs.get('mails');
    if (!value || !('rows' in value)) throw new NodeError('Rows input is missing.');
    return value;
  };
  const single = (value: Value) => new Map([[definition.outputs[0].id, value]]);

  if (node.kind.startsWith('tasks.')) {
    requireApp(context, 'tasks', 'Tasks');
    return single(await taskNode(node, definition.inputs.length ? rowsInput() : undefined, context, warnings));
  }

  if (ACTION_KINDS.has(node.kind)) return single(await actionNode(node, definition.inputs.length ? rowsInput() : undefined, context, warnings));

  switch (node.kind) {
    // What a loop does is in runGraph: here it only passes its rows on.
    case 'flow.foreach': case 'flow.collect': return single(rowsInput());
    case 'agent.prompt':
      requireApp(context, 'copilot', 'Copilot');
      return single(await agentNode(node, rowsInput(), context, warnings));
    case 'source.database': {
      const id = typeof config.connectionId === 'string' ? config.connectionId : '';
      if (!id) throw new NodeError('Choose a database connection.');
      const connection = await requireDbConnection(id, context.environmentId).catch((error: Error) => { throw new NodeError(error.message); });
      const database = typeof config.database === 'string' && config.database.trim() ? config.database.trim() : undefined;
      return single({ type: 'database', connectionId: id, name: connection.name, engine: connection.engine, database });
    }
    case 'source.folder':
      return single(await folderOf(context, config));
    case 'source.csv': {
      const id = typeof config.fileId === 'string' ? config.fileId : '';
      if (!id) throw new NodeError('Choose a CSV file.');
      const file = (() => { try { return getCsvFile(context.environmentId, id); } catch (error) { throw new NodeError((error as Error).message); } })();
      if (!/\.(csv|tsv)$/i.test(file.name)) throw new NodeError('Choose a CSV file: Excel workbooks open in Table, which can export them as CSV.');
      const cap = tableRowCap(config);
      // One row past the cap tells a truncated file from one that fits exactly.
      const rows = file.path === null ? parseCsv(file.data.toString('utf8'), cap + 1) : await readCsvFile(file.path, cap + 1, progress);
      if (rows.length > cap) {
        rows.length = cap;
        warnings.push(`Only the first ${cap.toLocaleString('en')} rows were kept${cap === TABLE_ROWS ? ': turn on "Allow more than 10,000 rows" to read more' : ' (the maximum)'}.`);
      }
      return single(rowSet('table', rows));
    }
    case 'input.search':
      return single(rowSet('table', searchRows(node, context.search, warnings), SEARCH_COLUMNS));
    case 'input.details': {
      const input = rowsInput();
      return new Map([['object', rowSet('table', detailRows(node, input, !!context.details), input.columns)]]);
    }
    case 'source.api': {
      const id = typeof config.connectionId === 'string' ? config.connectionId : '';
      if (!id) throw new NodeError('Choose an API.');
      const api = (() => { try { return apiTarget(context.environmentId, id); } catch (error) { throw new NodeError((error as Error).message); } })();
      return single({ type: 'api', connectionId: id, name: api.name, host: new URL(api.baseUrl).host });
    }
    case 'api.request': {
      const api = inputs.get('api');
      if (api?.type !== 'api') throw new NodeError('Connect a REST API.');
      const values = inputs.get('rows');
      const { rows, columns } = await apiRows(context.environmentId, api.connectionId, node, values && 'rows' in values ? values.rows : undefined, warnings);
      return single(rowSet('table', rows, columns));
    }
    case 'source.http':
      return single(await httpSource(context.environmentId, config, warnings, progress));
    case 'source.remote-file':
      return single(await remoteFileSource(context.environmentId, config, warnings, progress));
    case 'source.shopify': {
      const id = typeof config.connectionId === 'string' ? config.connectionId : '';
      if (!id) throw new NodeError('Choose a Shopify store.');
      const store = (() => { try { return getShopifyConnection(context.environmentId, id); } catch (error) { throw new NodeError((error as Error).message); } })();
      if (!store.authorized) throw new NodeError(`${store.name} is not authorized yet: connect it in Sources.`);
      return single({ type: 'shopify', connectionId: id, name: store.name, shop: store.shop });
    }
    case 'shopify.orders': case 'shopify.customers': case 'shopify.products': case 'shopify.graphql': {
      const shop = inputs.get('shop');
      if (shop?.type !== 'shopify') throw new NodeError('Connect a Shopify store.');
      const target = { environmentId: context.environmentId, connectionId: shop.connectionId };
      try {
        if (node.kind === 'shopify.orders') {
          const { orders, lines } = await shopifyOrders(target, config, warnings);
          return shopOrderOutputs(context.environmentId, rowSet('table', orders.rows, orders.columns), rowSet('table', lines.rows, lines.columns), warnings);
        }
        if (node.kind === 'shopify.products') {
          const { products, variants } = await shopifyProducts(target, config, warnings);
          return shopProductOutputs(products, variants);
        }
        if (node.kind === 'shopify.customers') {
          const customers = await shopifyCustomers(target, config, warnings);
          return shopCustomerOutputs(context.environmentId, rowSet('table', customers.rows, customers.columns), warnings);
        }
        const result = await shopifyRequest(target, config, warnings);
        return single(rowSet('table', result.rows));
      } catch (error) {
        if (error instanceof ShopifyNodeError) throw new NodeError(error.message);
        throw error;
      }
    }
    case 'source.prestashop': {
      const id = typeof config.connectionId === 'string' ? config.connectionId : '';
      if (!id) throw new NodeError('Choose a PrestaShop store.');
      const store = (() => { try { return getPrestashopConnection(context.environmentId, id); } catch (error) { throw new NodeError((error as Error).message); } })();
      return single({ type: 'prestashop', connectionId: id, name: store.name, mode: store.mode });
    }
    case 'prestashop.orders': case 'prestashop.customers': case 'prestashop.products': {
      const shop = inputs.get('shop');
      if (shop?.type !== 'prestashop') throw new NodeError('Connect a PrestaShop store.');
      const target = { environmentId: context.environmentId, connectionId: shop.connectionId };
      try {
        if (node.kind === 'prestashop.orders') {
          const { orders, lines } = await prestashopOrders(target, config, warnings);
          return shopOrderOutputs(context.environmentId, rowSet('table', orders.rows, orders.columns), rowSet('table', lines.rows, lines.columns), warnings);
        }
        if (node.kind === 'prestashop.customers') {
          const customers = await prestashopCustomers(target, config, warnings);
          return shopCustomerOutputs(context.environmentId, rowSet('table', customers.rows, customers.columns), warnings);
        }
        const { products, variants } = await prestashopProducts(target, config, warnings);
        return shopProductOutputs(products, variants);
      } catch (error) {
        if (error instanceof PrestashopNodeError) throw new NodeError(error.message);
        throw error;
      }
    }
    case 'source.mail': {
      const id = typeof config.accountId === 'string' ? config.accountId : '';
      if (!id) throw new NodeError('Choose a mail account.');
      try {
        const account = mailAccountInfo(context.environmentId, id);
        return single({ type: 'mailaccount', accountId: id, name: account.name, email: account.email });
      } catch (error) { throw new NodeError((error as Error).message); }
    }
    case 'mail.messages': {
      const account = inputs.get('account');
      if (account?.type !== 'mailaccount') throw new NodeError('Connect a mail account.');
      try {
        // A real run may answer these messages: it reads them now, not as they were two minutes ago.
        const rows = rowSet('table', await mailMessages(context.environmentId, account.accountId, context.automation ? { ...config, cacheTtl: 0 } : config, warnings), MAIL_COLUMNS);
        return new Map<string, Value>([['rows', rows], ['ready', await bindRows(context.environmentId, 'mail', {}, rows, warnings)]]);
      } catch (error) {
        if (error instanceof MailNodeError) throw new NodeError(error.message);
        throw error;
      }
    }
    case 'query.sql': {
      const db = inputs.get('db');
      if (db?.type !== 'database') throw new NodeError('Connect a database.');
      const sql = assertReadOnlySql(typeof config.sql === 'string' ? config.sql : '');
      const cap = tableRowCap(config);
      const run = (statement: string) => runReadOnlySql({ dbId: db.connectionId, environmentId: context.environmentId, database: db.database, sql: statement, maxRows: cap });
      const limited = limitedSql(sql, cap);
      // If the database refuses the added LIMIT (an unusual syntax), the query runs as written and is cut here instead.
      const result = await (limited === sql ? run(sql) : run(limited).catch(() => run(sql)))
        .catch((error: Error) => { throw new NodeError(error.message); });
      if (result.truncated) {
        warnings.push(`Only the first ${result.rows.length.toLocaleString('en')} rows were kept${cap === TABLE_ROWS ? ': turn on "Allow more than 10,000 rows" to read more' : ' (the maximum)'}.`);
      }
      return single(rowSet('table', result.rows.map((row) => toPlain(row) as Row), result.columns));
    }
    case 'query.table': {
      const db = inputs.get('db');
      if (db?.type !== 'database') throw new NodeError('Connect a database.');
      const cap = tableRowCap(config);
      // Without "Sort by", the table's columns (an empty read) tell which one orders newest first; it need not be among those checked.
      let automatic: string | null = null;
      const table = asText(config.table).trim();
      if (!asText(config.orderBy).trim() && table) {
        const columns = await runReadOnlySql({ dbId: db.connectionId, environmentId: context.environmentId, database: db.database,
          sql: `SELECT * FROM ${quoteIdentifier(db.engine, table)} LIMIT 0`, maxRows: 1 }).then((probe) => probe.columns).catch(() => asList(config.columns));
        automatic = newestColumn(columns);
      }
      const sql = tableQuery(db.engine, config, automatic);
      const result = await runReadOnlySql({ dbId: db.connectionId, environmentId: context.environmentId, database: db.database, sql, maxRows: cap })
        .catch((error: Error) => { throw new NodeError(error.message); });
      const requested = Number(config.limit);
      if (Number.isInteger(requested) && requested > cap) {
        warnings.push(`Keep at most is capped at ${cap.toLocaleString('en')} rows${cap === TABLE_ROWS ? ': turn on "Allow more than 10,000 rows" to read more' : ''}.`);
      } else if (result.truncated) {
        warnings.push(`Only the first ${result.rows.length.toLocaleString('en')} rows were kept${cap === TABLE_ROWS ? ': turn on "Allow more than 10,000 rows" to read more' : ' (the maximum)'}.`);
      }
      return single(rowSet('table', result.rows.map((row) => toPlain(row) as Row), result.columns));
    }
    case 'transform.join': {
      const left = inputs.get('left');
      const right = inputs.get('right');
      if (!left || !('rows' in left) || !right || !('rows' in right)) throw new NodeError('Connect both inputs.');
      return single(joinRows(config, left, right, warnings));
    }
    case 'locations.timeline': {
      const events = inputs.get('events');
      const places = inputs.get('locations');
      if (!events || !('rows' in events) || !places || !('rows' in places)) throw new NodeError('Connect the events and the locations.');
      return single(locationsByTime(config, events, places, warnings));
    }
    case 'files.list': {
      const folder = inputs.get('folder');
      if (folder?.type !== 'folder') throw new NodeError('Connect a folder.');
      const extensions = asList(config.extensions).map((item) => item.replace(/^\./, '').toLowerCase());
      const more = config.allowMore === true;
      // The extension filter applies while walking: the limit counts only the files kept.
      const accept = extensions.length ? (name: string) => extensions.includes(path.extname(name).slice(1).toLowerCase()) : undefined;
      const found = await walk(folder.path, { recursive: config.recursive === true, hidden: config.hidden === true,
        limit: more ? MAX_FILES_ALLOWED : MAX_FILES, accept, hint: more ? undefined : ALLOW_MORE_HINT }, warnings);
      const rows = (await mapBatched(found, 256, (file) => fileRow(file, folder.path))).filter((row): row is Row => !!row);
      return single(rowSet('files', rows, FILE_COLUMNS));
    }
    case 'files.match': {
      const folder = inputs.get('folder');
      if (folder?.type !== 'folder') throw new NodeError('Connect a folder.');
      return single(await matchFiles(config, rowsInput(), folder.path, warnings));
    }
    case 'files.photo': {
      const files = inputs.get('files');
      // Only file lists: their paths were confined to a folder when they were read.
      if (files?.type !== 'files') throw new NodeError('Connect a list of files.');
      const rows = await photoRows(files.rows, config.located !== false, warnings);
      return single(rowSet('files', rows, [...new Set([...files.columns, ...PHOTO_COLUMNS])]));
    }
    case 'transform.filter': return single(filterRows(config, rowsInput()));
    case 'transform.sort': return single(sortRows(config, rowsInput()));
    case 'transform.parse-json': return single(parseJsonRows(config, rowsInput()));
    case 'transform.parse-csv': return single(parseCsvRows(config, rowsInput(), warnings));
    case 'transform.date': return single(buildDates(config, rowsInput(), warnings));
    case 'transform.key': return single(addUniqueKeys(config, rowsInput(), warnings));
    case 'bind.contact': {
      const bound = await bindRows(context.environmentId, 'contact', config, rowsInput(), warnings);
      const raw = (config.bindings && typeof config.bindings === 'object' ? config.bindings : {}) as Record<string, unknown>;
      const photo = readBinding(raw.photo) ?? (raw.photo === undefined ? automaticBindings('contact', rowsInput().columns).photo ?? null : null);
      await resolvePhotos(bound.rows, photo, context.environmentId, warnings);
      return single(bound);
    }
    case 'contacts.link': {
      const parents = inputs.get('contacts');
      const links = inputs.get('links');
      const related = inputs.get('related');
      if (!parents || !('rows' in parents) || !links || !('rows' in links)) throw new NodeError('Connect the contacts and the links.');
      return single(linkContacts(node.id, config, parents, links, related && 'rows' in related ? related : undefined, warnings));
    }
    case 'bind.event': return single(await bindRows(context.environmentId, 'event', config, rowsInput(), warnings));
    case 'bind.file': return single(await bindRows(context.environmentId, 'file', config, rowsInput(), warnings));
    case 'bind.orbit': return single(await bindRows(context.environmentId, 'orbit', config, rowsInput(), warnings));
    case 'bind.layer': {
      const input = rowsInput();
      const bindings = resolveBindings('layer', config, input);
      const rows = bindLayer(config, input.rows, {
        has: (field) => !!bindings[field], read: (field, row) => resolveBinding(bindings[field]!, row),
      }, warnings);
      return single(rowSet('layers', rows, LAYER_COLUMNS));
    }
    case 'bind.track': {
      const input = rowsInput();
      // Nothing found (a search without result) is not a missing column.
      if (!input.rows.length) return single(rowSet('tracks', [], TRACK_COLUMNS));
      const bindings = resolveBindings('track', config, input);
      return single(rowSet('tracks', bindTracks(config, input.rows, {
        has: (field) => !!bindings[field], read: (field, row) => bindings[field] ? resolveBinding(bindings[field]!, row) : undefined,
      }), TRACK_COLUMNS));
    }
    case 'bind.trajectory': {
      const input = rowsInput();
      if (!input.rows.length) return single(rowSet('trajectories', [], TRAJECTORY_COLUMNS));
      const bindings = resolveBindings('trajectory', config, input);
      return single(rowSet('trajectories', bindTrajectories(config, input.rows, {
        has: (field) => !!bindings[field], read: (field, row) => bindings[field] ? resolveBinding(bindings[field]!, row) : undefined,
      }, warnings), TRAJECTORY_COLUMNS));
    }
    case 'output.details': {
      const input = rowsInput();
      if (input.type === 'trajectories') return new Map([['result', rowSet('table', pathDetails(input.rows), DETAIL_COLUMNS)]]);
      const rows = await detailItems(config, configValue(node, 'load') === 'server', { ...input, rows: input.rows.slice(0, MAX_DETAILS) }, context.environmentId, warnings);
      return new Map([['result', rowSet('table', rows, DETAIL_COLUMNS)]]);
    }
    case 'output.layers': {
      const input = rowsInput();
      // Checked here, so a grid or a setting Globe could not draw shows in the editor.
      layerStyle(node, buildLayer(input.rows));
      return new Map([['result', input]]);
    }
    case 'orbits.model': case 'trajectories.model': {
      const input = rowsInput();
      const rows = await attachModel(context.environmentId, node.kind, config, input.rows, warnings).catch((error: Error) => { throw new NodeError(error.message); });
      const [type, added] = node.kind === 'orbits.model' ? ['orbits', MODEL_COLUMNS] as const : ['trajectories', TRAJECTORY_MODEL_COLUMNS] as const;
      return single(rowSet(type, rows, [...new Set([...input.columns, ...added])]));
    }
    case 'bind.order': return single(await bindRows(context.environmentId, 'order', config, rowsInput(), warnings));
    case 'bind.mail': return single(await bindRows(context.environmentId, 'mail', config, rowsInput(), warnings));
    case 'bind.location': {
      const input = rowsInput();
      // A search that found nothing has no columns to bind: an empty layer, not an error.
      if (!input.rows.length && context.search !== undefined) return single(rowSet('locations', [], schemas.location.fields.map((field) => field.key)));
      const bound = await bindRows(context.environmentId, 'location', config, input, warnings);
      const raw = (config.bindings && typeof config.bindings === 'object' ? config.bindings : {}) as Record<string, unknown>;
      const image = readBinding(raw.image) ?? (raw.image === undefined ? automaticBindings('location', input.columns).image ?? null : null);
      await resolvePhotos(bound.rows, image, context.environmentId, warnings, 'image');
      return single(bound);
    }
    case 'output.tasks': {
      const input = rowsInput();
      requireApp(context, 'tasks', 'Tasks');
      if (input.type === 'tasks') throw new NodeError('These rows are already tasks: use "Create task" after a trigger to make others from them.');
      // An empty mailbox or table has nothing to bind.
      return new Map([['result', input.rows.length ? await bindRows(context.environmentId, 'task', config, input, warnings) : rowSet('tasks', [], schemas.task.fields.map((field) => field.key))]]);
    }
    case 'output.contacts': case 'output.events': case 'output.files': case 'output.table': case 'output.locations': case 'output.orbits': case 'output.tracks': case 'output.trajectories': case 'output.orders': case 'output.mail':
      return new Map([['result', rowsInput()]]);
    default:
      throw new NodeError(`Unsupported node: ${node.kind}.`);
  }
}

const FOLDER_PREVIEW_ENTRIES = 200;

/** The top level of a folder, hidden entries left out; only the entries shown are read with stat. */
async function folderListing(folder: string): Promise<FolderListing | undefined> {
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => null);
  if (!entries) return undefined;
  const visible = entries.filter((entry) => !entry.name.startsWith('.'));
  // Links to folders count as folders.
  const typed = await mapBatched(visible, 256, async (entry) => ({
    name: entry.name,
    isDirectory: entry.isDirectory() || (entry.isSymbolicLink() && !!(await fs.stat(path.join(folder, entry.name)).catch(() => null))?.isDirectory()),
  }));
  typed.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name));
  const shown = await mapBatched(typed.slice(0, FOLDER_PREVIEW_ENTRIES), 64, async (entry) => {
    const stat = await fs.stat(path.join(folder, entry.name)).catch(() => null);
    const extension = path.extname(entry.name).slice(1).toLowerCase();
    return {
      ...entry, kind: entry.isDirectory ? 'folder' : KINDS[extension] ?? 'other',
      size: entry.isDirectory || !stat ? null : stat.size, modified: stat ? stat.mtime.toISOString() : null,
    };
  });
  const folders = typed.filter((entry) => entry.isDirectory).length;
  return { entries: shown, folders, files: typed.length - folders };
}

/** Longest text a preview cell carries: a whole HTTP body (megabytes of CSV) stays on the server, wired nodes still get it all. */
const PREVIEW_TEXT = 20_000;
/** Longest list a preview cell carries (the path of a trajectory). */
const PREVIEW_LIST = 200;
function previewRow(row: Row): Row {
  if (!Object.values(row).some((cell) => (typeof cell === 'string' && cell.length > PREVIEW_TEXT) || (Array.isArray(cell) && cell.length > PREVIEW_LIST))) return row;
  return Object.fromEntries(Object.entries(row).map(([key, cell]) => [key, typeof cell === 'string' && cell.length > PREVIEW_TEXT
    ? `${cell.slice(0, PREVIEW_TEXT)}… (${(cell.length - PREVIEW_TEXT).toLocaleString('en')} more characters)` : Array.isArray(cell) ? cell.slice(0, PREVIEW_LIST) : cell]));
}

async function preview(value: Value): Promise<NodePreview> {
  if (value.type === 'database') return { type: 'database', label: value.database ? `${value.name} · ${value.database}` : value.name };
  if (value.type === 'shopify') return { type: 'shopify', label: `${value.name} · ${value.shop}` };
  if (value.type === 'prestashop') return { type: 'prestashop', label: `${value.name} · ${value.mode === 'database' ? 'database' : 'Webservice'}` };
  if (value.type === 'mailaccount') return { type: 'mailaccount', label: value.name === value.email ? value.email : `${value.name} · ${value.email}` };
  if (value.type === 'api') return { type: 'api', label: `${value.name} · ${value.host}` };
  if (value.type === 'folder') {
    const listing = await folderListing(value.path);
    return { type: 'folder', path: value.path, ...(listing ? { listing } : {}) };
  }
  return { type: value.type, columns: value.columns, rows: value.rows.slice(0, PREVIEW_ROWS).map(previewRow), total: value.rows.length,
    ...(value.type === 'files' ? { files: fileTotals(value.rows) } : {}) };
}

/** Distinct files of a file list and their total size: a file listed on several rows (after a join) counts once. */
function fileTotals(rows: Row[]): { count: number; size: number } {
  const sizes = new Map<string, number>();
  for (const row of rows) {
    const key = asText(row.path);
    if (!key || sizes.has(key)) continue;
    const size = Number(row.size);
    sizes.set(key, Number.isFinite(size) && size > 0 ? size : 0);
  }
  let size = 0;
  for (const value of sizes.values()) size += value;
  return { count: sizes.size, size };
}

/** Orders nodes so every node runs after its inputs; throws on cycles. */
export function topologicalOrder(document: GraphDocument): GraphNode[] {
  const incoming = new Map(document.nodes.map((node) => [node.id, 0]));
  for (const edge of document.edges) incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  const queue = document.nodes.filter((node) => incoming.get(node.id) === 0);
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const ordered: GraphNode[] = [];
  while (queue.length) {
    const node = queue.shift()!;
    ordered.push(node);
    for (const edge of document.edges.filter((item) => item.from === node.id)) {
      const remaining = (incoming.get(edge.to) ?? 0) - 1;
      incoming.set(edge.to, remaining);
      if (remaining === 0) queue.push(byId.get(edge.to)!);
    }
  }
  if (ordered.length !== document.nodes.length) throw new GraphError('The graph has a loop: wires must flow one way.');
  return ordered;
}

export type RunOptions = {
  /** Nodes that do not run: they already gave this (nor does what only feeds them). */
  given?: Map<string, RowSet>;
  skipPins?: string[];
  onStart?: (nodeId: string) => void;
  /** Loads whose size is known (CSV files, downloads): at most one call per percent. */
  onProgress?: (nodeId: string, fraction: number) => void;
  onResult?: (nodeId: string, result: NodeResult) => void;
  signal?: AbortSignal;
  /** Runs these nodes only. */
  nodes?: Set<string>;
};

/**
 * Runs a graph and returns every node's status and a preview of its output.
 * `only`, when given, runs just the nodes that node depends on (and the node itself), and also returns its full output.
 */
/**
 * `values`: each node's first output; `pins`: every output of every node that ran (e.g. a products node's variants).
 * `skipPins`: optional inputs of `only` left unconnected for this run, so what feeds them is not read (an order feed
 * without its catalog).
 * `onStart` / `onResult`: progress, node by node (a node whose inputs are not ready gets a result without starting).
 * `signal`: once aborted, the remaining nodes are not run.
 */
export async function runGraph(document: GraphDocument, context: RunContext, only?: string, options: RunOptions = {}): Promise<RunResult & { values: Map<string, Value>; pins: Map<string, Map<string, Value>> }> {
  const started = Date.now();
  let order = topologicalOrder(document);
  if (options.nodes) order = order.filter((node) => options.nodes!.has(node.id));
  const skipped = (edge: { to: string; toPin: string }) => !!only && edge.to === only && !!options.skipPins?.includes(edge.toPin);
  if (only) {
    const needed = new Set([only]);
    for (let changed = true; changed;) {
      changed = false;
      for (const edge of document.edges) if (needed.has(edge.to) && !options.given?.has(edge.to) && !needed.has(edge.from) && !skipped(edge)) { needed.add(edge.from); changed = true; }
    }
    order = order.filter((node) => needed.has(node.id));
  }
  if (options.signal) context = { ...context, signal: options.signal };
  const outputs: Outputs = new Map();
  const results: Results = {};
  const finals = new Map<string, Value>();
  const loops: Record<string, LoopReport> = {};
  const { stacks, problems } = loopStacks(document, order, options.given);

  /** Runs one node. Inside a loop (`quiet`) nothing is previewed or reported: the loop does it once, for all its rows. */
  const runNode = async (node: GraphNode, scope: Scope, quiet: boolean): Promise<void> => {
    const { context, outputs, results } = scope;
    const nodeStart = Date.now();
    const definition = definitionsByKind.get(node.kind)!;
    const warnings: string[] = [];
    const given = options.given?.get(node.id);
    if (given) {
      outputs.set(node.id, new Map([[definition.outputs[0].id, given]]));
      results[node.id] = { status: 'ok', durationMs: 0 };
      return;
    }
    try {
      const problem = problems.get(node.id);
      if (problem) throw new NodeError(problem);
      const inputs = new Map<string, Value>();
      for (const pin of definition.inputs) {
        const edge = document.edges.find((item) => item.to === node.id && item.toPin === pin.id && !(pin.optional && skipped(item)));
        if (!edge && pin.optional) continue;
        if (!edge) throw new Skip(`Connect the ${pin.label.toLowerCase()} input.`);
        const upstream = results[edge.from];
        if (!upstream || upstream.status !== 'ok') throw new Skip('Waiting for an upstream node that did not run.');
        const value = outputs.get(edge.from)?.get(edge.fromPin);
        if (!value) throw new NodeError(`The wire into ${pin.label} comes from an unknown pin.`);
        if (!pinAccepts(pin.type, value.type)) throw new NodeError(`${pin.label} expects ${pin.type}, got ${value.type}.`);
        inputs.set(pin.id, value);
      }
      if (!quiet) options.onStart?.(node.id);
      let percent = 0;
      const progress = !quiet && options.onProgress ? (fraction: number) => {
        const next = Math.min(100, Math.floor(fraction * 100));
        if (next > percent) { percent = next; options.onProgress!(node.id, next / 100); }
      } : undefined;
      const produced = await evaluate(node, definition, inputs, context, warnings, progress);
      for (const output of definition.outputs) {
        const value = produced.get(output.id);
        if (value && value.type !== outputType(definition, output.id, inputs)) throw new NodeError(`Output ${output.label} has the wrong type.`);
      }
      // Contacts reached through links travel with every row set derived from them (filters, sorts, outputs…).
      const pool = [...inputs.values()].find((value): value is RowSet => 'rows' in value && !!value.pool)?.pool;
      if (pool) for (const value of produced.values()) if ('rows' in value && value.type === 'contacts' && !value.pool) value.pool = pool;
      outputs.set(node.id, produced);
      const shown = firstOutput(definition, produced);
      if (shown && !quiet) finals.set(node.id, shown);
      results[node.id] = { status: 'ok', durationMs: Date.now() - nodeStart, ...(warnings.length ? { warnings } : {}), ...(shown && !quiet ? { output: await preview(shown) } : {}) };
    } catch (error) {
      const status: NodeStatus = error instanceof Skip ? (definition.inputs.length ? 'idle' : 'skipped') : 'error';
      const message = error instanceof Error ? error.message : 'Unexpected error.';
      if (!(error instanceof NodeError) && !(error instanceof Skip) && !(error instanceof GraphError)
        && !(error && typeof error === 'object' && 'statusCode' in error)) {
        console.error('[graphs] node failed', node.kind, error);
      }
      results[node.id] = { status, error: message, durationMs: Date.now() - nodeStart, ...(warnings.length ? { warnings } : {}) };
    }
  };

  /** Runs the nodes of one level: `depth` loops around them. A loop and all that is inside it count as one step. */
  const runLevel = async (nodes: GraphNode[], depth: number, scope: Scope): Promise<void> => {
    const stepOf = new Map(nodes.map((node) => [node.id, stacks.get(node.id)![depth] ?? node.id]));
    const needs = new Map<string, Set<string>>();
    for (const edge of document.edges) {
      const [from, to] = [stepOf.get(edge.from), stepOf.get(edge.to)];
      if (from && to && from !== to) needs.set(to, (needs.get(to) ?? new Set()).add(from));
    }
    const waiting = nodes.filter((node) => stepOf.get(node.id) === node.id);
    const done = new Set<string>();
    while (waiting.length && !scope.context.signal?.aborted) {
      const index = waiting.findIndex((node) => [...needs.get(node.id) ?? []].every((id) => done.has(id)));
      if (index < 0) {
        // Its result comes back into the loop through "Collect rows": one waits for the other.
        for (const node of nodes) if (!done.has(stepOf.get(node.id)!)) {
          results[node.id] = scope.results[node.id] = { status: 'error', error: 'This loop needs a result that is only known once it is over.', durationMs: 0 };
          options.onResult?.(node.id, scope.results[node.id]);
        }
        return;
      }
      const [node] = waiting.splice(index, 1);
      if (node.kind === 'flow.foreach') await runLoop(node, nodes.filter((item) => item !== node && stepOf.get(item.id) === node.id), depth, scope);
      else {
        await runNode(node, scope, depth > 0);
        if (!depth) options.onResult?.(node.id, scope.results[node.id]);
      }
      done.add(node.id);
    }
  };

  const runLoop = async (loop: GraphNode, body: GraphNode[], depth: number, scope: Scope): Promise<void> => {
    const outer = depth === 0;
    const started = Date.now();
    await runNode(loop, scope, !outer);
    const own = scope.results[loop.id];
    const all = scope.outputs.get(loop.id)?.get('rows') as RowSet | undefined;
    if (own.status !== 'ok' || !all) {
      await runLevel(body, depth + 1, scope);
      if (outer) for (const node of [loop, ...body]) options.onResult?.(node.id, scope.results[node.id]);
      return;
    }
    const live = scope.context.automation?.live.has(loop.id) ? scope.context.automation : null;
    // Remembered by the outermost loop only: the rows of the others belong to one of its rows.
    const memory = outer && live && live.source !== 'trigger' && configValue(loop, 'once') === true ? live.graph.id : null;
    const keyColumn = typeof loop.config.key === 'string' ? loop.config.key.trim() : '';
    const keyOf = (row: Row) => rowKey(asText(keyColumn ? cell(row, keyColumn) : row.key || row.id) || JSON.stringify(row));
    const labelOf = (row: Row, index: number) => asText(row.title || row.subject || row.name || row.label || row.key || row.id).slice(0, 120) || `Row ${index + 1}`;
    const settled = memory ? settledRows(memory, loop.id) : null;
    const limit = Math.min(MAX_LOOP_ROWS, Math.max(1, Math.floor(Number(configValue(loop, 'limit')) || 100)));
    const known = new Set<string>();
    const fresh = settled ? all.rows.filter((row) => {
      const key = keyOf(row);
      if (settled.has(key) || known.has(key)) return false;
      known.add(key);
      return true;
    }) : all.rows;
    const chosen = fresh.slice(0, scope.context.editor && !live ? Math.min(limit, PREVIEW_LOOP_ROWS) : limit);
    const report: LoopReport = { total: all.rows.length, done: 0, failed: 0, skipped: all.rows.length - fresh.length, left: fresh.length - chosen.length, errors: [] };
    const gathered = new Map<string, Gathered>(body.map((node) => [node.id, { pins: new Map(), durationMs: 0, warnings: new Set(), ok: 0, error: null, idle: null }]));
    let failuresInARow = 0;
    const finished: Row[] = [];

    // Without a row, the nodes still run once on an empty list, so the next ones know their columns.
    for (const [index, row] of (chosen.length ? chosen : [null]).entries()) {
      if (scope.context.signal?.aborted) { report.left += chosen.length - index; break; }
      if (outer && chosen.length) options.onProgress?.(loop.id, index / chosen.length);
      const automation = scope.context.automation && (outer ? { ...scope.context.automation, wrote: false } : scope.context.automation);
      const inner: Scope = {
        context: automation ? { ...scope.context, automation } : scope.context,
        outputs: new Map(scope.outputs).set(loop.id, new Map([['rows', { ...all, rows: row ? [row] : [] }]])),
        results: { ...scope.results },
      };
      for (const node of body) { inner.outputs.delete(node.id); delete inner.results[node.id]; }
      const key = memory && row ? keyOf(row) : null;
      if (key) claimRow(memory!, loop.id, key, labelOf(row!, index));
      try { await runLevel(body, depth + 1, inner); }
      catch (error) {
        if (key) settleRow(memory!, loop.id, key, automation?.wrote ? 'partial' : 'failed', 'The run failed.');
        throw error;
      }
      const failed = body.find((node) => inner.results[node.id]?.status === 'error');
      const aborted = scope.context.signal?.aborted === true;
      const error = failed ? `${failed.label || definitionsByKind.get(failed.kind)!.label}: ${inner.results[failed.id].error}` : null;
      if (key) {
        if (aborted) settleRow(memory!, loop.id, key, automation!.wrote ? 'partial' : 'released', automation!.wrote ? 'Stopped while this row was handled.' : null);
        else settleRow(memory!, loop.id, key, !error ? 'done' : automation!.wrote ? 'partial' : 'failed', error);
      }
      for (const node of body) gather(gathered.get(node.id)!, inner.outputs.get(node.id), inner.results[node.id]);
      if (!row) break;
      if (aborted) { report.left += chosen.length - index; break; }
      if (!error) { report.done++; finished.push(row); failuresInARow = 0; continue; }
      report.failed++;
      failuresInARow++;
      if (report.errors.length < 20) report.errors.push({ label: labelOf(row, index), error });
      if (configValue(loop, 'onError') === 'stop' || (live && failuresInARow >= MAX_FAILURES_IN_A_ROW)) { report.left += chosen.length - index - 1; break; }
    }
    if (memory) pruneRows(memory, loop.id);
    // For a "Collect rows" wired straight to the loop.
    scope.outputs.set(loop.id, new Map([['rows', { ...all, rows: finished }]]));

    // What the rows gave, together: the preview of these nodes, and what "Collect rows" and exports read.
    // Outside a real run or the editor (a live book, a sync), a missing row would pass for a deleted one.
    const strict = !live && !scope.context.editor;
    for (const node of body) {
      const item = gathered.get(node.id)!;
      const definition = definitionsByKind.get(node.kind)!;
      if (item.ok && !(strict && item.error)) {
        scope.outputs.set(node.id, item.pins);
        const shown = firstOutput(definition, item.pins);
        if (shown && outer) finals.set(node.id, shown);
        const warnings = [...item.warnings].slice(0, 5);
        if (item.error && outer) warnings.unshift(`Failed on ${report.failed} of ${report.done + report.failed} rows: ${item.error}`);
        scope.results[node.id] = { status: 'ok', durationMs: item.durationMs, ...(warnings.length ? { warnings } : {}), ...(shown && outer ? { output: await preview(shown) } : {}) };
      } else scope.results[node.id] = { status: item.error ? 'error' : 'idle', error: item.error ?? item.idle ?? 'Not run.', durationMs: item.durationMs, ...(item.warnings.size ? { warnings: [...item.warnings].slice(0, 5) } : {}) };
    }
    if (outer) {
      loops[loop.id] = report;
      const warnings = [...own.warnings ?? []];
      const count = (value: number) => value.toLocaleString('en');
      if (live) {
        if (report.skipped) warnings.push(`${count(report.skipped)} row${report.skipped > 1 ? 's' : ''} already handled by an earlier run.`);
        if (report.failed) warnings.push(`${count(report.failed)} row${report.failed > 1 ? 's' : ''} failed: ${report.errors[0].label}, ${report.errors[0].error}`);
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) warnings.push(`Stopped after ${MAX_FAILURES_IN_A_ROW} failures in a row.`);
        if (report.left) warnings.push(`${count(report.left)} row${report.left > 1 ? 's' : ''} left for the next run.`);
      } else if (report.left) {
        warnings.push(scope.context.editor ? `The next nodes are previewed with the first ${chosen.length} of ${count(all.rows.length)} rows.` : `Only the first ${chosen.length} of ${count(all.rows.length)} rows: raise "Rows per run".`);
      }
      results[loop.id] = scope.results[loop.id] = { ...own, durationMs: Date.now() - started, ...(warnings.length ? { warnings } : {}) };
      for (const node of [loop, ...body]) options.onResult?.(node.id, scope.results[node.id]);
    }
  };

  await runLevel(order, 0, { context, outputs, results });
  return { nodes: results, durationMs: Date.now() - started, values: finals, pins: outputs, ...(Object.keys(loops).length ? { loops } : {}) };
}

// ── Loops ──────────────────────────────────────────────────────────────────────

const MAX_LOOP_ROWS = 1000;
const PREVIEW_LOOP_ROWS = 5;
const MAX_FAILURES_IN_A_ROW = 5;

type Outputs = Map<string, Map<string, Value>>;
type Results = Record<string, NodeResult>;
/** What nodes read and write: a loop gives each row its own copy. */
type Scope = { context: RunContext; outputs: Outputs; results: Results };
/** What one node inside a loop gave, over all the rows. */
type Gathered = { pins: Map<string, Value>; durationMs: number; warnings: Set<string>; ok: number; error: string | null; idle: string | null };

const firstOutput = (definition: NodeDefinition, produced: Map<string, Value>): Value | undefined => produced.get(definition.outputs[0]?.id ?? 'result') ?? produced.get('result');

function gather(into: Gathered, produced: Map<string, Value> | undefined, result: NodeResult | undefined): void {
  if (!result) return;
  into.durationMs += result.durationMs;
  for (const warning of result.warnings ?? []) if (into.warnings.size < 20) into.warnings.add(warning);
  if (result.status === 'error') into.error ??= result.error ?? 'Failed.';
  if (result.status !== 'ok') { into.idle ??= result.error ?? null; return; }
  into.ok++;
  for (const [pin, value] of produced ?? []) {
    const before = into.pins.get(pin);
    if (!('rows' in value) || !before || !('rows' in before)) {
      into.pins.set(pin, 'rows' in value ? { ...value, rows: [...value.rows], columns: [...value.columns] } : value);
      continue;
    }
    for (const row of value.rows) before.rows.push(row);
    for (const column of value.columns) if (!before.columns.includes(column)) before.columns.push(column);
    if (value.pool) before.pool = { ...before.pool, ...value.pool };
  }
}

/** The loops around each node, outermost first: "For each row" opens one for the nodes after it, "Collect rows" closes the last. */
export function loopStacks(document: GraphDocument, order: GraphNode[] = topologicalOrder(document), given?: Map<string, RowSet>): { stacks: Map<string, string[]>; problems: Map<string, string> } {
  const byId = new Map(order.map((node) => [node.id, node]));
  const stacks = new Map<string, string[]>();
  const problems = new Map<string, string>();
  for (const node of order) {
    let stack: string[] = [];
    if (!given?.has(node.id)) for (const edge of document.edges) {
      const source = edge.to === node.id ? byId.get(edge.from) : undefined;
      if (!source) continue;
      const around = [...stacks.get(source.id)!, ...(source.kind === 'flow.foreach' ? [source.id] : [])];
      const [short, long] = around.length < stack.length ? [around, stack] : [stack, around];
      if (short.some((id, index) => long[index] !== id)) problems.set(node.id, 'This node receives rows of two different loops: close them with "Collect rows" first.');
      else stack = long;
    }
    if (node.kind === 'flow.collect' && !problems.has(node.id)) {
      if (!stack.length && document.edges.some((edge) => edge.to === node.id)) problems.set(node.id, 'Put this node after "For each row": there is no loop to close here.');
      stack = stack.slice(0, -1);
    }
    stacks.set(node.id, stack);
  }
  return { stacks, problems };
}
