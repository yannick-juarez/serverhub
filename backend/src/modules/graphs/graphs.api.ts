/**
 * Requests to the REST APIs of Sources: a path built from each input row (a search typed in Globe, ids of a database…),
 * the rows found in the JSON answer. Answers are kept in memory for the node's refresh interval and shared by every
 * graph asking the same thing; when a refresh fails, the previous answer is served and reported as such.
 */
import { createHash } from 'node:crypto';
import { apiTarget, callApi, type ApiTarget } from '../connections/api';
import { configValue } from './graphs.catalog';
import { flatten } from './graphs.shopify';
import { asText, NodeError, statusMatches, type Row } from './graphs.engine';
import type { GraphNode } from './graphs.store';

const MAX_REQUESTS = 50;
const MAX_ROWS = 10_000;
/** How old an answer may be to stand in for a refresh that failed. */
const STALE_MS = 60 * 60_000;
const FAILURE_MS = 15_000;
const CACHE_ENTRIES = 100;

type Answer = { at: number; status: number; document: unknown };
type Entry = { answer?: Answer; failure?: { at: number; message: string }; pending?: Promise<Answer> };
const cache = new Map<string, Entry>();

/**
 * The path with its {columns} replaced. Each value is one segment, encoded, so it can never lead elsewhere in the API;
 * an empty value drops its segment (/v2/{kind}/{query} gives /v2/mil without a query).
 */
export function fillPath(template: string, row: Row): string {
  return template.trim().split('/').flatMap((segment) => {
    let empty = false;
    const filled = segment.replace(/\{([^{}]+)\}/g, (_, column: string) => {
      const value = asText(row[column.trim()]).trim();
      if (!value) empty = true;
      return encodeURIComponent(value);
    });
    if (segment.includes('{') && (empty || !filled)) return [];
    if (segment.includes('{') && /^(\.|%2e)+$/i.test(filled)) throw new NodeError(`“${filled}” cannot be part of an API path.`);
    return [filled];
  }).join('/');
}

/** `name=value` lines; a parameter whose {columns} are empty is left out. */
export function fillParameters(lines: string, row: Row): URLSearchParams {
  const params = new URLSearchParams();
  for (const line of lines.split('\n').map((item) => item.trim()).filter(Boolean)) {
    const separator = line.indexOf('=');
    if (separator < 1) throw new NodeError(`Parameters: write one name=value per line (“${line.slice(0, 40)}”).`);
    let empty = false;
    const value = line.slice(separator + 1).trim().replace(/\{([^{}]+)\}/g, (_, column: string) => {
      const text = asText(row[column.trim()]).trim();
      if (!text) empty = true;
      return text;
    });
    if (!empty) params.append(line.slice(0, separator).trim(), value);
  }
  return params;
}

/** `names`: the columns of answers whose rows are plain lists ([time, latitude, longitude]). */
function rowsAt(document: unknown, path: string, names: string[]): Row[] {
  let root = document;
  for (const segment of path.split('.').map((item) => item.trim()).filter(Boolean)) {
    root = root && typeof root === 'object' ? (root as Record<string, unknown>)[segment] : undefined;
  }
  if (root === undefined) throw new NodeError(path ? `The answer has nothing at “${path}”.` : 'The answer is empty.');
  if (root === null) return [];
  return (Array.isArray(root) ? root : [root]).map((item) => item && typeof item === 'object' && !Array.isArray(item) ? { ...item as Row }
    : Array.isArray(item) && names.length ? Object.fromEntries(names.map((name, index) => [name, item[index] ?? null])) : { value: item });
}

/** The position of a GeoJSON point, as columns: its coordinates are a list, which no field can bind to. */
function pointOf(row: Row): Row {
  const geometry = row.type === 'Feature' ? row.geometry as { type?: unknown; coordinates?: unknown } | null : null;
  if (geometry?.type !== 'Point' || !Array.isArray(geometry.coordinates)) return {};
  return { longitude: geometry.coordinates[0] ?? null, latitude: geometry.coordinates[1] ?? null };
}

async function ask(environmentId: string, target: ApiTarget, path: string, ttlMs: number, isEmpty: (status: number) => boolean, warnings: string[]): Promise<Answer> {
  const key = createHash('sha1').update(JSON.stringify([environmentId, target.id, target.updatedAt, path])).digest('hex');
  const entry: Entry = cache.get(key) ?? {};
  cache.delete(key);
  cache.set(key, entry); // Most recently used last.
  while (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
  const now = Date.now();
  if (entry.answer && now - entry.answer.at < ttlMs) return entry.answer;
  const fallback = (message: string): Answer => {
    if (!entry.answer || Date.now() - entry.answer.at > STALE_MS) throw new NodeError(message);
    warnings.push(`${message} Showing the previous answer.`);
    return entry.answer;
  };
  if (!entry.pending && entry.failure && now - entry.failure.at < Math.min(FAILURE_MS, ttlMs)) return fallback(entry.failure.message);
  entry.pending ??= (async () => {
    const { status, body } = await callApi(target, path);
    if (isEmpty(status)) return { at: Date.now(), status, document: null };
    if (status < 200 || status >= 300) throw new Error(`${target.name} answered HTTP ${status}.`);
    try { return { at: Date.now(), status, document: JSON.parse(body) as unknown }; }
    catch { throw new Error(`${target.name} did not answer JSON.`); }
  })().finally(() => { entry.pending = undefined; });
  try {
    entry.answer = await entry.pending;
    entry.failure = undefined;
    return entry.answer;
  } catch (error) {
    entry.failure = { at: Date.now(), message: (error as Error).message };
    return fallback(entry.failure.message);
  }
}

export async function apiRows(environmentId: string, connectionId: string, node: GraphNode, input: Row[] | undefined, warnings: string[]): Promise<{ rows: Row[]; columns: string[] }> {
  const setting = (key: string) => asText(configValue(node, key)).trim();
  const target = (() => { try { return apiTarget(environmentId, connectionId); } catch (error) { throw new NodeError((error as Error).message); } })();
  const ttl = Number(configValue(node, 'cacheTtl'));
  const ttlMs = Number.isFinite(ttl) && ttl >= 0 ? ttl * 1000 : 15_000;
  const emptyRules = setting('emptyStatus').split(',').map((item) => item.trim()).filter(Boolean);
  const isEmpty = (status: number) => emptyRules.some((rule) => statusMatches(rule, status));
  const first = setting('mode') !== 'all';
  const names = setting('names').split(',').map((item) => item.trim()).filter(Boolean);
  const nested = configValue(node, 'flatten') !== true;
  const requests = [...new Set((input ?? [{}]).map((row) => {
    const params = fillParameters(setting('parameters'), row).toString();
    const path = fillPath(setting('path'), row);
    return params ? `${path}${path.includes('?') ? '&' : '?'}${params}` : path;
  }))];
  if (requests.length > MAX_REQUESTS) throw new NodeError(`${requests.length.toLocaleString('en')} rows would send as many requests (${MAX_REQUESTS} at most): filter them first.`);
  const rows: Row[] = [];
  for (const path of requests) {
    const answer = await ask(environmentId, target, path, ttlMs, isEmpty, warnings);
    if (answer.document === null) continue;
    const fetched = new Date(answer.at).toISOString();
    for (const row of rowsAt(answer.document, setting('root'), names)) rows.push({ ...(nested ? row : { ...pointOf(row), ...flatten(row) }), fetched_at: fetched });
    if (rows.length > MAX_ROWS) {
      rows.length = MAX_ROWS;
      warnings.push(`Only the first ${MAX_ROWS.toLocaleString('en')} rows were kept.`);
      break;
    }
    if (first && rows.length) break;
  }
  return { rows, columns: [...new Set([...rows.flatMap((row) => Object.keys(row)), 'fetched_at'])] };
}
